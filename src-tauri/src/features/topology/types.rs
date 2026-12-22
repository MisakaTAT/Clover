use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum TopologyNodeKind {
    Stack,
    Container,
    Network,
    Volume,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct TopologyNode {
    pub id: String,
    pub kind: TopologyNodeKind,
    pub label: String,
    pub status: String,
    pub subtitle: String,
    pub resource_id: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct TopologyEdge {
    pub source: String,
    pub target: String,
    pub kind: String,
    pub label: String,
}

#[derive(Debug, Default, Serialize, Deserialize, Type)]
pub struct TopologyGraph {
    pub nodes: Vec<TopologyNode>,
    pub edges: Vec<TopologyEdge>,
}
