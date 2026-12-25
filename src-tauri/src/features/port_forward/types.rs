use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::error::AppError;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct PortForwardError {
    pub error: AppError,
    #[specta(type = specta_typescript::Number)]
    pub at_ms: i64,
}

impl PortForwardError {
    pub fn now(error: AppError) -> Self {
        Self {
            error,
            at_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|since| since.as_millis() as i64)
                .unwrap_or(0),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct LocalAddress {
    pub ip: String,
    pub name: String,
}

#[derive(Debug, Default, Serialize, Deserialize, Clone, Copy, Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ForwardTargetKind {
    #[default]
    Container,
    Custom,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct ForwardInput {
    pub environment_id: String,
    #[serde(default)]
    pub target_kind: ForwardTargetKind,
    #[serde(default)]
    pub remote_host: Option<String>,
    #[serde(default)]
    pub container_id: String,
    /// TCP destination port for both container and custom targets.
    pub container_port: u16,
    pub local_port: u16,
    pub bind_address: String,
    pub auto_start: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct PortForwardRule {
    #[serde(skip)]
    pub id: String,
    #[serde(skip)]
    pub environment_id: String,
    #[serde(skip)]
    pub auto_start: bool,
    pub target_kind: ForwardTargetKind,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub remote_host: Option<String>,
    pub container_id: String,
    pub container_name: String,
    pub container_port: u16,
    pub local_port: u16,
    pub bind_address: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type, PartialEq, Eq)]
pub struct ForwardTarget {
    pub container_port: u16,
    pub host: String,
    pub port: u16,
    pub published: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct ForwardTargets {
    pub container_id: String,
    pub container_name: String,
    pub targets: Vec<ForwardTarget>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ForwardStatus {
    Stopped,
    Starting,
    Listening,
    Reconnecting,
    Failed,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct PortForward {
    pub id: String,
    pub environment_id: String,
    pub target_kind: ForwardTargetKind,
    pub remote_host: Option<String>,
    pub container_id: String,
    pub container_name: String,
    pub auto_start: bool,
    pub container_port: u16,
    pub local_port: u16,
    pub bind_address: String,
    pub bound_port: Option<u16>,
    pub target: Option<ForwardTarget>,
    pub status: ForwardStatus,
    pub last_error: Option<PortForwardError>,
    pub active_connections: u32,
    #[specta(type = specta_typescript::Number)]
    pub tx_total_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub rx_total_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct ForwardSpeed {
    pub id: String,
    pub tx: f64,
    pub rx: f64,
    pub active_connections: u32,
    #[specta(type = specta_typescript::Number)]
    pub tx_total_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub rx_total_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ForwardAction {
    Start,
    Stop,
    Restart,
    Delete,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct ForwardOutcome {
    pub id: String,
    pub skipped: bool,
    pub error: Option<AppError>,
}

#[cfg(test)]
mod tests {
    use specta::Types;
    use specta_typescript::Typescript;

    use super::PortForwardError;

    #[test]
    fn exports_error_timestamp_as_a_typescript_number() {
        let types = Types::default().register::<PortForwardError>();
        let bindings = Typescript::default()
            .export(&types, specta_serde::Format)
            .expect("PortForwardError should export to TypeScript");

        assert!(bindings.contains("at_ms: number"));
    }
}
