use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct Volume {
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
