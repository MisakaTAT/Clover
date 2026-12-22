use crate::features::system::info_types::DockerEngineInfo as DockerInfo;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostMetrics {
    pub cpu_percent: f64,
    #[specta(type = specta_typescript::Number)]
    pub mem_used_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub mem_total_bytes: u64,
    pub mem_percent: f64,
    #[specta(type = specta_typescript::Number)]
    pub disk_used_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub disk_total_bytes: u64,
    pub disk_percent: f64,
    pub load_avg: Option<[f64; 3]>,
    #[specta(type = Option<specta_typescript::Number>)]
    pub uptime_secs: Option<u64>,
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
    pub image: String,
    pub stack: String,
    pub state: String,
    pub status: String,
    pub health_status: Option<String>,
    pub restart_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostMetricSample {
    #[specta(type = specta_typescript::Number)]
    pub sampled_at: i64,
    pub cpu_percent: f64,
    #[specta(type = specta_typescript::Number)]
    pub mem_used_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub mem_total_bytes: u64,
    pub mem_percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DashboardSummary {
    pub info: DockerInfo,
    pub host_metrics: Option<HostMetrics>,
    pub disk_usage: DockerDiskUsage,
    pub problem_containers: Vec<ProblemContainer>,
    pub stack_count: u32,
    pub metrics_history: Vec<HostMetricSample>,
}
