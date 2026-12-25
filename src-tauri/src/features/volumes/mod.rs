pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use crate::features::support::docker_client;
use std::collections::HashMap;

use bollard::errors::Error as BollardError;
use bollard::models::{Volume, VolumeCreateRequest};
use bollard::query_parameters::{ListVolumesOptions, PruneVolumesOptions, RemoveVolumeOptions};
use log::{debug, info};

use crate::docker::client::pretty_json;
use crate::docker::mapping::{container_name, stack_label};
use crate::error::AppResult;
use crate::features::cleanup::CleanupResult;
use crate::features::containers;
use crate::features::volumes::types::{Volume as VolumeDto, VolumeMount};
use crate::utils::formatting::{format_bytes_u64, format_datetime_string, format_time_ago_from_datetime_string};

pub async fn list_volumes(ctx: &AppState, env_id: &str) -> AppResult<Vec<VolumeDto>> {
    debug!(target: "clover_lib::features::volumes", "listing volumes; env_id={}", env_id);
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
    info!(target: "clover_lib::features::volumes", "listed volumes; env_id={} count={}", env_id, volumes.len());
    Ok(volumes)
}

pub async fn inspect_volume(ctx: &AppState, env_id: &str, name: &str) -> AppResult<String> {
    debug!(target: "clover_lib::features::volumes", "inspecting volume; env_id={} volume={}", env_id, name);
    let response = docker_client(ctx, env_id).await?.inspect_volume(name).await?;
    pretty_json(&response)
}

pub async fn remove_volume(ctx: &AppState, env_id: &str, name: &str) -> AppResult<()> {
    super::activity::audited(ctx, Some(env_id), "volume", Some(name), "remove", async {
        info!(target: "clover_lib::features::volumes", "removing volume; env_id={} volume={}", env_id, name);
        docker_client(ctx, env_id)
            .await?
            .remove_volume(name, None::<RemoveVolumeOptions>)
            .await?;
        Ok(())
    })
    .await
}

fn unsupported_all_filter(error: &BollardError) -> bool {
    let BollardError::DockerResponseServerError {
        status_code: 400 | 500,
        message,
    } = error
    else {
        return false;
    };
    let message = message.to_ascii_lowercase();
    message.contains("filter")
        && message
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|word| word == "all")
        && ["invalid", "unsupported", "not supported", "unknown", "unrecognized"]
            .iter()
            .any(|word| message.contains(word))
}

pub async fn prune_unused_volumes(ctx: &AppState, env_id: &str) -> AppResult<CleanupResult> {
    super::activity::audited(ctx, Some(env_id), "volume", None, "prune", async {
        info!(target: "clover_lib::features::volumes", "pruning volumes; env_id={}", env_id);
        let docker = docker_client(ctx, env_id).await?;
        let options = PruneVolumesOptions {
            filters: Some(HashMap::from([("all".into(), vec!["true".into()])])),
        };
        let response = match docker.prune_volumes(Some(options)).await {
            Err(error) if unsupported_all_filter(&error) => docker.prune_volumes(None::<PruneVolumesOptions>).await?,
            result => result?,
        };

        Ok(CleanupResult {
            deleted_count: response.volumes_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
        })
    })
    .await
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
        info!(target: "clover_lib::features::volumes", "creating volume; env_id={} volume={} driver={}", env_id, name, driver);
        docker_client(ctx, env_id).await?
            .create_volume(body)
            .await?;
        Ok(())
    }).await
}

#[test]
fn prune_falls_back_only_for_unsupported_all_filter() {
    let rejected = |status_code, message: &str| {
        unsupported_all_filter(&BollardError::DockerResponseServerError {
            status_code,
            message: message.into(),
        })
    };
    assert!(rejected(400, "Invalid filter 'all'"));
    assert!(rejected(500, "filter all is not supported"));
    assert!(!rejected(403, "Invalid filter 'all'"));
    assert!(!rejected(400, "Invalid filter 'label'"));
    assert!(!rejected(500, "failed to remove all volumes"));
    assert!(!unsupported_all_filter(&BollardError::RequestTimeoutError));
}
