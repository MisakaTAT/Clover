use crate::features::stacks::types::StackEnvVar;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
pub enum GitAuthType {
    None,
    HttpsToken,
    SshKey,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, sqlx::FromRow)]
pub struct GitRepositorySummary {
    pub id: String,
    pub name: String,
    pub url: String,
    pub default_branch: String,
    pub auth_type: GitAuthType,
    pub username: Option<String>,
    #[sqlx(skip)]
    pub has_passphrase: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Serialize, Deserialize, Type)]
pub struct GitRepositoryInput {
    pub name: String,
    pub url: String,
    pub default_branch: String,
    pub auth_type: GitAuthType,
    pub username: Option<String>,
    pub secret: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
    #[serde(default)]
    pub clear_passphrase: bool,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct GitRepositoryTestResult {
    pub reachable: bool,
    pub branches: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, sqlx::FromRow)]
pub struct GitStackBinding {
    pub stack_id: String,
    pub repository_id: String,
    pub repository_name: String,
    pub repository_url: String,
    pub branch: String,
    pub compose_path: String,
    pub env_path: Option<String>,
    pub auto_sync_interval_secs: Option<u32>,
    pub last_commit_sha: Option<String>,
    pub last_sync_at: Option<String>,
    pub last_sync_status: Option<String>,
    pub last_sync_error: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Type, sqlx::FromRow)]
pub struct GitStackEntry {
    pub stack_name: String,
    #[sqlx(flatten)]
    pub binding: GitStackBinding,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct UpdateGitStackBindingInput {
    pub branch: String,
    pub compose_path: String,
    pub env_path: Option<String>,
    pub auto_sync_interval_secs: Option<u32>,
}

#[derive(Clone, Serialize, Deserialize, Type)]
pub struct CreateGitStackInput {
    pub name: String,
    pub repository_id: String,
    pub branch: String,
    pub compose_path: String,
    pub env_path: Option<String>,
    pub env_vars: Vec<StackEnvVar>,
    pub working_dir: Option<String>,
    pub auto_sync_interval_secs: Option<u32>,
    pub deploy_now: bool,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct GitSyncResult {
    pub stack_id: String,
    pub changed: bool,
    pub previous_commit: Option<String>,
    pub current_commit: String,
    pub deployed: bool,
    pub op_id: Option<String>,
    pub synced_at: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct GitCommitSummary {
    pub sha: String,
    pub short_sha: String,
    pub message: String,
    pub author: String,
    pub committed_at: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct GitSyncPreview {
    pub current_commit: Option<String>,
    pub remote_commit: String,
    pub commit_message: String,
    pub commit_author: String,
    pub commit_time: String,
    pub has_changes: bool,
    pub local_compose_yaml: String,
    pub remote_compose_yaml: String,
    pub env_changed: bool,
}
