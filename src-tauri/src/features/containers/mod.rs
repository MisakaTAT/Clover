pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;

use bollard::models::{
    ContainerCreateBody, DeviceRequest, EndpointIpamConfig, EndpointSettings, HealthConfig, HostConfig,
    HostConfigCgroupnsModeEnum, HostConfigIsolationEnum, HostConfigLogConfig, NetworkingConfig, ResourcesUlimits,
    RestartPolicy, RestartPolicyNameEnum,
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
pub use stats::{get_container_stats_history, list_containers_inline_stats};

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

fn parse_duration_nanos(value: &str) -> Option<i64> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    let mut total = 0f64;
    let mut rest = value;
    while !rest.is_empty() {
        let split = rest
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(rest.len());
        if split == 0 {
            return None;
        }
        let number = rest[..split].parse::<f64>().ok()?;
        rest = &rest[split..];
        let unit_len = if rest.starts_with("µs") {
            "µs".len()
        } else if rest.starts_with("ns") || rest.starts_with("us") {
            2
        } else if rest.starts_with("ms") {
            2
        } else if rest.starts_with('s') || rest.starts_with('m') || rest.starts_with('h') {
            1
        } else {
            return None;
        };
        let unit = &rest[..unit_len];
        total += number
            * match unit {
                "ns" => 1.,
                "us" | "µs" => 1_000.,
                "ms" => 1_000_000.,
                "s" => 1_000_000_000.,
                "m" => 60_000_000_000.,
                "h" => 3_600_000_000_000.,
                _ => return None,
            };
        rest = &rest[unit_len..];
    }
    (total > 0. && total <= i64::MAX as f64).then_some(total.round() as i64)
}

fn gpu_requests(value: &str) -> Option<Vec<DeviceRequest>> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    if value == "all" {
        return Some(vec![DeviceRequest {
            count: Some(-1),
            capabilities: Some(vec![vec!["gpu".into()]]),
            ..Default::default()
        }]);
    }
    let mut request = DeviceRequest {
        capabilities: Some(vec![vec!["gpu".into()]]),
        ..Default::default()
    };
    let mut parts = Vec::new();
    for part in value.split(',') {
        if part.contains('=') || parts.is_empty() {
            parts.push(part.to_owned());
        } else if let Some(last) = parts.last_mut() {
            last.push(',');
            last.push_str(part);
        }
    }
    for part in parts {
        let (key, value) = part.split_once('=').unwrap_or(("count", part.as_str()));
        match key {
            "count" => request.count = if value == "all" { Some(-1) } else { value.parse().ok() },
            "device" => request.device_ids = Some(value.split([',', ';']).map(str::to_owned).collect()),
            "capabilities" => request.capabilities = Some(vec![value.split([',', ';']).map(str::to_owned).collect()]),
            "driver" => request.driver = Some(value.to_owned()),
            _ => {}
        }
    }
    Some(vec![request])
}

fn parse_ulimits(values: &[String]) -> Option<Vec<ResourcesUlimits>> {
    let parsed: Vec<_> = values
        .iter()
        .filter_map(|value| {
            let (name, limits) = value.split_once('=')?;
            let (soft, hard) = limits.split_once(':').unwrap_or((limits, limits));
            Some(ResourcesUlimits {
                name: Some(name.to_owned()),
                soft: soft.parse().ok(),
                hard: hard.parse().ok(),
            })
        })
        .collect();
    (!parsed.is_empty()).then_some(parsed)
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
            let mut options: Vec<_> = v.options.split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
            if v.read_only {
                options.push("ro");
            }
            if options.is_empty() {
                format!("{host}:{ctr}")
            } else {
                format!("{host}:{ctr}:{}", options.join(","))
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

    let healthcheck = if params.no_healthcheck {
        Some(HealthConfig {
            test: Some(vec!["NONE".into()]),
            ..Default::default()
        })
    } else if !params.health_cmd.trim().is_empty()
        || !params.health_interval.trim().is_empty()
        || !params.health_timeout.trim().is_empty()
        || params.health_retries.is_some()
        || !params.health_start_period.trim().is_empty()
        || !params.health_start_interval.trim().is_empty()
    {
        Some(HealthConfig {
            test: (!params.health_cmd.trim().is_empty())
                .then(|| vec!["CMD-SHELL".into(), params.health_cmd.trim().into()]),
            interval: parse_duration_nanos(&params.health_interval),
            timeout: parse_duration_nanos(&params.health_timeout),
            retries: params.health_retries.map(i64::from),
            start_period: parse_duration_nanos(&params.health_start_period),
            start_interval: parse_duration_nanos(&params.health_start_interval),
        })
    } else {
        None
    };
    let log_config =
        (!params.log_driver.trim().is_empty() || !params.log_options.is_empty()).then(|| HostConfigLogConfig {
            typ: (!params.log_driver.trim().is_empty()).then(|| params.log_driver.trim().to_owned()),
            config: (!params.log_options.is_empty()).then(|| params.log_options.clone().into_iter().collect()),
        });

    let nano_cpus = if params.cpu_quota_cores > 0.0 {
        let n = (params.cpu_quota_cores * 1_000_000_000f64).round() as i64;
        (n > 0).then_some(n)
    } else {
        None
    };
    let memory = (params.memory_mb > 0).then(|| (params.memory_mb as i64).saturating_mul(1024 * 1024));
    let cpu_shares = (params.cpu_shares > 0).then_some(params.cpu_shares as i64);

    let endpoint = |ipv4: &str, ipv6: &str, aliases: Option<Vec<String>>, mac: Option<String>| {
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
            mac_address: mac,
            ..Default::default()
        }
    };
    let mut endpoints = HashMap::new();
    if is_user_defined_network || (matches!(net, "bridge" | "default") && !params.mac_address.is_empty()) {
        endpoints.insert(
            if net == "default" {
                "bridge".to_owned()
            } else {
                net.to_owned()
            },
            endpoint(
                ipv4,
                ipv6,
                (!params.network_aliases.is_empty()).then(|| params.network_aliases.clone()),
                (!params.mac_address.is_empty()).then(|| params.mac_address.clone()),
            ),
        );
    }
    for n in &params.extra_networks {
        endpoints
            .entry(n.name.clone())
            .or_insert_with(|| endpoint(&n.ipv4_address, &n.ipv6_address, Some(n.aliases.clone()), None));
    }
    let networking_config = (!endpoints.is_empty()).then_some(NetworkingConfig {
        endpoints_config: Some(endpoints),
    });

    ContainerCreateBody {
        image: Some(image),
        user: (!params.user.is_empty()).then(|| params.user.clone()),
        working_dir: (!params.working_dir.is_empty()).then(|| params.working_dir.clone()),
        hostname: (!params.hostname.is_empty()).then(|| params.hostname.clone()),
        domainname: (!params.domainname.is_empty()).then(|| params.domainname.clone()),
        stop_signal: (!params.stop_signal.is_empty()).then(|| params.stop_signal.clone()),
        stop_timeout: params.stop_timeout.map(i64::from),
        env: (!env.is_empty()).then_some(env),
        cmd: (!params.command.is_empty()).then_some(params.command.clone()),
        entrypoint: (!params.entrypoint.is_empty()).then_some(params.entrypoint.clone()),
        healthcheck,
        tty: Some(params.tty),
        open_stdin: Some(params.open_stdin),
        attach_stdin: Some(params.attach.iter().any(|value| value == "stdin") || params.open_stdin),
        attach_stdout: Some(params.attach.is_empty() || params.attach.iter().any(|value| value == "stdout")),
        attach_stderr: Some(params.attach.is_empty() || params.attach.iter().any(|value| value == "stderr")),
        labels: (!labels.is_empty()).then_some(labels),
        exposed_ports: (!exposed_ports.is_empty()).then_some(exposed_ports),
        host_config: Some(HostConfig {
            port_bindings: (!port_bindings.is_empty()).then_some(port_bindings),
            publish_all_ports: Some(params.publish_all_ports),
            binds: (!binds.is_empty()).then_some(binds),
            tmpfs: (!params.tmpfs.is_empty()).then(|| params.tmpfs.clone().into_iter().collect()),
            readonly_rootfs: Some(params.read_only),
            init: Some(params.init),
            pids_limit: params.pids_limit.map(i64::from),
            oom_kill_disable: Some(params.oom_kill_disable),
            memory_reservation: (params.memory_reservation_mb > 0)
                .then(|| (params.memory_reservation_mb as i64).saturating_mul(1024 * 1024)),
            memory_swap: params
                .memory_swap_mb
                .map(|v| if v == -1 { -1 } else { i64::from(v) * 1024 * 1024 }),
            memory_swappiness: params.memory_swappiness.map(i64::from),
            cpu_period: params.cpu_period_us.map(i64::from),
            cpu_quota: params.cpu_quota_us.map(i64::from),
            cpu_realtime_period: params.cpu_realtime_period_us.map(i64::from),
            cpu_realtime_runtime: params.cpu_realtime_runtime_us.map(i64::from),
            cpuset_cpus: (!params.cpuset_cpus.is_empty()).then(|| params.cpuset_cpus.clone()),
            cpuset_mems: (!params.cpuset_mems.is_empty()).then(|| params.cpuset_mems.clone()),
            blkio_weight: params.blkio_weight,
            device_cgroup_rules: (!params.device_cgroup_rules.is_empty()).then(|| params.device_cgroup_rules.clone()),
            oom_score_adj: params.oom_score_adj.map(i64::from),
            ulimits: parse_ulimits(&params.ulimits),
            shm_size: (params.shm_size_mb > 0).then(|| (params.shm_size_mb as i64).saturating_mul(1024 * 1024)),
            cap_add: (!params.cap_add.is_empty()).then(|| params.cap_add.clone()),
            cap_drop: (!params.cap_drop.is_empty()).then(|| params.cap_drop.clone()),
            security_opt: (!params.security_opt.is_empty()).then(|| params.security_opt.clone()),
            dns: (!params.dns.is_empty()).then(|| params.dns.clone()),
            dns_search: (!params.dns_search.is_empty()).then(|| params.dns_search.clone()),
            dns_options: (!params.dns_options.is_empty()).then(|| params.dns_options.clone()),
            extra_hosts: (!params.extra_hosts.is_empty()).then(|| params.extra_hosts.clone()),
            sysctls: (!params.sysctls.is_empty()).then(|| params.sysctls.clone().into_iter().collect()),
            cgroup_parent: (!params.cgroup_parent.is_empty()).then(|| params.cgroup_parent.clone()),
            runtime: (!params.runtime.is_empty()).then(|| params.runtime.clone()),
            pid_mode: (!params.pid_mode.is_empty()).then(|| params.pid_mode.clone()),
            ipc_mode: (!params.ipc_mode.is_empty()).then(|| params.ipc_mode.clone()),
            userns_mode: (!params.userns_mode.is_empty()).then(|| params.userns_mode.clone()),
            cgroupns_mode: (!params.cgroupns_mode.is_empty()).then(|| {
                HostConfigCgroupnsModeEnum::from_str(&params.cgroupns_mode).unwrap_or(HostConfigCgroupnsModeEnum::EMPTY)
            }),
            group_add: (!params.group_add.is_empty()).then(|| params.group_add.clone()),
            links: (!params.links.is_empty()).then(|| params.links.clone()),
            devices: (!params.devices.is_empty()).then(|| {
                params
                    .devices
                    .iter()
                    .map(|device| bollard::models::DeviceMapping {
                        path_on_host: Some(device.host_path.clone()),
                        path_in_container: Some(device.container_path.clone()),
                        cgroup_permissions: Some(device.permissions.clone()),
                    })
                    .collect()
            }),
            device_requests: gpu_requests(&params.gpus),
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
            log_config,
            storage_opt: (!params.storage_opt.is_empty()).then(|| params.storage_opt.clone().into_iter().collect()),
            volume_driver: (!params.volume_driver.is_empty()).then(|| params.volume_driver.clone()),
            volumes_from: (!params.volumes_from.is_empty()).then(|| params.volumes_from.clone()),
            uts_mode: (!params.uts_mode.is_empty()).then(|| params.uts_mode.clone()),
            isolation: (!params.isolation.is_empty()).then(|| {
                HostConfigIsolationEnum::from_str(&params.isolation).unwrap_or(HostConfigIsolationEnum::EMPTY)
            }),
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
    let mut builder = CreateContainerOptionsBuilder::default();
    if let Some(name) = name {
        builder = builder.name(name);
    }
    if !params.platform.trim().is_empty() {
        builder = builder.platform(params.platform.trim());
    }
    let options = Some(builder.build());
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
