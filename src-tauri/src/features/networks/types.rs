use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct Network {
    pub id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub created_at: String,
    pub created_ago: String,
    pub subnets: Vec<String>,
    pub gateways: Vec<String>,
    pub labels: Vec<String>,
    pub internal: bool,
    pub attachable: bool,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct NetworkCreate {
    pub name: String,
    pub driver: Option<String>,
    pub subnet: Option<String>,
    pub gateway: Option<String>,
    pub internal: bool,
    pub attachable: bool,
    #[serde(default)]
    pub enable_ipv6: bool,
    #[serde(default)]
    pub options: std::collections::HashMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct NetworkConnectedContainer {
    pub id: String,
    pub name: String,
    pub ipv4_address: String,
    pub ipv6_address: String,
    pub mac_address: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct NetworkDetail {
    pub id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub internal: bool,
    pub attachable: bool,
    pub subnets: Vec<String>,
    pub gateways: Vec<String>,
    pub created_at: String,
    pub containers: Vec<NetworkConnectedContainer>,
    pub raw_inspect_json: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct NetworkConnectInput {
    pub container_id: String,
    pub ipv4_address: Option<String>,
    pub ipv6_address: Option<String>,
    #[serde(default)]
    pub aliases: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct NetworkDisconnectInput {
    pub container_id: String,
    #[serde(default)]
    pub force: bool,
}
