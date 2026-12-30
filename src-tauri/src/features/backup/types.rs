use crate::features::{
    appstore::types::AppstoreSource,
    environments::types::{Environment, HostOsInfo},
    network_settings::{ModuleProxyMode, ProxyMode},
};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::BTreeMap;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupCategory {
    Environments,
    Registries,
    GitRepositories,
    NotificationChannels,
    ScheduledJobs,
    NetworkSettings,
    AppstoreSources,
    KnownHosts,
    Preferences,
}

impl BackupCategory {
    pub(super) fn all() -> Vec<Self> {
        use BackupCategory::*;
        vec![
            Environments,
            Registries,
            GitRepositories,
            NotificationChannels,
            ScheduledJobs,
            NetworkSettings,
            AppstoreSources,
            KnownHosts,
            Preferences,
        ]
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum BackupConflictStrategy {
    #[default]
    Skip,
    Overwrite,
}

#[derive(Deserialize, Type)]
pub struct ExportBackupInput {
    pub file_path: String,
    pub passphrase: String,
    #[serde(default = "BackupCategory::all")]
    pub categories: Vec<BackupCategory>,
    #[serde(default)]
    pub frontend_preferences: BTreeMap<String, String>,
}

#[derive(Serialize, Type)]
pub struct ExportBackupResult {
    pub exported: u32,
}

#[derive(Serialize, Type)]
pub struct BackupCategoryPreview {
    pub category: BackupCategory,
    pub total: u32,
    pub conflicts: u32,
    pub unavailable: u32,
}

#[derive(Serialize, Type)]
pub struct BackupPreview {
    pub categories: Vec<BackupCategoryPreview>,
}

#[derive(Deserialize, Type)]
pub struct ImportBackupInput {
    pub file_path: String,
    pub passphrase: String,
    #[serde(default = "BackupCategory::all")]
    pub categories: Vec<BackupCategory>,
    #[serde(default)]
    pub strategy: BackupConflictStrategy,
}

#[derive(Default, Serialize, Type)]
pub struct BackupImportResult {
    pub imported_categories: Vec<BackupCategory>,
    pub overwritten_env_ids: Vec<String>,
    pub imported: u32,
    pub skipped: u32,
    pub frontend_preferences: Option<BTreeMap<String, String>>,
}

// Only the encrypted payload carries these records. Never expose them via IPC.
#[derive(Serialize, Deserialize)]
pub(super) struct Envelope {
    pub format: String,
    pub version: u32,
    pub kdf: String,
    pub iterations: u32,
    pub salt: String,
    pub payload: String,
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Payload {
    pub environments: Option<Vec<SavedEnvironment>>,
    pub registries: Option<Vec<SavedRegistry>>,
    pub git_repositories: Option<Vec<SavedRepository>>,
    pub notification_channels: Option<Vec<SavedChannel>>,
    pub scheduled_jobs: Option<Vec<SavedJob>>,
    pub network_settings: Option<SavedNetwork>,
    pub appstore_sources: Option<Vec<AppstoreSource>>,
    pub known_hosts: Option<Vec<KnownHost>>,
    pub preferences: Option<Preferences>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct SavedEnvironment {
    #[serde(flatten)]
    pub environment: Environment,
    pub sort_order: i64,
    pub host_os: Option<HostOsInfo>,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub(super) struct SavedRegistry {
    pub name: String,
    pub server_address: String,
    pub username: String,
    pub password: String,
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub(super) struct SavedRepository {
    pub name: String,
    pub url: String,
    pub default_branch: String,
    pub auth_type: String,
    pub username: Option<String>,
    pub secret: Option<String>,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub(super) struct SavedChannel {
    pub name: String,
    pub provider: String,
    pub endpoint: String,
    #[sqlx(json)]
    pub events: Vec<String>,
    pub enabled: bool,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub(super) struct SavedJob {
    pub name: String,
    pub environment_id: Option<String>,
    pub environment_name: Option<String>,
    pub job_type: String,
    pub interval_secs: u32,
    pub config_json: String,
    pub enabled: bool,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub(super) struct KnownHost {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Proxy<M> {
    pub mode: M,
    pub url: String,
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password_enc: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct SavedNetwork {
    #[serde(flatten)]
    pub global: Proxy<ProxyMode>,
    pub no_proxy: String,
    pub registries: Proxy<ModuleProxyMode>,
    pub appstore: Proxy<ModuleProxyMode>,
    pub app_update: Proxy<ModuleProxyMode>,
    pub gitops: Proxy<ModuleProxyMode>,
    pub notifications: Proxy<ModuleProxyMode>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Preferences {
    pub desktop_settings: serde_json::Value,
    pub frontend_preferences: BTreeMap<String, String>,
}
