pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use crate::features::networks::types::{
    Network, NetworkConnectInput, NetworkConnectedContainer, NetworkCreate, NetworkDetail, NetworkDisconnectInput,
};
use crate::features::support::docker_client;
use bollard::models::{EndpointIpamConfig, EndpointSettings, NetworkConnectRequest, NetworkDisconnectRequest};
use bollard::models::{Ipam, IpamConfig, Network as BollardNetwork, NetworkCreateRequest};
use bollard::query_parameters::{InspectNetworkOptions, ListNetworksOptions, PruneNetworksOptions};
use log::{debug, info};

use crate::docker::client::pretty_json;
use crate::error::AppResult;
use crate::features::cleanup::CleanupResult;
use crate::utils::formatting::{format_bytes_u64, format_datetime_string, format_time_ago_from_datetime_string};

fn address_pools(ipam: Option<Ipam>) -> (Vec<String>, Vec<String>) {
    ipam.and_then(|i| i.config)
        .unwrap_or_default()
        .into_iter()
        .map(|c| (c.subnet.unwrap_or_default(), c.gateway.unwrap_or_default()))
        .unzip()
}

fn api_network_to_dto(n: BollardNetwork) -> Network {
    let (subnets, gateways) = address_pools(n.ipam);
    let mut labels: Vec<String> = n
        .labels
        .unwrap_or_default()
        .into_iter()
        .map(|(k, v): (String, String)| if v.is_empty() { k } else { format!("{k}={v}") })
        .collect();
    labels.sort();
    Network {
        id: n.id.unwrap_or_default(),
        name: n.name.unwrap_or_default(),
        driver: n.driver.unwrap_or_default(),
        scope: n.scope.unwrap_or_default(),
        created_at: n.created.as_deref().map(format_datetime_string).unwrap_or_default(),
        created_ago: n
            .created
            .as_deref()
            .map(format_time_ago_from_datetime_string)
            .unwrap_or_default(),
        subnets,
        gateways,
        labels,
        internal: n.internal.unwrap_or(false),
        attachable: n.attachable.unwrap_or(false),
    }
}

pub async fn list_networks(ctx: &AppState, env_id: &str) -> AppResult<Vec<Network>> {
    debug!(target: "clover_lib::features::networks", "listing networks; env_id={}", env_id);
    let docker = docker_client(ctx, env_id).await?;
    let mut api: Vec<BollardNetwork> = docker.list_networks(None::<ListNetworksOptions>).await?;
    api.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| a.id.cmp(&b.id)));
    let networks = api.into_iter().map(api_network_to_dto).collect::<Vec<_>>();
    info!(target: "clover_lib::features::networks", "listed networks; env_id={} count={}", env_id, networks.len());
    Ok(networks)
}

pub async fn remove_network(ctx: &AppState, env_id: &str, network_id: &str) -> AppResult<()> {
    super::activity::audited(ctx, Some(env_id), "network", Some(network_id), "remove", async {
        info!(target: "clover_lib::features::networks", "removing network; env_id={} network_id={}", env_id, network_id);
        docker_client(ctx, env_id).await?
            .remove_network(network_id)
            .await?;
        Ok(())
    }).await
}

pub async fn prune_unused_networks(ctx: &AppState, env_id: &str) -> AppResult<CleanupResult> {
    super::activity::audited(ctx, Some(env_id), "network", None, "prune", async {
        info!(target: "clover_lib::features::networks", "pruning networks; env_id={}", env_id);
        let response = docker_client(ctx, env_id)
            .await?
            .prune_networks(None::<PruneNetworksOptions>)
            .await?;

        Ok(CleanupResult {
            deleted_count: response.networks_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(0),
        })
    })
    .await
}

fn create_request(params: NetworkCreate) -> NetworkCreateRequest {
    let name = params.name.trim().to_string();
    let driver = params
        .driver
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("bridge");
    let options: std::collections::HashMap<_, _> = params
        .options
        .into_iter()
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .filter(|(k, v)| !k.is_empty() && !v.is_empty())
        .collect();

    let sub = params.subnet.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let gw = params.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let ipam = sub.map(|s| Ipam {
        driver: Some("default".to_string()),
        config: Some(vec![IpamConfig {
            subnet: Some(s.to_string()),
            gateway: gw.map(|g| g.to_string()),
            ..Default::default()
        }]),
        ..Default::default()
    });

    NetworkCreateRequest {
        name,
        driver: Some(driver.into()),
        internal: params.internal.then_some(true),
        attachable: params.attachable.then_some(true),
        enable_ipv6: (params.enable_ipv6 || sub.is_some_and(|s| s.contains(':'))).then_some(true),
        options: (!options.is_empty()).then_some(options),
        ipam,
        ..Default::default()
    }
}

pub async fn create_network(ctx: &AppState, env_id: &str, params: NetworkCreate) -> AppResult<()> {
    let body = create_request(params);
    let name = body.name.clone();
    super::activity::audited(ctx, Some(env_id), "network", Some(&name), "create", async {
        info!(target: "clover_lib::features::networks", "creating network; env_id={} name={} driver={}", env_id, body.name, body.driver.as_deref().unwrap_or_default());
        docker_client(ctx, env_id).await?
            .create_network(body)
            .await?;
        Ok(())
    }).await
}

pub async fn get_network_detail(ctx: &AppState, env_id: &str, network_id: &str) -> AppResult<NetworkDetail> {
    let docker = docker_client(ctx, env_id).await?;
    let n = super::activity::audited(
        ctx,
        Some(env_id),
        "network",
        Some(network_id),
        "network.detail",
        async {
            Ok(docker
                .inspect_network(network_id, None::<InspectNetworkOptions>)
                .await?)
        },
    )
    .await?;
    let raw_inspect_json = pretty_json(&n)?;
    let mut containers: Vec<_> = n
        .containers
        .unwrap_or_default()
        .into_iter()
        .map(|(id, endpoint)| NetworkConnectedContainer {
            id,
            name: endpoint.name.unwrap_or_default(),
            ipv4_address: endpoint.ipv4_address.unwrap_or_default(),
            ipv6_address: endpoint.ipv6_address.unwrap_or_default(),
            mac_address: endpoint.mac_address.unwrap_or_default(),
        })
        .collect();
    containers.sort_by(|a, b| a.name.cmp(&b.name));
    let (subnets, gateways) = address_pools(n.ipam);
    Ok(NetworkDetail {
        id: n.id.unwrap_or_else(|| network_id.to_owned()),
        name: n.name.unwrap_or_default(),
        driver: n.driver.unwrap_or_default(),
        scope: n.scope.unwrap_or_default(),
        internal: n.internal.unwrap_or_default(),
        attachable: n.attachable.unwrap_or_default(),
        subnets,
        gateways,
        created_at: n.created.as_deref().map(format_datetime_string).unwrap_or_default(),
        containers,
        raw_inspect_json,
    })
}

pub async fn connect_container_to_network(
    ctx: &AppState,
    env_id: &str,
    network_id: &str,
    input: NetworkConnectInput,
) -> AppResult<()> {
    let action = super::activity::AuditAction::NetworkChange {
        name: "network.connect",
        container_id: &input.container_id,
    };
    super::activity::audited(ctx, Some(env_id), "network", Some(network_id), action, async {
        let docker = docker_client(ctx, env_id).await?;
        let clean = |s: String| s.trim().to_owned();
        let ipv4_address = input.ipv4_address.map(clean).filter(|s| !s.is_empty());
        let ipv6_address = input.ipv6_address.map(clean).filter(|s| !s.is_empty());
        let aliases: Vec<_> = input.aliases.into_iter().map(clean).filter(|s| !s.is_empty()).collect();
        let endpoint_config = EndpointSettings {
            ipam_config: (ipv4_address.is_some() || ipv6_address.is_some()).then_some(EndpointIpamConfig {
                ipv4_address,
                ipv6_address,
                ..Default::default()
            }),
            aliases: (!aliases.is_empty()).then_some(aliases),
            ..Default::default()
        };
        docker
            .connect_network(
                network_id,
                NetworkConnectRequest {
                    container: input.container_id.clone(),
                    endpoint_config: Some(endpoint_config),
                },
            )
            .await?;
        ctx.runtime.invalidate_container_summaries(env_id);
        Ok(())
    })
    .await
}

pub async fn disconnect_container_from_network(
    ctx: &AppState,
    env_id: &str,
    network_id: &str,
    input: NetworkDisconnectInput,
) -> AppResult<()> {
    let action = super::activity::AuditAction::NetworkChange {
        name: "network.disconnect",
        container_id: &input.container_id,
    };
    super::activity::audited(ctx, Some(env_id), "network", Some(network_id), action, async {
        let docker = docker_client(ctx, env_id).await?;
        docker
            .disconnect_network(
                network_id,
                NetworkDisconnectRequest {
                    container: input.container_id.clone(),
                    force: Some(input.force),
                },
            )
            .await?;
        ctx.runtime.invalidate_container_summaries(env_id);
        Ok(())
    })
    .await
}

#[test]
fn network_request_infers_ipv6_and_forwards_driver_options() {
    let mut params = serde_json::json!({"name":"demo", "internal":false, "attachable":false});
    let request = |params| create_request(serde_json::from_value(params).unwrap());
    let default = request(params.clone());
    assert_eq!(default.driver.as_deref(), Some("bridge"));
    assert_eq!(default.enable_ipv6, None);
    assert_eq!(default.options, None);
    params["enable_ipv6"] = true.into();
    assert_eq!(request(params.clone()).enable_ipv6, Some(true));
    params["enable_ipv6"] = false.into();
    params["subnet"] = "fd00::/64".into();
    params["driver"] = "macvlan".into();
    params["options"] = serde_json::json!({" parent ":" eth0 ", " ":"unused", "unused":" "});
    let body = request(params);
    assert_eq!(body.driver.as_deref(), Some("macvlan"));
    assert_eq!(body.enable_ipv6, Some(true));
    assert_eq!(
        body.options.unwrap(),
        std::collections::HashMap::from([("parent".into(), "eth0".into())])
    );
}
