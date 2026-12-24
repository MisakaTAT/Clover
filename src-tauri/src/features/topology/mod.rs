pub(crate) mod types;
use crate::{
    AppResult, AppState,
    db::stacks,
    docker::{client::map_bollard_error, mapping::api_container_to_dto},
    features::networks::types::Network,
    features::stacks::types::StackStatus,
    features::topology::types::*,
};
use bollard::models::{ContainerSummary, Volume};
use bollard::query_parameters::{ListNetworksOptions, ListVolumesOptions};
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

pub async fn get_topology_graph(ctx: &Arc<AppState>, env_id: String) -> AppResult<TopologyGraph> {
    let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
    let (stacks, containers, networks, volumes) = tokio::join!(
        stacks::identities(&ctx.db, &env_id),
        super::containers::container_summaries(ctx, &env_id),
        docker.list_networks(None::<ListNetworksOptions>),
        docker.list_volumes(None::<ListVolumesOptions>),
    );
    let mut network_rows = networks.map_err(map_bollard_error)?;
    network_rows.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    Ok(build(
        stacks?,
        containers?.as_slice(),
        network_rows
            .into_iter()
            .map(super::networks::api_network_to_dto)
            .collect(),
        volumes.map_err(map_bollard_error)?.volumes.unwrap_or_default(),
    ))
}

impl TopologyGraph {
    fn node(
        &mut self,
        kind: TopologyNodeKind,
        resource_id: String,
        label: String,
        status: String,
        subtitle: String,
    ) -> String {
        let prefix = match kind {
            TopologyNodeKind::Stack => "stack",
            TopologyNodeKind::Container => "container",
            TopologyNodeKind::Network => "network",
            TopologyNodeKind::Volume => "volume",
        };
        let id = format!("{prefix}:{resource_id}");
        self.nodes.push(TopologyNode {
            id: id.clone(),
            kind,
            label,
            status,
            subtitle,
            resource_id,
        });
        id
    }
    fn edge(&mut self, source: &str, target: &str, kind: &str, label: String) {
        self.edges.push(TopologyEdge {
            source: source.into(),
            target: target.into(),
            kind: kind.into(),
            label,
        })
    }
}

fn build(
    stacks: impl IntoIterator<Item = (String, String)>,
    containers: &[ContainerSummary],
    networks: Vec<Network>,
    volumes: Vec<Volume>,
) -> TopologyGraph {
    use TopologyNodeKind::*;
    let mut graph = TopologyGraph::default();
    let mut projects = HashMap::new();
    let mut network_names = HashMap::new();
    let mut network_ids = HashSet::new();
    let mut volume_ids = HashMap::new();
    for (id, name) in stacks {
        projects.insert(name, (id, 0, 0));
    }
    for n in networks {
        let id = graph.node(Network, n.id, n.name.clone(), n.scope, n.driver);
        network_names.insert(n.name, id.clone());
        network_ids.insert(id);
    }
    for v in volumes {
        volume_ids.insert(
            v.name.clone(),
            graph.node(Volume, v.name.clone(), v.name, String::new(), v.driver),
        );
    }
    for raw in containers {
        let Some(id) = raw.id.as_ref() else { continue };
        let endpoints = raw.network_settings.as_ref().and_then(|s| s.networks.as_ref());
        let c = api_container_to_dto(raw);
        let running = c.state == "running";
        let node = graph.node(Container, id.clone(), c.name, c.state, c.image);
        if let Some((stack, active, total)) = projects.get_mut(&c.stack) {
            *active += u32::from(running);
            *total += 1;
            graph.edge(&format!("stack:{stack}"), &node, "contains", String::new());
        }
        for (name, endpoint) in endpoints.into_iter().flatten() {
            let target = endpoint.network_id.as_ref().map(|s| format!("network:{s}"));
            if let Some(network) = target
                .as_ref()
                .filter(|id| network_ids.contains(*id))
                .or_else(|| network_names.get(name))
            {
                let ip = [endpoint.ip_address.as_deref(), endpoint.global_ipv6_address.as_deref()]
                    .into_iter()
                    .flatten()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · ");
                graph.edge(&node, network, "network", ip);
            }
        }
        for name in c.volumes {
            if let Some(volume) = volume_ids.get(&name) {
                graph.edge(&node, volume, "mount", String::new());
            }
        }
    }
    for (name, (id, running, total)) in projects {
        let status = StackStatus::from_counts(running, total);
        graph.node(Stack, id, name, status.as_str().into(), String::new());
    }
    graph.nodes.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
    graph
        .edges
        .sort_by(|a, b| (&a.source, &a.target).cmp(&(&b.source, &b.target)));
    graph
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn stack_status_uses_live_container_counts() {
        for (states, expected) in [
            (vec![], "empty"),
            (vec!["exited"], "stopped"),
            (vec!["running", "exited"], "partial"),
            (vec!["running", "running"], "running"),
        ] {
            let containers: Vec<_> = states
                .into_iter()
                .enumerate()
                .map(|(i, state)| {
                    serde_json::from_value(json!({
                        "Id": i.to_string(), "State": state, "Labels": {"com.docker.compose.project": "shop"}
                    }))
                    .unwrap()
                })
                .collect();
            let graph = build([("s".into(), "shop".into())], &containers, vec![], vec![]);
            assert_eq!(
                graph.nodes.iter().find(|node| node.id == "stack:s").unwrap().status,
                expected
            );
        }
    }

    #[test]
    fn compose_edges_and_orphans() {
        let container = serde_json::from_value(json!({
            "Id":"api","Names":["/api"],"Labels":{"com.docker.compose.project":"shop"},
            "NetworkSettings":{"Networks":{"default":{"NetworkID":"lan","IPAddress":"10.0.0.3"}}},
            "Mounts":[{"Type":"volume","Name":"data"},{"Type":"bind","Name":"other"}]
        }))
        .unwrap();
        let network = Network {
            id: "lan".into(),
            name: "bridge".into(),
            driver: "bridge".into(),
            scope: "local".into(),
            created_at: String::new(),
            created_ago: String::new(),
            subnets: vec![],
            gateways: vec![],
            labels: vec![],
            internal: false,
            attachable: false,
        };
        let g = build(
            [("s".into(), "shop".into())],
            &[container],
            vec![network],
            vec![
                Volume {
                    name: "data".into(),
                    ..Default::default()
                },
                Volume {
                    name: "other".into(),
                    ..Default::default()
                },
            ],
        );
        assert_eq!(g.nodes.len(), 5);
        assert_eq!(
            g.edges
                .iter()
                .map(|e| (e.source.as_str(), e.target.as_str(), e.label.as_str()))
                .collect::<Vec<_>>(),
            [
                ("container:api", "network:lan", "10.0.0.3"),
                ("container:api", "volume:data", ""),
                ("stack:s", "container:api", "")
            ]
        );
    }
}
