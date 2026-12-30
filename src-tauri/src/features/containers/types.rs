use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_id: Option<String>,
    pub status: String,
    pub state: String,
    pub stack: String,
    pub ip: Option<String>,
    pub ports: String,
    pub created_at: String,
    pub created_ago: String,
    pub volumes: Vec<String>,
    #[serde(default)]
    pub networks: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ContainerUpdateStep {
    Pull,
    Stop,
    Create,
    Start,
    Rollback,
}

pub use crate::docker::stats::{ContainerInlineStats, ContainerStatsPoint};

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ContainerRestartCount {
    pub container_id: String,
    pub restart_count: u32,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct RunContainer {
    pub image: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub health_cmd: String,
    #[serde(default)]
    pub health_interval: String,
    #[serde(default)]
    pub health_timeout: String,
    #[serde(default)]
    pub health_retries: Option<u32>,
    #[serde(default)]
    pub health_start_period: String,
    #[serde(default)]
    pub health_start_interval: String,
    #[serde(default)]
    pub no_healthcheck: bool,
    #[serde(default)]
    pub log_driver: String,
    #[serde(default)]
    pub log_options: std::collections::BTreeMap<String, String>,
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
    pub domainname: String,
    #[serde(default)]
    pub mac_address: String,
    #[serde(default)]
    pub stop_signal: String,
    #[serde(default)]
    pub stop_timeout: Option<i32>,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub init: bool,
    #[serde(default)]
    pub pids_limit: Option<i32>,
    #[serde(default)]
    pub oom_kill_disable: bool,
    #[serde(default)]
    pub memory_reservation_mb: u32,
    #[serde(default)]
    pub memory_swap_mb: Option<i32>,
    #[serde(default)]
    pub memory_swappiness: Option<u32>,
    #[serde(default)]
    pub cpu_period_us: Option<u32>,
    #[serde(default)]
    pub cpu_quota_us: Option<i32>,
    #[serde(default)]
    pub cpu_realtime_period_us: Option<u32>,
    #[serde(default)]
    pub cpu_realtime_runtime_us: Option<i32>,
    #[serde(default)]
    pub cpuset_cpus: String,
    #[serde(default)]
    pub cpuset_mems: String,
    #[serde(default)]
    pub blkio_weight: Option<u16>,
    #[serde(default)]
    pub device_cgroup_rules: Vec<String>,
    #[serde(default)]
    pub oom_score_adj: Option<i32>,
    #[serde(default)]
    pub shm_size_mb: u32,
    #[serde(default)]
    pub cap_add: Vec<String>,
    #[serde(default)]
    pub cap_drop: Vec<String>,
    #[serde(default)]
    pub security_opt: Vec<String>,
    #[serde(default)]
    pub dns: Vec<String>,
    #[serde(default)]
    pub dns_search: Vec<String>,
    #[serde(default)]
    pub dns_options: Vec<String>,
    #[serde(default)]
    pub extra_hosts: Vec<String>,
    #[serde(default)]
    pub sysctls: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub cgroup_parent: String,
    #[serde(default)]
    pub runtime: String,
    #[serde(default)]
    pub pid_mode: String,
    #[serde(default)]
    pub ipc_mode: String,
    #[serde(default)]
    pub userns_mode: String,
    #[serde(default)]
    pub cgroupns_mode: String,
    #[serde(default)]
    pub group_add: Vec<String>,
    #[serde(default)]
    pub links: Vec<String>,
    #[serde(default)]
    pub devices: Vec<RunContainerDevice>,
    #[serde(default)]
    pub gpus: String,
    #[serde(default)]
    pub attach: Vec<String>,
    #[serde(default)]
    pub isolation: String,
    #[serde(default)]
    pub storage_opt: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub volume_driver: String,
    #[serde(default)]
    pub volumes_from: Vec<String>,
    #[serde(default)]
    pub ulimits: Vec<String>,
    #[serde(default)]
    pub uts_mode: String,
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
    #[serde(default)]
    pub options: String,
    pub host_path: String,
    pub container_path: String,
    #[serde(default)]
    pub read_only: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct RunContainerDevice {
    pub host_path: String,
    pub container_path: String,
    #[serde(default = "default_device_permissions")]
    pub permissions: String,
}

fn default_device_permissions() -> String {
    "rwm".to_string()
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

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ContainerProcesses {
    pub titles: Vec<String>,
    pub processes: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BatchContainerAction {
    Start,
    Stop,
    Pause,
    Unpause,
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
pub struct ContainerLogSnapshot {
    pub lines: Vec<ContainerLogLine>,
    pub truncated: bool,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerLogLine {
    pub stream: String,
    pub line: String,
}
