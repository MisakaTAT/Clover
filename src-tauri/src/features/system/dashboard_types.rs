use crate::features::system::info_types::DockerEngineInfo as DockerInfo;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostMetrics {
    pub awaiting_delta: bool,
    #[specta(type = specta_typescript::Number)]
    pub mem_used_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub mem_total_bytes: u64,
    pub load_avg: Option<[f64; 3]>,
    #[specta(type = Option<specta_typescript::Number>)]
    pub uptime_secs: Option<u64>,
    pub cpu_percent: Option<f64>,
    pub mem_percent: f64,
    pub interfaces: Vec<HostNetworkInterface>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostNetworkInterface {
    pub name: String,
    pub address: Option<String>,
    pub is_default: bool,
    pub history: std::collections::VecDeque<NetworkSample>,
    #[serde(skip)]
    #[specta(skip)]
    pub(crate) counters: crate::utils::metrics::NetworkCounters,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct NetworkSample {
    #[specta(type = specta_typescript::Number)]
    pub sampled_at: i64,
    pub rx_per_sec: Option<f64>,
    pub tx_per_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostDiskUsage {
    #[specta(type = specta_typescript::Number)]
    pub used_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub total_bytes: u64,
    pub percent: f64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, Type)]
pub struct DiskUsageCategory {
    pub count: u32,
    #[specta(type = specta_typescript::Number)]
    pub size_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub reclaimable_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DockerDiskUsage {
    pub images: DiskUsageCategory,
    pub containers: DiskUsageCategory,
    pub volumes: DiskUsageCategory,
    pub build_cache: DiskUsageCategory,
    #[specta(type = specta_typescript::Number)]
    pub total_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub total_reclaimable_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ProblemContainer {
    pub id: String,
    pub name: String,
    pub state: String,
    pub status: String,
    pub health_status: Option<String>,
    pub restart_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DashboardSummary {
    pub info: DockerInfo,
    pub problem_containers: Vec<ProblemContainer>,
    pub stack_count: u32,
}
