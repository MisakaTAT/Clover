use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct Volume {
    pub target: Option<VolumeTarget>,
    pub name: String,
    pub driver: String,
    pub mountpoint: String,
    pub scope: String,
    pub created_at: String,
    pub created_ago: String,
    pub stack: String,
    pub mounts: Vec<VolumeMount>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct VolumeMount {
    pub container_id: String,
    pub container_name: String,
    pub destination: String,
    pub read_only: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct VolumeTarget {
    pub name: String,
    pub connection_revision: u32,
    pub fingerprint: String,
}

#[derive(Debug, Default, Serialize, Type)]
pub struct VolumeCleanupResult {
    pub deleted_count: u32,
    pub skipped: Vec<String>,
    pub failures: Vec<VolumeRemovalFailure>,
}

#[derive(Debug, Serialize, Type)]
pub struct VolumeRemovalFailure {
    pub name: String,
    pub error: crate::AppError,
}
