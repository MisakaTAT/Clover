use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub status: String,
    pub state: String,
    pub stack: String,
    pub ip: String,
    pub ports: String,
    pub created_at: String,
    pub created_ago: String,
    pub volumes: Vec<String>,
}

pub use crate::docker::stats::ContainerStats;
#[derive(Debug, Serialize, Deserialize, Type)]
pub struct RunContainer {
    pub image: String,
    pub name: Option<String>,
    #[serde(default)]
    pub env: Vec<String>,
    #[serde(default)]
    pub ports: Vec<RunContainerPortSpec>,
    #[serde(default)]
    pub volumes: Vec<RunContainerVolumeSpec>,
    pub restart_policy: String,
    #[serde(default)]
    pub restart_max_retry: Option<u32>,
    #[serde(default)]
    pub publish_all_ports: bool,
    #[serde(default)]
    pub network: String,
    #[serde(default)]
    pub extra_networks: Vec<ContainerNetworkAttachment>,
    #[serde(default)]
    pub network_aliases: Vec<String>,
    #[serde(default)]
    pub tmpfs: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub exposed_ports: Vec<String>,
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub working_dir: String,
    #[serde(default)]
    pub hostname: String,
    #[serde(default)]
    pub ipv4_address: String,
    #[serde(default)]
    pub ipv6_address: String,
    #[serde(default)]
    pub command: Vec<String>,
    #[serde(default)]
    pub entrypoint: Vec<String>,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub auto_remove: bool,
    #[serde(default)]
    pub privileged: bool,
    #[serde(default)]
    pub tty: bool,
    #[serde(default)]
    pub open_stdin: bool,
    #[serde(default)]
    pub cpu_shares: u32,
    #[serde(default)]
    pub cpu_quota_cores: f64,
    #[serde(default)]
    pub memory_mb: u32,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct RunContainerPortSpec {
    pub container_port: u16,
    pub host_port: Option<u16>,
    #[serde(default)]
    pub host_ip: String,
    #[serde(default = "default_port_protocol")]
    pub protocol: String,
}

fn default_port_protocol() -> String {
    "tcp".to_string()
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct RunContainerVolumeSpec {
    pub host_path: String,
    pub container_path: String,
    #[serde(default)]
    pub read_only: bool,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerPortMapping {
    pub container_port: u16,
    pub protocol: String,
    pub host_ip: String,
    pub host_port: Option<u16>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerMount {
    pub kind: String,
    pub name: String,
    pub source: String,
    pub destination: String,
    pub read_only: bool,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerNetworkAttachment {
    pub name: String,
    pub ipv4_address: String,
    pub ipv6_address: String,
    pub gateway: String,
    pub aliases: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerDetail {
    pub id: String,
    pub name: String,
    pub image: String,
    pub image_id: String,
    pub state: String,
    pub status: String,
    pub health_status: String,
    pub restart_count: u32,
    pub started_at: String,
    pub finished_at: String,
    pub created_at: String,
    pub platform: String,
    pub stack: String,
    pub command: Vec<String>,
    pub entrypoint: Vec<String>,
    pub working_dir: String,
    pub user: String,
    pub hostname: String,
    pub restart_policy: String,
    pub env: Vec<String>,
    pub ports: Vec<ContainerPortMapping>,
    pub mounts: Vec<ContainerMount>,
    pub networks: Vec<ContainerNetworkAttachment>,
    pub labels: std::collections::BTreeMap<String, String>,
    pub cpu_shares: u32,
    pub cpu_quota_cores: f64,
    pub memory_mb: u32,
    pub privileged: bool,
    pub tty: bool,
    pub open_stdin: bool,
    pub raw_inspect_json: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BatchContainerAction {
    Start,
    Stop,
    Restart,
    Remove { force: bool },
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct BatchActionItemResult {
    pub container_id: String,
    pub success: bool,
    pub error: Option<crate::AppError>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct BatchActionResult {
    pub items: Vec<BatchActionItemResult>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerLogsQuery {
    pub tail: u32,
    pub timestamps: bool,
    pub stdout: bool,
    pub stderr: bool,
    #[specta(type = Option<specta_typescript::Number>)]
    pub since: Option<i64>,
    #[specta(type = Option<specta_typescript::Number>)]
    pub until: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerLogLine {
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerStatsPoint {
    #[specta(type = specta_typescript::Number)]
    pub sampled_at: i64,
    pub cpu_percent: f64,
    #[specta(type = specta_typescript::Number)]
    pub mem_used_bytes: i64,
    #[specta(type = specta_typescript::Number)]
    pub mem_limit_bytes: i64,
    pub mem_percent: f64,
    #[specta(type = specta_typescript::Number)]
    pub net_rx_bytes: i64,
    #[specta(type = specta_typescript::Number)]
    pub net_tx_bytes: i64,
    #[specta(type = specta_typescript::Number)]
    pub blk_read_bytes: i64,
    #[specta(type = specta_typescript::Number)]
    pub blk_write_bytes: i64,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerInlineStats {
    pub container_id: String,
    pub cpu_percent: f64,
    pub mem_percent: f64,
    pub mem_usage: String,
    pub mem_limit: String,
}
