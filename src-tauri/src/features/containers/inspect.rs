use super::*;
use bollard::models::{ContainerInspectResponse, PortMap};
use std::collections::BTreeMap;

pub(super) async fn inspect(ctx: &AppState, env_id: &str, id: &str) -> AppResult<ContainerInspectResponse> {
    ctx.environment_context(env_id)
        .await?
        .docker
        .docker()
        .await?
        .inspect_container(id, None)
        .await
        .map_err(map_bollard_error)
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

fn mounts(raw: &ContainerInspectResponse) -> Vec<ContainerMount> {
    raw.mounts
        .iter()
        .flatten()
        .map(|m| ContainerMount {
            kind: m.typ.clone().unwrap_or_default(),
            name: m.name.clone().unwrap_or_default(),
            source: m.source.clone().unwrap_or_default(),
            destination: m.destination.clone().unwrap_or_default(),
            read_only: !m
                .rw
                .unwrap_or_else(|| !m.mode.as_deref().unwrap_or_default().split(',').any(|v| v == "ro")),
        })
        .collect()
}

fn spec(raw: &ContainerInspectResponse) -> RunContainer {
    let config = raw.config.clone().unwrap_or_default();
    let host = raw.host_config.clone().unwrap_or_default();
    let policy = host.restart_policy.unwrap_or_default();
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
    let primary = networks
        .iter()
        .position(|n| n.name == network || network == "default" && n.name == "bridge")
        .map(|i| networks.remove(i));
    let quota = match (host.nano_cpus.unwrap_or_default(), host.cpu_quota.unwrap_or_default()) {
        (n, _) if n > 0 => n as f64 / 1e9,
        (_, q) if q > 0 => q as f64 / host.cpu_period.filter(|v| *v > 0).unwrap_or(100_000) as f64,
        _ => 0.,
    };
    let hostname = config
        .hostname
        .filter(|h| h.len() != 12 || !raw.id.as_deref().unwrap_or_default().starts_with(h))
        .unwrap_or_default();
    RunContainer {
        image: crate::docker::mapping::source_image(
            config.image.or_else(|| raw.image.clone()).unwrap_or_default(),
            config.labels.as_ref(),
        ),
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
            .into_iter()
            .filter(|m| matches!(m.kind.as_str(), "bind" | "volume" | ""))
            .map(|m| RunContainerVolumeSpec {
                host_path: if !m.name.is_empty() { m.name } else { m.source },
                container_path: m.destination,
                read_only: m.read_only,
            })
            .collect(),
        restart_policy: policy
            .name
            .map(|n| n.to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "no".into()),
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

pub async fn get_container_recreate_spec(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
) -> AppResult<RunContainer> {
    Ok(spec(&inspect(ctx, &env_id, &container_id).await?))
}

pub async fn get_container_detail(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
) -> AppResult<ContainerDetail> {
    let raw = inspect(ctx, &env_id, &container_id).await?;
    let spec = spec(&raw);
    let state = raw.state.clone().unwrap_or_default();
    let status = state.status.map(|s| s.to_string()).unwrap_or_default();
    let config = raw.config.clone().unwrap_or_default();
    let labels: BTreeMap<_, _> = config.labels.unwrap_or_default().into_iter().collect();
    let stack = labels
        .get("com.docker.compose.project")
        .or_else(|| labels.get("com.docker.stack.namespace"))
        .cloned()
        .unwrap_or_default();
    Ok(ContainerDetail {
        raw_inspect_json: pretty_json(&raw)?,
        ports: ports(&raw, true),
        networks: networks(&raw, true),
        mounts: mounts(&raw),
        id: raw.id.unwrap_or(container_id),
        name: spec.name.unwrap_or_default(),
        image: spec.image,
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
        env: spec.env,
        command: spec.command,
        entrypoint: spec.entrypoint,
        user: spec.user,
        working_dir: spec.working_dir,
        hostname: config.hostname.unwrap_or_default(),
        restart_policy: spec.restart_policy,
        cpu_shares: spec.cpu_shares,
        cpu_quota_cores: spec.cpu_quota_cores,
        memory_mb: spec.memory_mb,
        privileged: spec.privileged,
        tty: spec.tty,
        open_stdin: spec.open_stdin,
    })
}
