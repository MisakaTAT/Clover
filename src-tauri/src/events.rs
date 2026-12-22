use serde::{Deserialize, Serialize};
use specta::Type;

use crate::AppError;
use crate::features::port_forward::types::ForwardSpeed;
pub use crate::ssh::known_hosts::HostKeyPromptRequired;

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct ForwardRulesChanged {}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct ForwardStatusChanged {}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct ForwardTraffic {
    pub samples: Vec<ForwardSpeed>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum EventStreamStatus {
    Connecting,
    Connected,
    Disconnected,
    Stopped,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DockerEvent {
    pub event_id: String,
    pub event_type: String,
    pub event_type_label: String,
    pub event_type_icon: String,
    pub action: String,
    pub action_tone: String,
    pub actor_id: String,
    pub actor_name: String,
    pub actor_image: String,
    pub scope: String,
    pub time: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct DockerStreamPayload {
    pub stream_id: String,
    pub event: DockerEvent,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct DockerStreamStatus {
    pub stream_id: String,
    pub status: EventStreamStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct DockerStreamRefresh {
    pub stream_id: String,
    pub resources: Vec<DockerResource>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum DockerResource {
    Container,
    Image,
    Network,
    Volume,
}

#[derive(Debug, Clone, Serialize, Type)]
pub struct EventSubscription {
    pub stream_id: String,
    pub subscription_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct DockerStreamError {
    pub stream_id: String,
    pub error: AppError,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ImagePullLayerProgress {
    pub id: String,
    pub status: String,
    pub current: Option<String>,
    pub total: Option<String>,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ImagePullProgress {
    pub image: String,
    pub status: String,
    pub detail: Option<String>,
    pub layers: Vec<ImagePullLayerProgress>,
    pub completed_layers: u32,
    pub total_layers: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ImagePullDone {
    pub success: bool,
    pub error: Option<AppError>,
    pub final_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct ImageExportProgress {
    pub export_id: String,
    pub image_id: String,
    pub transferred: String,
    pub total: Option<String>,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct ImageImportProgress {
    pub import_id: String,
    pub file_name: String,
    pub transferred: String,
    pub total: Option<String>,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct InstallStepEvent {
    pub step: String,
    pub status: String,
    /// 词条 key（install.<name>），文案与插值由前端决定
    pub message_code: String,
    pub params: std::collections::BTreeMap<String, String>,
    pub output_chunk: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct AppstoreSyncProgress {
    pub phase: String,
    pub received_objects: u32,
    pub total_objects: u32,
    pub indexed_objects: u32,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct StackOpOutput {
    pub op_id: String,
    pub stack_id: String,
    pub chunk: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct StackOpDone {
    pub op_id: String,
    pub stack_id: String,
    pub success: bool,
    pub error: Option<AppError>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LogFrame {
    Data { stream: String, chunk: String },
    Done,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum PullFrame {
    Progress(ImagePullProgress),
    Done(ImagePullDone),
}
