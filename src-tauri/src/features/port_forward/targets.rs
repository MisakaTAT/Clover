use super::types::{ForwardTarget, ForwardTargets};
use crate::{
    AppError, AppErrorKind, AppResult, AppState,
    features::containers::{self, ForwardContainer},
};
use std::{
    collections::BTreeMap,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
};

pub(super) async fn lookup(
    ctx: &AppState,
    env: &str,
    id: &str,
) -> AppResult<(super::runtime::SshEnvironment, ForwardTargets)> {
    let environment = super::runtime::ssh_environment(ctx, env).await?;
    if id.len() < 12 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::validation("port_forward.container_changed"));
    }
    let container = containers::forward_container(ctx, env, id).await.map_err(|err| {
        if err.kind == AppErrorKind::NotFound {
            AppError::not_found("port_forward.container_changed")
        } else {
            err
        }
    })?;
    if !container.id.starts_with(id) {
        return Err(AppError::not_found("port_forward.container_changed"));
    }
    Ok((environment, resolve(container)?))
}

fn resolve(container: ForwardContainer) -> AppResult<ForwardTargets> {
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
        assert_eq!(resolve(c).unwrap().targets[0].host, "::1");
        let mut c = sample();
        c.ports
            .extend([mapping("tcp", "::", Some(3000)), mapping("tcp", "0.0.0.0", Some(8080))]);
        let targets = resolve(c).unwrap().targets;
        assert_eq!(targets.len(), 1);
        assert_eq!((&*targets[0].host, targets[0].port), ("127.0.0.1", 8080));
    }
    #[test]
    fn exposed_uses_container_ip_and_only_host_network_can_fallback() {
        let t = resolve(sample()).unwrap().targets.remove(0);
        assert_eq!((t.host.as_str(), t.port, t.published), ("172.22.0.4", 80, false));
        assert!(
            resolve(ForwardContainer {
                addresses: vec![],
                ..sample()
            })
            .is_err()
        );
        assert_eq!(
            resolve(ForwardContainer {
                host_network: true,
                addresses: vec![],
                ..sample()
            })
            .unwrap()
            .targets[0]
                .host,
            "127.0.0.1"
        );
        assert!(
            resolve(ForwardContainer {
                running: false,
                ..sample()
            })
            .is_err()
        );
    }
}
