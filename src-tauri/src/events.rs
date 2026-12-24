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
    pub action: String,
    pub action_tone: String,
    pub actor_id: String,
    pub actor_name: String,
    pub actor_image: String,
    pub scope: String,
    pub time: String,
    pub detail: String,
    pub attributes: Vec<DockerEventAttribute>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DockerEventAttribute {
    pub key: String,
    pub value: String,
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
pub struct ImageTransferProgress {
    pub transferred: String,
    pub total: Option<String>,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum DeploymentFrame {
    Step(DeploymentStep),
    Registered(String),
    Saved,
    Output(String),
    Done(Option<AppError>),
}
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DeploymentStep {
    pub step: String,
    pub status: String,
    /// 词条 key（install.<name>），文案与插值由前端决定
    pub message_code: String,
    pub params: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct AppstoreSyncProgress {
    pub source_id: String,
    pub source_name: String,
    pub phase: AppstoreSyncPhase,
    pub percent: Option<u32>,
    pub error: Option<AppError>,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum AppstoreSyncPhase {
    Checking,
    Downloading,
    Applying,
    Updated,
    Unchanged,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LogFrame {
    Data { stream: String, chunk: String },
    Done,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum ImageTaskFrame {
    Checking(u32),
    Checked(Vec<crate::features::images::types::ImageUpdateCheckResult>),
    Progress(ImagePullProgress),
    Transfer(ImageTransferProgress),
    Output(String),
    Done(Option<AppError>),
}
