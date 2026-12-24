pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use std::collections::HashMap;
use std::sync::Arc;

use bollard::models::{Volume, VolumeCreateRequest, VolumePruneResponse};
use bollard::query_parameters::{ListVolumesOptions, PruneVolumesOptions, RemoveVolumeOptions};
use log::{debug, info};

use crate::docker::client::{map_bollard_error, pretty_json};
use crate::error::AppResult;
use crate::features::cleanup::CleanupResult;
use crate::features::containers;
use crate::features::volumes::types::{Volume as VolumeDto, VolumeMount};
use crate::utils::formatting::{format_bytes_u64, format_datetime_string, format_time_ago_from_datetime_string};
use crate::utils::sort::sort_by_created_desc_then_id;

pub async fn list_volumes(ctx: &Arc<AppState>, env_id: String) -> AppResult<Vec<VolumeDto>> {
    debug!(target: "clover_lib::features::volumes", "listing volumes; env_id={}", env_id);
    let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
    let (api_result, containers_result) = tokio::join!(
        docker.list_volumes(None::<ListVolumesOptions>),
        containers::container_summaries(ctx, &env_id)
    );
    let api = api_result.map_err(map_bollard_error)?;
    let containers = containers_result?;

    let mut list = api.volumes.unwrap_or_default();
    sort_by_created_desc_then_id(
        &mut list,
        |x| x.created_at.clone().map(|v| v.to_string()).unwrap_or_default(),
        |x| x.name.clone(),
    );

    let mut mounts: HashMap<&str, Vec<VolumeMount>> = HashMap::new();
    for c in containers.iter() {
        let id = c.id.as_deref().unwrap_or_default();
        let name = c
            .names
            .as_deref()
            .and_then(|names| names.first())
            .map(|n| n.trim_start_matches('/').to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| id.chars().take(12).collect());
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
                created_at: v
                    .created_at
                    .clone()
                    .map(|v| format_datetime_string(&v.to_string()))
                    .unwrap_or_default(),
                created_ago: v
                    .created_at
                    .clone()
                    .map(|v| format_time_ago_from_datetime_string(&v.to_string()))
                    .unwrap_or_default(),
                stack: v
                    .labels
                    .get("com.docker.compose.project")
                    .or_else(|| v.labels.get("com.docker.stack.namespace"))
                    .cloned()
                    .unwrap_or_default(),
                mounts,
            }
        })
        .collect();
    info!(target: "clover_lib::features::volumes", "listed volumes; env_id={} count={}", env_id, volumes.len());
    Ok(volumes)
}

pub async fn inspect_volume(ctx: &Arc<AppState>, env_id: String, name: String) -> AppResult<String> {
    debug!(target: "clover_lib::features::volumes", "inspecting volume; env_id={} volume={}", env_id, name);
    let response = ctx
        .environment_context(&env_id)
        .await?
        .docker
        .docker()
        .await?
        .inspect_volume(&name)
        .await
        .map_err(map_bollard_error)?;
    pretty_json(&response)
}

pub async fn remove_volume(ctx: &Arc<AppState>, env_id: String, name: String) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::volumes", "removing volume; env_id={} volume={}", env_id, name);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .remove_volume(&name, None::<RemoveVolumeOptions>)
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "volume", Some(&name), "remove", &result).await;
    result
}

pub async fn prune_unused_volumes(ctx: &Arc<AppState>, env_id: String) -> AppResult<CleanupResult> {
    let result = async {
        info!(target: "clover_lib::features::volumes", "pruning volumes; env_id={}", env_id);
        let response: VolumePruneResponse = ctx
            .environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .prune_volumes(None::<PruneVolumesOptions>)
            .await
            .map_err(map_bollard_error)?;

        Ok(CleanupResult {
            deleted_count: response.volumes_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
        })
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "volume", None, "prune", &result).await;
    result
}

pub async fn create_volume(
    ctx: &Arc<AppState>,
    env_id: String,
    name: String,
    driver: Option<String>,
    driver_opts: Option<std::collections::HashMap<String, String>>,
) -> AppResult<()> {
    let result = async {
        let name = name.trim().to_string();
        let driver = driver.unwrap_or_default().trim().to_string();
        let driver = if driver.is_empty() { "local".to_string() } else { driver };
        let body = VolumeCreateRequest {
            name: Some(name.clone()),
            driver: Some(driver.clone()),
            driver_opts: driver_opts.filter(|m| !m.is_empty()),
            ..Default::default()
        };
        info!(target: "clover_lib::features::volumes", "creating volume; env_id={} volume={} driver={}", env_id, name, driver);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .create_volume(body)
            .await
            .map_err(map_bollard_error)?;
        Ok(())
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "volume", Some(&name), "create", &result).await;
    result
}
