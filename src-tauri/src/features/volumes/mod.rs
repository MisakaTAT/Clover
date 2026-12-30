pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use crate::features::support::docker_client;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};

use bollard::errors::Error as BollardError;
use bollard::models::{Volume, VolumeCreateRequest};
use bollard::query_parameters::{ListVolumesOptions, RemoveVolumeOptions};
use log::{debug, info};

use crate::AppError;
use crate::docker::client::pretty_json;
use crate::docker::mapping::{container_name, stack_label};
use crate::error::AppResult;
use crate::features::containers;
use crate::features::volumes::types::{
    Volume as VolumeDto, VolumeCleanupResult, VolumeMount, VolumeRemovalFailure, VolumeTarget,
};
use crate::utils::formatting::{format_datetime_string, format_time_ago_from_datetime_string};

pub async fn list_volumes(ctx: &AppState, env_id: &str) -> AppResult<Vec<VolumeDto>> {
    let revision = ctx.runtime.connection_revision(env_id);
    let docker = docker_client(ctx, env_id).await?;
    let (api_result, containers_result) = tokio::join!(
        docker.list_volumes(None::<ListVolumesOptions>),
        containers::container_summaries(ctx, env_id)
    );
    let api = api_result?;
    let containers = containers_result?;

    let mut list = api.volumes.unwrap_or_default();
    list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.name.cmp(&b.name)));
    let mut mounts: HashMap<&str, Vec<VolumeMount>> = HashMap::new();
    for c in containers.iter() {
        let id = c.id.as_deref().unwrap_or_default();
        let mut name = container_name(c.names.as_deref());
        if name.is_empty() {
            name = id.chars().take(12).collect();
        }
        for m in c.mounts.as_deref().unwrap_or_default() {
            if m.typ.as_deref() != Some("volume") {
                continue;
            }
            let Some(volume_name) = m.name.as_deref() else {
                continue;
            };
            if volume_name.is_empty() {
                continue;
            }
            mounts.entry(volume_name).or_default().push(VolumeMount {
                container_id: id.to_owned(),
                container_name: name.clone(),
                destination: m.destination.clone().unwrap_or_default(),
                read_only: m.rw.map(|rw| !rw),
            });
        }
    }

    let volumes: Vec<VolumeDto> = list
        .into_iter()
        .map(|v: Volume| {
            let mut mounts = mounts.remove(v.name.as_str()).unwrap_or_default();
            mounts.sort_by(|a, b| {
                a.container_name
                    .cmp(&b.container_name)
                    .then(a.destination.cmp(&b.destination))
            });
            VolumeDto {
                target: VolumeTarget::from_volume(&v, env_id, revision),
                name: v.name,
                driver: v.driver,
                mountpoint: v.mountpoint,
                scope: v.scope.map(|v| v.to_string()).unwrap_or_default(),
                created_at: v.created_at.as_deref().map(format_datetime_string).unwrap_or_default(),
                created_ago: v
                    .created_at
                    .as_deref()
                    .map(format_time_ago_from_datetime_string)
                    .unwrap_or_default(),
                stack: stack_label(&v.labels).cloned().unwrap_or_default(),
                mounts,
            }
        })
        .collect();
    debug!("listed volumes; env_id={} count={}", env_id, volumes.len());
    Ok(volumes)
}

pub async fn inspect_volume(ctx: &AppState, env_id: &str, name: &str) -> AppResult<String> {
    debug!("inspecting volume; env_id={} volume={}", env_id, name);
    let response = docker_client(ctx, env_id).await?.inspect_volume(name).await?;
    pretty_json(&response)
}

// Both file operations and cleanup compare the same stable Docker metadata.
// Hash driver options and labels locally and ignore mutable usage data.
fn volume_fingerprint(volume: &Volume, env_id: &str, revision: u32) -> AppResult<String> {
    let metadata = serde_json::to_vec(&(
        env_id,
        revision,
        &volume.name,
        &volume.created_at,
        &volume.driver,
        &volume.mountpoint,
        volume.scope,
        volume.cluster_volume.as_ref().and_then(|v| v.id.as_ref()),
        volume.labels.iter().collect::<BTreeMap<_, _>>(),
        volume.options.iter().collect::<BTreeMap<_, _>>(),
    ))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(metadata)))
}

impl VolumeTarget {
    pub(crate) fn from_volume(volume: &Volume, env_id: &str, revision: u32) -> Option<Self> {
        let created = volume.created_at.as_deref()?;
        if created.trim().is_empty()
            || created.starts_with("0001-01-01")
            || volume.driver.is_empty()
            || !valid_name(&volume.name)
        {
            return None;
        }
        Some(Self {
            name: volume.name.clone(),
            connection_revision: revision,
            fingerprint: volume_fingerprint(volume, env_id, revision).ok()?,
        })
    }
}

fn valid_name(name: &str) -> bool {
    name.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn changed() -> AppError {
    AppError::conflict("docker.volume_changed")
}

fn removal_error(error: BollardError) -> AppError {
    match error {
        BollardError::DockerResponseServerError {
            status_code: 404 | 409, ..
        } => changed(),
        error => error.into(),
    }
}

async fn remove_checked(
    ctx: &AppState,
    env_id: &str,
    docker: &bollard::Docker,
    target: &VolumeTarget,
    local_only: bool,
) -> AppResult<()> {
    let revision = ctx.runtime.connection_revision(env_id);
    if revision != target.connection_revision || !valid_name(&target.name) {
        return Err(changed());
    }
    let volume = docker.inspect_volume(&target.name).await.map_err(removal_error)?;
    if (local_only && volume.driver != "local")
        || VolumeTarget::from_volume(&volume, env_id, revision).as_ref() != Some(target)
        || ctx.runtime.connection_revision(env_id) != revision
    {
        return Err(changed());
    }
    // Docker's non-forced DELETE also rejects any newly attached container.
    docker
        .remove_volume(&target.name, Some(RemoveVolumeOptions { force: false }))
        .await
        .map_err(removal_error)
}

pub async fn remove_volume(ctx: &AppState, env_id: &str, target: &VolumeTarget) -> AppResult<()> {
    super::activity::audited(ctx, Some(env_id), "volume", Some(&target.name), "remove", async {
        let docker = docker_client(ctx, env_id).await?;
        remove_checked(ctx, env_id, &docker, target, false).await
    })
    .await
}

pub async fn prune_unused_volumes(
    ctx: &AppState,
    env_id: &str,
    targets: Vec<VolumeTarget>,
) -> AppResult<VolumeCleanupResult> {
    let docker = docker_client(ctx, env_id).await?;
    let mut result = VolumeCleanupResult::default();
    let mut seen = HashSet::new();
    for target in targets {
        if !seen.insert(target.name.clone()) {
            continue;
        }
        let removal = super::activity::audited(
            ctx,
            Some(env_id),
            "volume",
            Some(&target.name),
            "prune",
            remove_checked(ctx, env_id, &docker, &target, true),
        )
        .await;
        match removal {
            Ok(()) => result.deleted_count += 1,
            Err(error) if error.code == "docker.volume_changed" => result.skipped.push(target.name),
            Err(error) => result.failures.push(VolumeRemovalFailure {
                name: target.name,
                error,
            }),
        }
    }
    Ok(result)
}

pub async fn create_volume(
    ctx: &AppState,
    env_id: &str,
    name: &str,
    driver: Option<&str>,
    driver_opts: Option<std::collections::HashMap<String, String>>,
) -> AppResult<()> {
    super::activity::audited(ctx, Some(env_id), "volume", Some(name), "create", async {
        let name = name.trim();
        let driver = driver.map(str::trim).filter(|v| !v.is_empty()).unwrap_or("local");
        let body = VolumeCreateRequest {
            name: Some(name.into()),
            driver: Some(driver.into()),
            driver_opts: driver_opts.filter(|m| !m.is_empty()),
            ..Default::default()
        };
        info!("creating volume; env_id={} volume={} driver={}", env_id, name, driver);
        docker_client(ctx, env_id).await?.create_volume(body).await?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn inspect_precedes_non_forced_delete_and_rejects_replacements() -> AppResult<()> {
        use std::sync::{Arc, Mutex};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [5; 32]).await?;
        let mut volume = Volume {
            name: "data".into(),
            driver: "local".into(),
            mountpoint: "/data".into(),
            scope: Some(bollard::models::VolumeScopeEnum::LOCAL),
            created_at: Some("2026-01-01T00:00:00Z".into()),
            ..Default::default()
        };
        let stale = VolumeTarget::from_volume(&volume, "dev", 0).unwrap();
        volume.created_at = Some("2026-01-01T00:00:01Z".into());
        let current = VolumeTarget::from_volume(&volume, "dev", 0).unwrap();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        let docker = bollard::Docker::connect_with_custom_transport(
            move |req: bollard::BollardRequest| {
                let body = if req.method() == hyper::Method::GET {
                    serde_json::to_string(&volume).unwrap()
                } else {
                    String::new()
                };
                log.lock().unwrap().push((req.method().clone(), req.uri().clone()));
                async move {
                    let (client, mut server) = tokio::io::duplex(4096);
                    tokio::spawn(async move {
                        let mut buf = [0; 4096];
                        assert!(server.read(&mut buf).await.unwrap() > 0);
                        let response = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        server.write_all(response.as_bytes()).await.unwrap();
                    });
                    let (mut sender, conn) =
                        hyper::client::conn::http1::handshake(hyper_util::rt::TokioIo::new(client))
                            .await
                            .unwrap();
                    tokio::spawn(conn);
                    Ok(sender.send_request(req).await.unwrap())
                }
            },
            Some("http://localhost"),
            4,
            bollard::API_DEFAULT_VERSION,
        )?;
        for local_only in [false, true] {
            assert_eq!(
                remove_checked(&ctx, "dev", &docker, &stale, local_only)
                    .await
                    .unwrap_err()
                    .code,
                "docker.volume_changed"
            );
        }
        let mut obsolete = current.clone();
        obsolete.connection_revision += 1;
        assert!(remove_checked(&ctx, "dev", &docker, &obsolete, true).await.is_err());
        remove_checked(&ctx, "dev", &docker, &current, true).await?;
        let log = requests.lock().unwrap();
        assert_eq!(log.len(), 4);
        assert!(log.iter().all(|(_, uri)| uri.path().ends_with("/volumes/data")));
        assert!(log[..3].iter().all(|(method, _)| method == hyper::Method::GET));
        assert_eq!(log[3].0, hyper::Method::DELETE);
        assert_eq!(log[3].1.query(), Some("force=false"));
        Ok(())
    }

    #[test]
    fn targets_bind_raw_creation_time_metadata_and_environment() {
        let mut volume = Volume {
            name: "cache".into(),
            driver: "local".into(),
            mountpoint: "/cache".into(),
            ..Default::default()
        };
        let identity = |v: &Volume| VolumeTarget::from_volume(v, "dev", 1);
        assert!(identity(&volume).is_none());
        volume.created_at = Some("2026-01-01T00:00:00.123Z".into());
        let original = identity(&volume).unwrap();
        assert_ne!(Some(&original), VolumeTarget::from_volume(&volume, "dev", 2).as_ref());
        assert_ne!(Some(&original), VolumeTarget::from_volume(&volume, "prod", 1).as_ref());
        volume.usage_data = Some(Default::default());
        assert_eq!(Some(&original), identity(&volume).as_ref());
        volume.options.insert("device".into(), "private".into());
        assert_ne!(Some(&original), identity(&volume).as_ref());
        assert!(!serde_json::to_string(&identity(&volume)).unwrap().contains("private"));
        volume.options.clear();
        volume.created_at = Some("2026-01-01T00:00:00.124Z".into());
        assert_ne!(Some(&original), identity(&volume).as_ref());
    }
}
