pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;

use bollard::models::{
    ContainerCreateBody, EndpointIpamConfig, EndpointSettings, HostConfig, NetworkingConfig, RestartPolicy,
    RestartPolicyNameEnum,
};
use bollard::query_parameters::{
    CreateContainerOptionsBuilder, InspectContainerOptionsBuilder, ListContainersOptionsBuilder,
    PruneContainersOptions, RemoveContainerOptions, RestartContainerOptions, StartContainerOptions,
    StopContainerOptions,
};
use futures_util::StreamExt;
use log::{debug, info};

use crate::docker::client::{map_bollard_error, pretty_json};
use crate::docker::mapping::api_container_to_dto;
use crate::error::AppResult;
use crate::features::cleanup::CleanupResult;
use crate::features::containers::types::*;
use crate::utils::formatting::format_bytes_u64;
use crate::utils::sort::sort_by_created_desc_then_id;

mod inspect;
mod recreate;
mod stats;

pub use super::log_stream::get_container_logs_structured;
pub(crate) use inspect::{ForwardContainer, forward_container};
pub use inspect::{get_container_detail, get_container_recreate_spec};
pub use recreate::recreate_container;
pub use stats::{list_containers_inline_stats, sample_container_stats_history};

pub async fn list_containers(ctx: &Arc<AppState>, env_id: String) -> AppResult<Vec<Container>> {
    debug!(target: "clover_lib::features::containers", "listing containers; env_id={}", env_id);
    let api = container_summaries(ctx, &env_id).await?;
    let containers: Vec<Container> = api.into_iter().map(api_container_to_dto).collect();
    info!(target: "clover_lib::features::containers", "listed containers; env_id={} count={}", env_id, containers.len());
    Ok(containers)
}

pub(super) async fn container_summaries(
    ctx: &AppState,
    env_id: &str,
) -> AppResult<Vec<bollard::models::ContainerSummary>> {
    if let Some(cached) = ctx.runtime.cached_container_summaries(env_id) {
        return Ok(cached);
    }
    let env = ctx.environment_context(env_id).await?;
    let docker = env.docker.docker_streaming().await?;
    let options = ListContainersOptionsBuilder::default().all(true).build();
    let mut api = docker.list_containers(Some(options)).await.map_err(map_bollard_error)?;
    sort_by_created_desc_then_id(
        &mut api,
        |x| x.created.unwrap_or_default(),
        |x| x.id.clone().unwrap_or_default(),
    );
    ctx.runtime.cache_container_summaries(env_id, api.clone());
    Ok(api)
}

pub async fn start_container(ctx: &Arc<AppState>, env_id: String, container_id: String) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::containers", "starting container; env_id={} container_id={}", env_id, container_id);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .start_container(&container_id, None::<StartContainerOptions>)
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "container", Some(&container_id), "start", &result).await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

pub async fn stop_container(ctx: &Arc<AppState>, env_id: String, container_id: String) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::containers", "stopping container; env_id={} container_id={}", env_id, container_id);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .stop_container(&container_id, None::<StopContainerOptions>)
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "container", Some(&container_id), "stop", &result).await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

pub async fn restart_container(ctx: &Arc<AppState>, env_id: String, container_id: String) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::containers", "restarting container; env_id={} container_id={}", env_id, container_id);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .restart_container(&container_id, None::<RestartContainerOptions>)
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "container", Some(&container_id), "restart", &result).await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

pub async fn remove_container(ctx: &Arc<AppState>, env_id: String, container_id: String, force: bool) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::containers", "removing container; env_id={} container_id={} force={}", env_id, container_id, force);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .remove_container(
                &container_id,
                Some(RemoveContainerOptions {
                    force,
                    ..Default::default()
                }),
            )
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "container", Some(&container_id), "remove", &result).await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

pub async fn prune_stopped_containers(ctx: &Arc<AppState>, env_id: String) -> AppResult<CleanupResult> {
    let result = async {
        info!(target: "clover_lib::features::containers", "pruning containers; env_id={}", env_id);
        let response = ctx
            .environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .prune_containers(None::<PruneContainersOptions>)
            .await
            .map_err(map_bollard_error)?;

        Ok(CleanupResult {
            deleted_count: response.containers_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
        })
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "container", None, "prune", &result).await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

pub async fn inspect_container(ctx: &Arc<AppState>, env_id: String, container_id: String) -> AppResult<String> {
    debug!(target: "clover_lib::features::containers", "inspecting container; env_id={} container_id={}", env_id, container_id);
    let options = InspectContainerOptionsBuilder::default().size(false).build();
    let response = ctx
        .environment_context(&env_id)
        .await?
        .docker
        .docker()
        .await?
        .inspect_container(&container_id, Some(options))
        .await
        .map_err(map_bollard_error)?;
    pretty_json(&response)
}

fn labels_lines_to_map(lines: &[String]) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for line in lines {
        let t = line.trim_start();
        if t.is_empty() {
            continue;
        }
        let Some(eq) = t.find('=') else {
            continue;
        };
        let k = t[..eq].trim();
        if k.is_empty() {
            continue;
        }
        m.insert(k.to_string(), t[eq + 1..].to_string());
    }
    m
}

fn build_run_container_body(params: &RunContainer) -> ContainerCreateBody {
    let image = params.image.trim().to_string();
    let env: Vec<String> = params.env.iter().filter(|s| !s.is_empty()).cloned().collect();
    let labels = labels_lines_to_map(&params.labels);
    let ipv4 = params.ipv4_address.trim();
    let ipv6 = params.ipv6_address.trim();
    let net = params.network.trim();
    let is_user_defined_network =
        !net.is_empty() && !matches!(net, "bridge" | "host" | "none" | "default") && !net.starts_with("container:");

    let mut exposed_ports = params.exposed_ports.clone();
    let mut port_bindings: HashMap<String, Option<Vec<bollard::models::PortBinding>>> = HashMap::new();
    for p in &params.ports {
        let proto = p.protocol.trim().to_lowercase();
        let key = format!("{}/{}", p.container_port, proto);
        if !exposed_ports.contains(&key) {
            exposed_ports.push(key.clone());
        }
        let host_port = match p.host_port {
            None | Some(0) => None,
            Some(port) => Some(port.to_string()),
        };
        port_bindings
            .entry(key)
            .or_default()
            .get_or_insert_default()
            .push(bollard::models::PortBinding {
                host_ip: Some(p.host_ip.clone()),
                host_port,
            });
    }

    let binds: Vec<String> = params
        .volumes
        .iter()
        .map(|v| {
            let host = v.host_path.trim();
            let ctr = v.container_path.trim();
            if v.read_only {
                format!("{host}:{ctr}:ro")
            } else {
                format!("{host}:{ctr}")
            }
        })
        .collect();

    let rp = params.restart_policy.trim().to_lowercase().replace('_', "-");
    let max_retry = if rp == "on-failure" {
        params.restart_max_retry.unwrap_or(0) as i64
    } else {
        0
    };
    let policy_name = if rp.is_empty() { "no" } else { rp.as_str() };
    let policy_name = RestartPolicyNameEnum::from_str(policy_name).unwrap_or(RestartPolicyNameEnum::NO);

    let nano_cpus = if params.cpu_quota_cores > 0.0 {
        let n = (params.cpu_quota_cores * 1_000_000_000f64).round() as i64;
        (n > 0).then_some(n)
    } else {
        None
    };
    let memory = (params.memory_mb > 0).then(|| (params.memory_mb as i64).saturating_mul(1024 * 1024));
    let cpu_shares = (params.cpu_shares > 0).then_some(params.cpu_shares as i64);

    let endpoint = |ipv4: &str, ipv6: &str, aliases: Option<Vec<String>>| {
        let ipam = if ipv4.is_empty() && ipv6.is_empty() {
            None
        } else {
            Some(EndpointIpamConfig {
                ipv4_address: (!ipv4.is_empty()).then_some(ipv4.to_string()),
                ipv6_address: (!ipv6.is_empty()).then_some(ipv6.to_string()),
                ..Default::default()
            })
        };
        EndpointSettings {
            ipam_config: ipam,
            aliases,
            ..Default::default()
        }
    };
    let mut endpoints = HashMap::new();
    if is_user_defined_network {
        endpoints.insert(
            net.to_owned(),
            endpoint(
                ipv4,
                ipv6,
                (!params.network_aliases.is_empty()).then(|| params.network_aliases.clone()),
            ),
        );
    }
    for n in &params.extra_networks {
        endpoints
            .entry(n.name.clone())
            .or_insert_with(|| endpoint(&n.ipv4_address, &n.ipv6_address, Some(n.aliases.clone())));
    }
    let networking_config = (!endpoints.is_empty()).then_some(NetworkingConfig {
        endpoints_config: Some(endpoints),
    });

    ContainerCreateBody {
        image: Some(image),
        user: (!params.user.is_empty()).then(|| params.user.clone()),
        working_dir: (!params.working_dir.is_empty()).then(|| params.working_dir.clone()),
        hostname: (!params.hostname.is_empty()).then(|| params.hostname.clone()),
        env: (!env.is_empty()).then_some(env),
        cmd: (!params.command.is_empty()).then_some(params.command.clone()),
        entrypoint: (!params.entrypoint.is_empty()).then_some(params.entrypoint.clone()),
        tty: Some(params.tty),
        open_stdin: Some(params.open_stdin),
        attach_stdin: Some(params.open_stdin),
        attach_stdout: Some(true),
        attach_stderr: Some(true),
        labels: (!labels.is_empty()).then_some(labels),
        exposed_ports: (!exposed_ports.is_empty()).then_some(exposed_ports),
        host_config: Some(HostConfig {
            port_bindings: (!port_bindings.is_empty()).then_some(port_bindings),
            publish_all_ports: Some(params.publish_all_ports),
            binds: (!binds.is_empty()).then_some(binds),
            tmpfs: (!params.tmpfs.is_empty()).then(|| params.tmpfs.clone().into_iter().collect()),
            network_mode: (!net.is_empty()).then_some(net.to_string()),
            restart_policy: Some(RestartPolicy {
                name: Some(policy_name),
                maximum_retry_count: Some(max_retry),
            }),
            auto_remove: Some(params.auto_remove),
            privileged: Some(params.privileged),
            cpu_shares,
            nano_cpus,
            memory,
            ..Default::default()
        }),
        networking_config,
        ..Default::default()
    }
}

pub async fn run_container(ctx: &Arc<AppState>, env_id: String, params: RunContainer) -> AppResult<String> {
    let result = async {
        let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
        let id = create(&docker, &params).await?;
        if let Err(error) = docker.start_container(&id, None::<StartContainerOptions>).await {
            // A duplicate may conflict with an occupied port. Free its name for
            // retry, without forcing removal if Docker actually started it.
            if let Err(e) = docker.remove_container(&id, None).await {
                log::warn!("failed to clean up unstarted container {id}: {e}");
            }
            return Err(map_bollard_error(error));
        }
        Ok(id)
    }
    .await;

    super::activity::audit(
        ctx,
        Some(&env_id),
        "container",
        result.as_deref().ok().or(params.name.as_deref()),
        "run",
        &result,
    )
    .await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

async fn create(docker: &bollard::Docker, params: &RunContainer) -> AppResult<String> {
    let name = params.name.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let body = build_run_container_body(params);
    let options = name.map(|name| CreateContainerOptionsBuilder::default().name(name).build());
    let created = docker
        .create_container(options, body)
        .await
        .map_err(map_bollard_error)?;
    Ok(created.id)
}

pub async fn batch_container_action(
    ctx: &Arc<AppState>,
    env_id: String,
    container_ids: Vec<String>,
    action: BatchContainerAction,
) -> AppResult<BatchActionResult> {
    let items: Vec<_> = futures_util::stream::iter(container_ids)
        .map(|id| {
            let env = env_id.clone();
            async move {
                let result = match action {
                    BatchContainerAction::Start => start_container(ctx, env, id.clone()).await,
                    BatchContainerAction::Stop => stop_container(ctx, env, id.clone()).await,
                    BatchContainerAction::Restart => restart_container(ctx, env, id.clone()).await,
                    BatchContainerAction::Remove { force } => remove_container(ctx, env, id.clone(), force).await,
                };
                BatchActionItemResult {
                    container_id: id,
                    success: result.is_ok(),
                    error: result.err(),
                }
            }
        })
        .buffered(4)
        .collect()
        .await;
    let failed = items.iter().filter(|item| !item.success).count();
    super::activity::record(
        ctx,
        Some(&env_id),
        "container",
        None,
        "batch",
        failed == 0,
        Some(serde_json::json!({"action":action,"total":items.len(),"failed":failed}).to_string()),
    )
    .await;
    Ok(BatchActionResult { items })
}
