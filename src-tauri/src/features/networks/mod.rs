pub(crate) mod commands;
pub(crate) mod types;
use crate::AppState;
use crate::features::networks::types::{
    Network, NetworkConnectInput, NetworkConnectedContainer, NetworkCreate, NetworkDetail, NetworkDisconnectInput,
};
use bollard::models::{EndpointIpamConfig, EndpointSettings, NetworkConnectRequest, NetworkDisconnectRequest};
use bollard::models::{Ipam, IpamConfig, Network as BollardNetwork, NetworkCreateRequest, NetworkInspect};
use bollard::query_parameters::{InspectNetworkOptions, ListNetworksOptions, PruneNetworksOptions};
use log::{debug, info};
use std::sync::Arc;

use crate::docker::client::{map_bollard_error, pretty_json};
use crate::error::AppResult;
use crate::features::cleanup::CleanupResult;
use crate::utils::formatting::{format_bytes_u64, format_datetime_string, format_time_ago_from_datetime_string};
use crate::utils::sort::sort_by_created_desc_then_id;

pub async fn list_networks(ctx: &Arc<AppState>, env_id: String) -> AppResult<Vec<Network>> {
    debug!(target: "clover_lib::features::networks", "listing networks; env_id={}", env_id);
    let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
    let mut api: Vec<BollardNetwork> = docker
        .list_networks(None::<ListNetworksOptions>)
        .await
        .map_err(map_bollard_error)?;
    sort_by_created_desc_then_id(
        &mut api,
        |x| x.created.as_ref().map(|v| v.to_string()).unwrap_or_default(),
        |x| x.id.clone().unwrap_or_default(),
    );
    let networks: Vec<Network> = api
        .into_iter()
        .map(|n| {
            let mut subnets = Vec::new();
            let mut gateways = Vec::new();
            if let Some(cfgs) = n.ipam.and_then(|i| i.config) {
                for c in cfgs {
                    subnets.push(c.subnet.unwrap_or_default());
                    gateways.push(c.gateway.unwrap_or_default());
                }
            }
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
                created_at: n
                    .created
                    .as_ref()
                    .map(|v| format_datetime_string(&v.to_string()))
                    .unwrap_or_default(),
                created_ago: n
                    .created
                    .as_ref()
                    .map(|v| format_time_ago_from_datetime_string(&v.to_string()))
                    .unwrap_or_default(),
                subnets,
                gateways,
                labels,
                internal: n.internal.unwrap_or(false),
                attachable: n.attachable.unwrap_or(false),
            }
        })
        .collect();
    info!(target: "clover_lib::features::networks", "listed networks; env_id={} count={}", env_id, networks.len());
    Ok(networks)
}

pub async fn inspect_network(ctx: &Arc<AppState>, env_id: String, network_id: String) -> AppResult<String> {
    debug!(target: "clover_lib::features::networks", "inspecting network; env_id={} network_id={}", env_id, network_id);
    let response: NetworkInspect = ctx
        .environment_context(&env_id)
        .await?
        .docker
        .docker()
        .await?
        .inspect_network(&network_id, None::<InspectNetworkOptions>)
        .await
        .map_err(map_bollard_error)?;
    pretty_json(&response)
}

pub async fn remove_network(ctx: &Arc<AppState>, env_id: String, network_id: String) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::networks", "removing network; env_id={} network_id={}", env_id, network_id);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .remove_network(&network_id)
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "network", Some(&network_id), "remove", &result).await;
    result
}

pub async fn prune_unused_networks(ctx: &Arc<AppState>, env_id: String) -> AppResult<CleanupResult> {
    let result = async {
        info!(target: "clover_lib::features::networks", "pruning networks; env_id={}", env_id);
        let response = ctx
            .environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .prune_networks(None::<PruneNetworksOptions>)
            .await
            .map_err(map_bollard_error)?;

        Ok(CleanupResult {
            deleted_count: response.networks_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(0),
        })
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "network", None, "prune", &result).await;
    result
}

pub async fn create_network(ctx: &Arc<AppState>, env_id: String, params: NetworkCreate) -> AppResult<()> {
    let result = async {
        let name = params.name.trim().to_string();
        let driver = params.driver.unwrap_or_default().trim().to_string();
        let driver = if driver.is_empty() {
            "bridge".to_string()
        } else {
            driver
        };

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

        let body = NetworkCreateRequest {
            name,
            driver: Some(driver),
            internal: params.internal.then_some(true),
            attachable: params.attachable.then_some(true),
            ipam,
            ..Default::default()
        };
        info!(target: "clover_lib::features::networks", "creating network; env_id={} name={} driver={}", env_id, body.name, body.driver.as_deref().unwrap_or_default());
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .create_network(body)
            .await
            .map_err(map_bollard_error)?;
        Ok(())
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "network", Some(&params.name), "create", &result).await;
    result
}

pub async fn get_network_detail(ctx: &Arc<AppState>, env_id: String, network_id: String) -> AppResult<NetworkDetail> {
    let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
    let result = docker
        .inspect_network(&network_id, None::<InspectNetworkOptions>)
        .await
        .map_err(map_bollard_error);
    super::activity::audit(
        ctx,
        Some(&env_id),
        "network",
        Some(&network_id),
        "network.detail",
        &result,
    )
    .await;
    let n = result?;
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
    let configs = n.ipam.and_then(|ipam| ipam.config).unwrap_or_default();
    Ok(NetworkDetail {
        id: n.id.unwrap_or(network_id),
        name: n.name.unwrap_or_default(),
        driver: n.driver.unwrap_or_default(),
        scope: n.scope.unwrap_or_default(),
        internal: n.internal.unwrap_or_default(),
        attachable: n.attachable.unwrap_or_default(),
        subnet: configs
            .iter()
            .filter_map(|c| c.subnet.as_deref())
            .collect::<Vec<_>>()
            .join(", "),
        gateway: configs
            .iter()
            .filter_map(|c| c.gateway.as_deref())
            .collect::<Vec<_>>()
            .join(", "),
        created_at: n
            .created
            .map(|v| format_datetime_string(&v.to_string()))
            .unwrap_or_default(),
        containers,
        raw_inspect_json,
    })
}

pub async fn connect_container_to_network(
    ctx: &Arc<AppState>,
    env_id: String,
    network_id: String,
    input: NetworkConnectInput,
) -> AppResult<()> {
    let container_id = input.container_id.clone();
    let result = async {
        let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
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
                &network_id,
                NetworkConnectRequest {
                    container: input.container_id,
                    endpoint_config: Some(endpoint_config),
                },
            )
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::record(
        ctx,
        Some(&env_id),
        "network",
        Some(&network_id),
        "network.connect",
        result.is_ok(),
        Some(
            serde_json::json!({"container_id":container_id,"error":result.as_ref().err().map(|e|&e.code)}).to_string(),
        ),
    )
    .await;
    result
}

pub async fn disconnect_container_from_network(
    ctx: &Arc<AppState>,
    env_id: String,
    network_id: String,
    input: NetworkDisconnectInput,
) -> AppResult<()> {
    let container_id = input.container_id.clone();
    let result = async {
        let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
        docker
            .disconnect_network(
                &network_id,
                NetworkDisconnectRequest {
                    container: input.container_id,
                    force: Some(input.force),
                },
            )
            .await
            .map_err(map_bollard_error)
    }
    .await;

    super::activity::record(
        ctx,
        Some(&env_id),
        "network",
        Some(&network_id),
        "network.disconnect",
        result.is_ok(),
        Some(
            serde_json::json!({"container_id":container_id,"error":result.as_ref().err().map(|e|&e.code)}).to_string(),
        ),
    )
    .await;
    result
}
