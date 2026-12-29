use super::*;
use crate::{AppError, docker::client::docker_api_error};
use bollard::models::{ContainerInspectResponse, PortMap};
use http_body_util::BodyExt;
use std::collections::BTreeMap;

async fn inspect(ctx: &AppState, env_id: &str, id: &str) -> AppResult<ContainerInspectResponse> {
    Ok(docker_client(ctx, env_id).await?.inspect_container(id, None).await?)
}

pub(crate) struct ForwardContainer {
    pub id: String,
    pub name: String,
    pub running: bool,
    pub host_network: bool,
    pub addresses: Vec<String>,
    pub ports: Vec<ContainerPortMapping>,
}

pub(crate) async fn forward_container(ctx: &AppState, env_id: &str, id: &str) -> AppResult<ForwardContainer> {
    let raw = inspect(ctx, env_id, id).await?;
    let addresses = networks(&raw, true)
        .into_iter()
        .flat_map(|n| [n.ipv4_address, n.ipv6_address])
        .collect();
    Ok(ForwardContainer {
        id: raw.id.clone().unwrap_or_default(),
        name: raw
            .name
            .as_deref()
            .unwrap_or_default()
            .trim_start_matches('/')
            .to_owned(),
        running: raw.state.as_ref().and_then(|s| s.running).unwrap_or(false),
        host_network: raw.host_config.as_ref().and_then(|h| h.network_mode.as_deref()) == Some("host"),
        addresses,
        ports: ports(&raw, true),
    })
}

// Use requested bindings for recreation. Runtime ports can contain ephemeral
// assignments or both v4 and v6 entries for a single wildcard binding.
fn ports(raw: &ContainerInspectResponse, runtime: bool) -> Vec<ContainerPortMapping> {
    let mut bindings = raw
        .host_config
        .as_ref()
        .and_then(|h| h.port_bindings.clone())
        .unwrap_or_default();
    if runtime {
        for key in raw.config.iter().flat_map(|c| c.exposed_ports.iter().flatten()) {
            bindings.entry(key.clone()).or_default();
        }
        if let Some(actual) = raw.network_settings.as_ref().and_then(|s| s.ports.as_ref()) {
            for (key, value) in actual {
                if value.as_ref().is_some_and(|v| !v.is_empty()) || !bindings.contains_key(key) {
                    bindings.insert(key.clone(), value.clone());
                }
            }
        }
    }
    port_mappings(bindings, runtime)
}

fn port_mappings(bindings: PortMap, include_exposed: bool) -> Vec<ContainerPortMapping> {
    let mut result = vec![];
    for (key, items) in bindings {
        let (port, protocol) = key.split_once('/').unwrap_or((&key, "tcp"));
        let Ok(container_port) = port.parse() else { continue };
        let mut items = items.unwrap_or_default();
        if items.is_empty() && include_exposed {
            items.push(Default::default())
        }
        for binding in items {
            result.push(ContainerPortMapping {
                container_port,
                protocol: protocol.into(),
                host_ip: binding.host_ip.unwrap_or_default(),
                host_port: binding.host_port.and_then(|p| p.parse().ok()),
            });
        }
    }
    result.sort_by(|a, b| {
        (a.container_port, &a.protocol, &a.host_ip, a.host_port).cmp(&(
            b.container_port,
            &b.protocol,
            &b.host_ip,
            b.host_port,
        ))
    });
    result
}

fn networks(raw: &ContainerInspectResponse, runtime: bool) -> Vec<ContainerNetworkAttachment> {
    let mut items = vec![];
    for (name, endpoint) in raw.network_settings.iter().flat_map(|s| s.networks.iter().flatten()) {
        let ipam = endpoint.ipam_config.clone().unwrap_or_default();
        let address = |actual: &Option<String>, configured: Option<String>| {
            actual
                .clone()
                .filter(|s| runtime && !s.is_empty())
                .or(configured)
                .unwrap_or_default()
        };
        items.push(ContainerNetworkAttachment {
            name: name.clone(),
            ipv4_address: address(&endpoint.ip_address, ipam.ipv4_address),
            ipv6_address: address(&endpoint.global_ipv6_address, ipam.ipv6_address),
            gateway: endpoint.gateway.clone().unwrap_or_default(),
            aliases: endpoint.aliases.clone().unwrap_or_default(),
        });
    }
    items.sort_by(|a, b| a.name.cmp(&b.name));
    items
}

fn mounts(raw: &ContainerInspectResponse) -> impl Iterator<Item = (ContainerMount, &str)> {
    raw.mounts.iter().flatten().map(|m| {
        let mode = m.mode.as_deref().unwrap_or("");
        (
            ContainerMount {
                kind: m.typ.clone().unwrap_or_default(),
                name: m.name.clone().unwrap_or_default(),
                source: m.source.clone().unwrap_or_default(),
                destination: m.destination.clone().unwrap_or_default(),
                read_only: !m.rw.unwrap_or_else(|| !mode.split(',').any(|v| v == "ro")),
            },
            mode,
        )
    })
}

fn restart_policy(policy: &RestartPolicy) -> String {
    policy
        .name
        .map(|n| n.to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "no".into())
}

fn format_health_duration(value: Option<i64>) -> String {
    let Some(value) = value.filter(|value| *value > 0) else {
        return String::new();
    };
    if value % 1_000_000_000 == 0 {
        format!("{}s", value / 1_000_000_000)
    } else if value % 1_000_000 == 0 {
        format!("{}ms", value / 1_000_000)
    } else if value % 1_000 == 0 {
        format!("{}us", value / 1_000)
    } else {
        format!("{value}ns")
    }
}

fn is_ip_derived_mac(mac: &str, ipv4: &str) -> bool {
    let Ok(ip) = ipv4.parse::<std::net::Ipv4Addr>() else {
        return false;
    };
    let [a, b, c, d] = ip.octets();
    mac.eq_ignore_ascii_case(&format!("02:42:{a:02x}:{b:02x}:{c:02x}:{d:02x}"))
}

fn spec(raw: &ContainerInspectResponse, config_mac: Option<String>) -> RunContainer {
    let config = raw.config.clone().unwrap_or_default();
    let host = raw.host_config.clone().unwrap_or_default();
    let policy = host.restart_policy.unwrap_or_default();
    let health = config.healthcheck.clone().unwrap_or_default();
    let health_test = health.test.clone().unwrap_or_default();
    let no_healthcheck = health_test.first().is_some_and(|value| value == "NONE");
    let health_cmd = if no_healthcheck || health_test.len() < 2 {
        String::new()
    } else {
        health_test[1..].join(" ")
    };
    let log = host.log_config.clone().unwrap_or_default();
    let mut networks = networks(raw, false);
    let mut tmpfs = host.tmpfs.unwrap_or_default();
    for mount in raw
        .mounts
        .iter()
        .flatten()
        .filter(|m| m.typ.as_deref() == Some("tmpfs"))
    {
        if let Some(path) = &mount.destination {
            tmpfs
                .entry(path.clone())
                .or_insert_with(|| mount.mode.clone().unwrap_or_default());
        }
    }
    let network = host
        .network_mode
        .filter(|s| !s.is_empty())
        .or_else(|| networks.first().map(|n| n.name.clone()))
        .unwrap_or_else(|| "bridge".into());
    let raw_networks = raw.network_settings.as_ref().and_then(|s| s.networks.as_ref());
    let primary = networks
        .iter()
        .position(|n| {
            n.name == network
                || (network == "default" && n.name == "bridge")
                || raw_networks
                    .and_then(|endpoints| endpoints.get(&n.name))
                    .and_then(|endpoint| endpoint.network_id.as_deref())
                    .is_some_and(|id| id == network)
        })
        .map(|i| networks.remove(i));
    let mac_address = raw_networks
        .and_then(|endpoints| endpoints.get(&primary.as_ref()?.name))
        .and_then(|endpoint| {
            let mac = endpoint.mac_address.as_deref().filter(|s| !s.is_empty())?;
            let ip = endpoint.ip_address.as_deref().unwrap_or_default();
            (!is_ip_derived_mac(mac, ip)).then(|| mac.to_owned())
        })
        .or(config_mac.filter(|s| !s.is_empty()))
        .unwrap_or_default();
    let quota = host.nano_cpus.unwrap_or_default().max(0) as f64 / 1e9;
    let hostname = config
        .hostname
        .filter(|h| h.len() != 12 || !raw.id.as_deref().unwrap_or_default().starts_with(h))
        .unwrap_or_default();
    RunContainer {
        image: crate::docker::mapping::source_image(
            config.image.or_else(|| raw.image.clone()).unwrap_or_default(),
            config.labels.as_ref(),
        ),
        platform: raw.platform.clone().filter(|v| v.contains('/')).unwrap_or_default(),
        health_cmd,
        health_interval: format_health_duration(health.interval),
        health_timeout: format_health_duration(health.timeout),
        health_retries: health.retries.filter(|value| *value > 0).map(|value| value as u32),
        health_start_period: format_health_duration(health.start_period),
        health_start_interval: format_health_duration(health.start_interval),
        no_healthcheck,
        log_driver: log.typ.unwrap_or_default(),
        log_options: log.config.unwrap_or_default().into_iter().collect(),
        name: raw.name.as_deref().map(|n| n.trim_start_matches('/').to_owned()),
        env: config.env.unwrap_or_default(),
        ports: ports(raw, false)
            .into_iter()
            .map(|p| RunContainerPortSpec {
                container_port: p.container_port,
                host_port: p.host_port,
                host_ip: p.host_ip,
                protocol: p.protocol,
            })
            .collect(),
        volumes: mounts(raw)
            .filter(|(m, _)| matches!(m.kind.as_str(), "bind" | "volume" | ""))
            .map(|(m, mode)| RunContainerVolumeSpec {
                host_path: if !m.name.is_empty() { m.name } else { m.source },
                options: mode
                    .split(',')
                    .filter(|option| !matches!(*option, "ro" | "rw" | ""))
                    .collect::<Vec<_>>()
                    .join(","),
                container_path: m.destination,
                read_only: m.read_only,
            })
            .collect(),
        restart_policy: restart_policy(&policy),
        restart_max_retry: policy.maximum_retry_count.and_then(|n| n.try_into().ok()),
        publish_all_ports: host.publish_all_ports.unwrap_or_default(),
        network,
        extra_networks: networks,
        network_aliases: primary.as_ref().map(|n| n.aliases.clone()).unwrap_or_default(),
        tmpfs: tmpfs.into_iter().collect(),
        exposed_ports: config.exposed_ports.unwrap_or_default(),
        ipv4_address: primary.as_ref().map(|n| n.ipv4_address.clone()).unwrap_or_default(),
        ipv6_address: primary.map(|n| n.ipv6_address).unwrap_or_default(),
        command: config.cmd.unwrap_or_default(),
        entrypoint: config.entrypoint.unwrap_or_default(),
        user: config.user.unwrap_or_default(),
        working_dir: config.working_dir.unwrap_or_default(),
        hostname,
        domainname: config.domainname.unwrap_or_default(),
        mac_address,
        stop_signal: config.stop_signal.unwrap_or_default(),
        stop_timeout: config.stop_timeout.and_then(|v| i32::try_from(v).ok()),
        read_only: host.readonly_rootfs.unwrap_or_default(),
        init: host.init.unwrap_or_default(),
        pids_limit: host.pids_limit.and_then(|v| i32::try_from(v).ok()),
        oom_kill_disable: host.oom_kill_disable.unwrap_or_default(),
        memory_reservation_mb: (host.memory_reservation.unwrap_or_default().max(0) / (1024 * 1024)) as u32,
        memory_swap_mb: host
            .memory_swap
            .and_then(|v| i32::try_from(if v == -1 { -1 } else { v / (1024 * 1024) }).ok()),
        memory_swappiness: host.memory_swappiness.and_then(|v| u32::try_from(v).ok()),
        cpu_period_us: host.cpu_period.and_then(|v| u32::try_from(v).ok()),
        cpu_quota_us: host.cpu_quota.and_then(|v| i32::try_from(v).ok()),
        cpu_realtime_period_us: host.cpu_realtime_period.and_then(|v| u32::try_from(v).ok()),
        cpu_realtime_runtime_us: host.cpu_realtime_runtime.and_then(|v| i32::try_from(v).ok()),
        cpuset_cpus: host.cpuset_cpus.unwrap_or_default(),
        cpuset_mems: host.cpuset_mems.unwrap_or_default(),
        blkio_weight: host.blkio_weight,
        device_cgroup_rules: host.device_cgroup_rules.unwrap_or_default(),
        oom_score_adj: host.oom_score_adj.and_then(|v| i32::try_from(v).ok()),
        shm_size_mb: (host.shm_size.unwrap_or_default().max(0) / (1024 * 1024)) as u32,
        cap_add: host.cap_add.unwrap_or_default(),
        cap_drop: host.cap_drop.unwrap_or_default(),
        security_opt: host.security_opt.unwrap_or_default(),
        dns: host.dns.unwrap_or_default(),
        dns_search: host.dns_search.unwrap_or_default(),
        dns_options: host.dns_options.unwrap_or_default(),
        extra_hosts: host.extra_hosts.unwrap_or_default(),
        sysctls: host.sysctls.unwrap_or_default().into_iter().collect(),
        cgroup_parent: host.cgroup_parent.unwrap_or_default(),
        runtime: host.runtime.unwrap_or_default(),
        pid_mode: host.pid_mode.unwrap_or_default(),
        ipc_mode: host.ipc_mode.unwrap_or_default(),
        userns_mode: host.userns_mode.unwrap_or_default(),
        cgroupns_mode: host.cgroupns_mode.map(|v| v.to_string()).unwrap_or_default(),
        group_add: host.group_add.unwrap_or_default(),
        links: host.links.unwrap_or_default(),
        devices: host
            .devices
            .unwrap_or_default()
            .into_iter()
            .filter_map(|device| {
                Some(RunContainerDevice {
                    host_path: device.path_on_host?,
                    container_path: device.path_in_container?,
                    permissions: device.cgroup_permissions.unwrap_or_else(|| "rwm".into()),
                })
            })
            .collect(),
        gpus: host
            .device_requests
            .iter()
            .flatten()
            .find(|request| request.capabilities.iter().flatten().flatten().any(|cap| cap == "gpu"))
            .map(|request| {
                let mut options = Vec::new();
                if let Some(driver) = request.driver.as_ref().filter(|s| !s.is_empty()) {
                    options.push(format!("driver={driver}"));
                }
                if let Some(ids) = request.device_ids.as_ref().filter(|ids| !ids.is_empty()) {
                    options.push(format!("device={}", ids.join(",")));
                } else {
                    options.push(match request.count {
                        Some(n) if n > 0 => format!("count={n}"),
                        _ => "count=all".to_string(),
                    });
                }
                if let Some(caps) = request
                    .capabilities
                    .as_ref()
                    .and_then(|groups| groups.first())
                    .filter(|group| group.len() > 1)
                {
                    options.push(format!("capabilities={}", caps.join(",")));
                }
                options.join(",")
            })
            .unwrap_or_default(),
        attach: Vec::new(),
        isolation: host.isolation.map(|value| value.to_string()).unwrap_or_default(),
        storage_opt: host.storage_opt.unwrap_or_default().into_iter().collect(),
        volume_driver: host.volume_driver.unwrap_or_default(),
        volumes_from: host.volumes_from.unwrap_or_default(),
        ulimits: host
            .ulimits
            .unwrap_or_default()
            .into_iter()
            .map(|value| {
                format!(
                    "{}={}:{}",
                    value.name.unwrap_or_default(),
                    value.soft.unwrap_or_default(),
                    value.hard.unwrap_or_default()
                )
            })
            .collect(),
        uts_mode: host.uts_mode.unwrap_or_default(),
        labels: config
            .labels
            .unwrap_or_default()
            .into_iter()
            .collect::<BTreeMap<_, _>>()
            .into_iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect(),
        auto_remove: host.auto_remove.unwrap_or_default(),
        privileged: host.privileged.unwrap_or_default(),
        tty: config.tty.unwrap_or_default(),
        open_stdin: config.open_stdin.unwrap_or_default(),
        cpu_shares: host.cpu_shares.and_then(|v| v.try_into().ok()).unwrap_or_default(),
        cpu_quota_cores: quota,
        memory_mb: (host.memory.unwrap_or_default().max(0) / 1048576) as u32,
    }
}

fn recreate_spec(data: serde_json::Value) -> AppResult<RunContainer> {
    // Bollard's current ContainerConfig drops the Config.MacAddress field from older engines.
    let config_mac = data["Config"]["MacAddress"].as_str().map(str::to_owned);
    Ok(spec(&serde_json::from_value(data)?, config_mac))
}

pub async fn get_container_recreate_spec(ctx: &AppState, env_id: &str, container_id: &str) -> AppResult<RunContainer> {
    let env = ctx.environment_context(env_id).await?;
    let version = env.docker.api_version().await?;
    let id = container_id.trim_start_matches('/');
    if !id.starts_with(|c: char| c.is_ascii_alphanumeric())
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
    {
        return Err(AppError::validation("container.invalid_recreate"));
    }
    let request = hyper::Request::get(format!("http://localhost/v{version}/containers/{id}/json"))
        .body(bollard::body_full(bytes::Bytes::new()))
        .map_err(|e| AppError::internal("docker.request_failed").with_source(e))?;
    let timeout = std::time::Duration::from_secs(crate::config::timeouts::DOCKER_HTTP_REQUEST_TIMEOUT_SECS);
    tokio::time::timeout(timeout, async {
        let response = env.docker.transport.send_pooled(request).await?;
        let status = response.status();
        let bytes = response
            .into_body()
            .collect()
            .await
            .map_err(|e| AppError::unavailable("docker.request_failed").with_source(e))?
            .to_bytes();
        if !status.is_success() {
            let message = serde_json::from_slice::<serde_json::Value>(&bytes)
                .ok()
                .and_then(|data| data["message"].as_str().map(str::to_owned));
            return Err(docker_api_error(status.as_u16(), message));
        }
        recreate_spec(serde_json::from_slice(&bytes)?)
    })
    .await
    .map_err(|_| {
        AppError::timeout("docker.request_timeout")
            .with_detail(format!(
                "Container inspect request exceeded {} seconds",
                timeout.as_secs()
            ))
            .retryable(true)
    })?
}

pub async fn list_containers_restart_counts(
    ctx: &AppState,
    env_id: &str,
    container_ids: Vec<String>,
) -> AppResult<Vec<ContainerRestartCount>> {
    let mut counts = Vec::with_capacity(container_ids.len());
    let mut missing = Vec::new();
    for id in container_ids {
        if let Some(restart_count) = ctx.runtime.cached_container_restart_count(env_id, &id) {
            counts.push(ContainerRestartCount {
                container_id: id,
                restart_count,
            });
        } else {
            missing.push(id);
        }
    }
    if missing.is_empty() {
        return Ok(counts);
    }
    let docker = docker_client(ctx, env_id).await?;
    let mut requests = futures_util::stream::iter(missing)
        .map(|id| {
            let docker = docker.clone();
            async move {
                let result = docker.inspect_container(&id, None).await;
                (id, result)
            }
        })
        .buffer_unordered(4);
    let mut first_error = None;
    while let Some((container_id, result)) = requests.next().await {
        match result {
            Ok(raw) => {
                let restart_count = raw.restart_count.unwrap_or_default().max(0) as u32;
                ctx.runtime
                    .cache_container_restart_count(env_id, container_id.clone(), restart_count);
                counts.push(ContainerRestartCount {
                    container_id,
                    restart_count,
                });
            }
            Err(error) => {
                let error: AppError = error.into();
                log::debug!(
                    "container inspect unavailable; env_id={env_id} container_id={container_id} code={}",
                    error.code
                );
                if !matches!(
                    error.kind,
                    crate::AppErrorKind::NotFound | crate::AppErrorKind::Conflict
                ) {
                    first_error.get_or_insert(error);
                }
            }
        }
    }
    if counts.is_empty()
        && let Some(error) = first_error
    {
        return Err(error);
    }
    Ok(counts)
}

pub async fn get_container_detail(ctx: &AppState, env_id: &str, container_id: &str) -> AppResult<ContainerDetail> {
    let raw = inspect(ctx, env_id, container_id).await?;
    let raw_inspect_json = pretty_json(&raw)?;
    let ports = ports(&raw, true);
    let networks = networks(&raw, true);
    let mounts = mounts(&raw).map(|(m, _)| m).collect();
    let state = raw.state.unwrap_or_default();
    let status = state.status.map(|s| s.to_string()).unwrap_or_default();
    let host = raw.host_config.unwrap_or_default();
    let config = raw.config.unwrap_or_default();
    let image = crate::docker::mapping::source_image(
        config.image.or_else(|| raw.image.clone()).unwrap_or_default(),
        config.labels.as_ref(),
    );
    let stack = config
        .labels
        .as_ref()
        .and_then(crate::docker::mapping::stack_label)
        .cloned()
        .unwrap_or_default();
    let labels = config.labels.unwrap_or_default().into_iter().collect();
    let quota = host.nano_cpus.unwrap_or_default().max(0) as f64 / 1e9;
    Ok(ContainerDetail {
        raw_inspect_json,
        ports,
        networks,
        mounts,
        id: raw.id.unwrap_or_else(|| container_id.to_owned()),
        name: raw.name.as_deref().unwrap_or("").trim_start_matches('/').to_owned(),
        image,
        image_id: raw.image.unwrap_or_default(),
        state: status.clone(),
        status: state.error.filter(|s| !s.is_empty()).unwrap_or(status),
        health_status: state
            .health
            .and_then(|h| h.status)
            .map(|s| s.to_string())
            .unwrap_or_default(),
        started_at: state.started_at.unwrap_or_default(),
        finished_at: state.finished_at.unwrap_or_default(),
        restart_count: raw.restart_count.unwrap_or_default().max(0) as u32,
        created_at: raw.created.map(|d| d.to_string()).unwrap_or_default(),
        platform: raw.platform.unwrap_or_default(),
        stack,
        labels,
        env: config.env.unwrap_or_default(),
        command: config.cmd.unwrap_or_default(),
        entrypoint: config.entrypoint.unwrap_or_default(),
        user: config.user.unwrap_or_default(),
        working_dir: config.working_dir.unwrap_or_default(),
        hostname: config.hostname.unwrap_or_default(),
        restart_policy: restart_policy(&host.restart_policy.unwrap_or_default()),
        cpu_shares: host.cpu_shares.and_then(|v| v.try_into().ok()).unwrap_or_default(),
        cpu_quota_cores: match host.cpu_quota {
            Some(limit) if limit > 0 && quota == 0.0 => {
                limit as f64 / host.cpu_period.filter(|v| *v > 0).unwrap_or(100_000) as f64
            }
            _ => quota,
        },
        memory_mb: (host.memory.unwrap_or_default().max(0) / 1048576) as u32,
        privileged: host.privileged.unwrap_or_default(),
        tty: config.tty.unwrap_or_default(),
        open_stdin: config.open_stdin.unwrap_or_default(),
    })
}

pub async fn get_container_processes(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
) -> AppResult<ContainerProcesses> {
    let docker = docker_client(ctx, env_id).await?;
    let aux = bollard::query_parameters::TopOptionsBuilder::default()
        .ps_args("aux")
        .build();
    let response = match docker.top_processes(container_id, Some(aux)).await {
        Ok(res) => res,
        Err(
            err @ bollard::errors::Error::DockerResponseServerError {
                status_code: 404 | 409, ..
            },
        ) => {
            return Err(err.into());
        }
        Err(_) => docker.top_processes(container_id, None).await?,
    };
    Ok(ContainerProcesses {
        titles: response.titles.unwrap_or_default(),
        processes: response.processes.unwrap_or_default(),
    })
}

#[test]
fn recreate_preserves_primary_mac_then_falls_back_to_config() {
    let mut raw = serde_json::json!({
        "Config": {"Image":"app:latest", "MacAddress":"02:00:00:00:00:01"},
        "HostConfig": {"NetworkMode":"default"},
        "NetworkSettings": {"Networks": {
            "aux": {"MacAddress":"02:00:00:00:00:03"},
            "bridge": {"MacAddress":"02:00:00:00:00:02"}
        }}
    });
    let params = recreate_spec(raw.clone()).unwrap();
    let endpoints = build_run_container_body(&params)
        .networking_config
        .unwrap()
        .endpoints_config
        .unwrap();
    assert_eq!(endpoints["bridge"].mac_address.as_deref(), Some("02:00:00:00:00:02"));
    raw["NetworkSettings"]["Networks"]["bridge"]["MacAddress"] = "".into();
    assert_eq!(recreate_spec(raw.clone()).unwrap().mac_address, "02:00:00:00:00:01");
    raw["Config"]["MacAddress"] = serde_json::Value::Null;
    assert!(recreate_spec(raw.clone()).unwrap().mac_address.is_empty());
    // Docker's auto-generated IP-derived runtime MAC on bridge must not be pinned as a static MAC.
    raw["NetworkSettings"]["Networks"]["bridge"]["IPAddress"] = "172.17.0.2".into();
    raw["NetworkSettings"]["Networks"]["bridge"]["MacAddress"] = "02:42:ac:11:00:02".into();
    assert!(recreate_spec(raw).unwrap().mac_address.is_empty());
}
