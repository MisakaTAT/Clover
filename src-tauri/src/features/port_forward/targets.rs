use super::types::{ForwardTarget, ForwardTargetKind, ForwardTargets, PortForwardRule};
use crate::{
    AppError, AppErrorKind, AppResult, AppState,
    features::containers::{self, ForwardContainer, types::Container},
};
use std::{
    collections::BTreeMap,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
};

fn replacement<'a>(rows: &'a [Container], name: &str) -> AppResult<&'a str> {
    let name = name.trim_start_matches('/');
    let mut matches = rows
        .iter()
        .filter(|c| c.state == "running" && c.name.trim_start_matches('/') == name);
    match (matches.next(), matches.next()) {
        (Some(container), None) if !name.is_empty() => Ok(&container.id),
        _ => Err(AppError::not_found("port_forward.container_changed")),
    }
}

pub(super) async fn lookup(
    ctx: &AppState,
    env: &str,
    id: &str,
    name: &str,
    requested: Option<u16>,
) -> AppResult<ForwardTargets> {
    if id.len() < 12 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::validation("port_forward.container_changed"));
    }
    match containers::forward_container(ctx, env, id).await {
        Ok(container) if container.id.starts_with(id) => return resolve(container, requested),
        Err(error) if error.kind != AppErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let name = name.trim_start_matches('/');
    if name.is_empty() {
        return Err(AppError::not_found("port_forward.container_changed"));
    }
    // The cached list may still refer to the removed container.
    ctx.runtime.invalidate_container_summaries(env);
    let rows = containers::list_containers(ctx, env).await?;
    let new_id = replacement(&rows, name)?;
    let container = containers::forward_container(ctx, env, new_id).await?;
    if !container.id.starts_with(new_id) || container.name.trim_start_matches('/') != name {
        return Err(AppError::not_found("port_forward.container_changed"));
    }
    resolve(container, requested)
}

fn custom_target(host: Option<&str>, port: u16) -> AppResult<ForwardTarget> {
    let host = host.unwrap_or_default();
    if host.is_empty() || host.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return Err(AppError::validation("port_forward.remote_host_invalid"));
    }
    if port == 0 {
        return Err(AppError::validation("port_forward.invalid_port"));
    }
    Ok(ForwardTarget {
        container_port: port,
        host: host.into(),
        port,
        published: false,
    })
}

pub(super) async fn rule_target(ctx: &AppState, rule: &mut PortForwardRule) -> AppResult<ForwardTarget> {
    if rule.target_kind == ForwardTargetKind::Custom {
        rule.container_id.clear();
        rule.container_name.clear();
        return custom_target(rule.remote_host.as_deref(), rule.container_port);
    }
    rule.remote_host = None;
    let result = lookup(
        ctx,
        &rule.environment_id,
        &rule.container_id,
        &rule.container_name,
        Some(rule.container_port),
    )
    .await?;
    let target = result
        .targets
        .into_iter()
        .find(|p| p.container_port == rule.container_port)
        .ok_or_else(|| AppError::unavailable("port_forward.no_address"))?;
    rule.container_id = result.container_id;
    rule.container_name = result.container_name;
    Ok(target)
}

fn resolve(container: ForwardContainer, requested: Option<u16>) -> AppResult<ForwardTargets> {
    if requested == Some(0) {
        return Err(AppError::validation("port_forward.invalid_port"));
    }
    if !container.running {
        return Err(AppError::unavailable("port_forward.container_stopped"));
    }
    let internal = if container.host_network {
        Some(IpAddr::V4(Ipv4Addr::LOCALHOST))
    } else {
        container
            .addresses
            .iter()
            .filter_map(|s| s.parse::<IpAddr>().ok())
            .filter(|ip| !ip.is_unspecified() && !ip.is_loopback() && !ip.is_multicast())
            .min_by_key(|ip| ip.is_ipv6())
    };
    let mut ports = BTreeMap::new();
    for p in container
        .ports
        .into_iter()
        .filter(|p| p.protocol == "tcp" && p.container_port != 0)
    {
        let entry = ports.entry(p.container_port).or_insert(None);
        if let Some(port) = p.host_port.filter(|p| *p != 0) {
            let host = match p.host_ip.as_str() {
                "" | "0.0.0.0" => IpAddr::V4(Ipv4Addr::LOCALHOST),
                s => match s.parse::<IpAddr>() {
                    Ok(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
                    Ok(ip) => ip,
                    Err(_) => continue,
                },
            };
            if entry.is_none_or(|(old, _): (IpAddr, u16)| old.is_ipv6() && host.is_ipv4()) {
                *entry = Some((host, port));
            }
        }
    }
    if let Some(port) = requested {
        ports.entry(port).or_insert(None);
    }
    let has_ports = !ports.is_empty();
    let targets: Vec<_> = ports
        .into_iter()
        .filter_map(|(container_port, binding)| {
            let (host, port) = binding.or_else(|| internal.map(|ip| (ip, container_port)))?;
            Some(ForwardTarget {
                container_port,
                host: host.to_string(),
                port,
                published: binding.is_some(),
            })
        })
        .collect();
    if has_ports && targets.is_empty() {
        return Err(AppError::unavailable("port_forward.no_address"));
    }
    Ok(ForwardTargets {
        container_id: container.id,
        container_name: container.name,
        targets,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::containers::types::ContainerPortMapping;
    fn sample() -> ForwardContainer {
        ForwardContainer {
            id: "abc".into(),
            name: "app".into(),
            running: true,
            host_network: false,
            addresses: vec!["172.22.0.4".into()],
            ports: vec![mapping("tcp", "", None), mapping("udp", "", Some(9000))],
        }
    }
    fn mapping(protocol: &str, ip: &str, port: Option<u16>) -> ContainerPortMapping {
        ContainerPortMapping {
            container_port: 80,
            protocol: protocol.into(),
            host_ip: ip.into(),
            host_port: port,
        }
    }
    #[test]
    fn published_overrides_exposed_and_prefers_v4() {
        let mut c = sample();
        c.ports.push(mapping("tcp", "::", Some(3000)));
        assert_eq!(resolve(c, None).unwrap().targets[0].host, "::1");
        let mut c = sample();
        c.ports
            .extend([mapping("tcp", "::", Some(3000)), mapping("tcp", "0.0.0.0", Some(8080))]);
        let targets = resolve(c, None).unwrap().targets;
        assert_eq!(targets.len(), 1);
        assert_eq!((&*targets[0].host, targets[0].port), ("127.0.0.1", 8080));
    }
    #[test]
    fn exposed_uses_container_ip_and_only_host_network_can_fallback() {
        let t = resolve(sample(), None).unwrap().targets.remove(0);
        assert_eq!((t.host.as_str(), t.port, t.published), ("172.22.0.4", 80, false));
        assert!(
            resolve(
                ForwardContainer {
                    addresses: vec![],
                    ..sample()
                },
                None
            )
            .is_err()
        );
        assert_eq!(
            resolve(
                ForwardContainer {
                    host_network: true,
                    addresses: vec![],
                    ..sample()
                },
                None
            )
            .unwrap()
            .targets[0]
                .host,
            "127.0.0.1"
        );
        assert!(
            resolve(
                ForwardContainer {
                    running: false,
                    ..sample()
                },
                None
            )
            .is_err()
        );
    }

    #[test]
    fn synthesizes_an_unexposed_port_only_with_a_usable_address() {
        let mut c = sample();
        c.ports.clear();
        c.addresses.insert(0, "127.0.0.1".into());
        let target = resolve(c, Some(65535)).unwrap().targets.remove(0);
        assert_eq!(
            target,
            ForwardTarget {
                host: "172.22.0.4".into(),
                container_port: 65535,
                port: 65535,
                published: false
            }
        );
        let c = ForwardContainer {
            host_network: true,
            ports: vec![],
            addresses: vec![],
            ..sample()
        };
        assert_eq!(resolve(c, Some(1)).unwrap().targets[0].host, "127.0.0.1");
        let c = ForwardContainer {
            ports: vec![],
            addresses: vec![],
            ..sample()
        };
        assert_eq!(resolve(c, Some(1)).unwrap_err().code, "port_forward.no_address");
        assert!(resolve(sample(), Some(0)).is_err());
    }

    #[test]
    fn validates_custom_tcp_endpoints() {
        for host in ["127.0.0.1", "::1", "db-internal"] {
            let target = custom_target(Some(host), 5432).unwrap();
            assert_eq!(
                (target.host.as_str(), target.port, target.published),
                (host, 5432, false)
            );
        }
        for host in [None, Some(""), Some(" "), Some("db lan"), Some("db\n"), Some("db\0")] {
            assert!(custom_target(host, 5432).is_err());
        }
        assert!(custom_target(Some("db-internal"), 0).is_err());
    }

    #[test]
    fn rebinds_only_to_a_unique_running_container_with_the_exact_name() {
        let row = |id: &str, name: &str, state: &str| Container {
            id: id.into(),
            name: name.into(),
            state: state.into(),
            image: String::new(),
            status: String::new(),
            stack: String::new(),
            ip: String::new(),
            ports: String::new(),
            created_at: String::new(),
            created_ago: String::new(),
            volumes: vec![],
        };
        let mut rows = vec![row("old", "app", "exited"), row("other", "app-2", "running")];
        assert!(replacement(&rows, "app").is_err());
        rows.push(row("new", "/app", "running"));
        assert_eq!(replacement(&rows, "app").unwrap(), "new");
        assert_eq!(replacement(&rows, "/app").unwrap(), "new");
        rows.push(row("second", "app", "running"));
        assert!(replacement(&rows, "app").is_err());
        assert!(replacement(&rows, "").is_err());
    }
}
