use crate::features::containers::types::Container;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum StackSourceType {
    Local,
    Discovered,
    Appstore,
    Git,
}

impl StackSourceType {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Discovered => "discovered",
            Self::Appstore => "appstore",
            Self::Git => "git",
        }
    }
}

impl std::str::FromStr for StackSourceType {
    type Err = crate::AppError;

    fn from_str(value: &str) -> crate::AppResult<Self> {
        match value {
            "local" | "manual" | "adopted" => Ok(Self::Local),
            "discovered" => Ok(Self::Discovered),
            "appstore" => Ok(Self::Appstore),
            "git" => Ok(Self::Git),
            _ => Err(crate::AppError::internal("stack.source_invalid").with_detail(value)),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum StackDiskStatus {
    Ready,
    MissingFile,
    MissingDir,
    ReadOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum StackStatus {
    Running,
    Partial,
    Stopped,
    Empty,
    Unknown,
}

impl StackStatus {
    pub(crate) fn from_counts(running: u32, total: u32) -> Self {
        match (running, total) {
            (_, 0) => Self::Empty,
            (0, _) => Self::Stopped,
            (n, m) if n == m => Self::Running,
            _ => Self::Partial,
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Partial => "partial",
            Self::Stopped => "stopped",
            Self::Empty => "empty",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StackEnvVar {
    pub key: String,
    pub value: String,
    pub secret: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StackSummary {
    pub id: String,
    pub environment_id: String,
    pub name: String,
    pub source_type: StackSourceType,
    pub working_dir: String,
    pub compose_file: String,
    pub status: StackStatus,
    pub running_containers: u32,
    pub total_containers: u32,
    pub service_count: u32,
    pub editable: bool,
    pub registered: bool,
    pub ports: Vec<String>,
    #[serde(default)]
    pub volumes: Vec<String>,
    #[serde(default)]
    pub networks: Vec<String>,
    #[specta(type = Option<specta_typescript::Unknown>)]
    pub source_meta: Option<serde_json::Value>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StackDetail {
    pub summary: StackSummary,
    pub disk_status: StackDiskStatus,
    pub config_error: Option<crate::AppError>,
    pub config_version: Option<String>,
    pub compose_yaml: String,
    pub env_vars: Vec<StackEnvVar>,
    pub missing_env_vars: Vec<StackEnvVar>,
    pub containers: Vec<Container>,
    pub services: Vec<String>,
    pub container_services: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CreateStackInput {
    pub name: String,
    pub compose_yaml: String,
    pub env_vars: Vec<StackEnvVar>,
    pub working_dir: Option<String>,
    pub compose_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct UpdateStackInput {
    pub expected_version: String,
    pub compose_yaml: String,
    pub env_vars: Vec<StackEnvVar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct RegisterStackDirInput {
    pub project_name: String,
    pub working_dir: String,
    pub compose_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostDirPreview {
    pub project_name: String,
    pub working_dir: String,
    pub compose_file: String,
    pub compose_yaml: String,
    pub services: Vec<String>,
    pub env_count: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, Type)]
pub struct DeleteStackOptions {
    pub down_first: bool,
    pub remove_volumes: bool,
    pub remove_files: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ValidateStackConfigInput {
    pub compose_yaml: String,
    pub env_vars: Vec<StackEnvVar>,
    #[serde(default)]
    pub stack_id: Option<String>,
    #[serde(default)]
    pub run_cli: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StackConfigIssue {
    pub severity: String,
    pub target: String,
    pub code: String,
    pub message: String,
    pub line: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StackConfigValidation {
    pub valid: bool,
    pub services: Vec<String>,
    pub undefined_vars: Vec<String>,
    pub unused_vars: Vec<String>,
    pub issues: Vec<StackConfigIssue>,
}

#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeploymentRequest {
    Install {
        input: crate::features::appstore::types::InstallApp,
    },
    Create {
        input: CreateStackInput,
    },
    Up {
        stack_id: String,
        config: Option<UpdateStackInput>,
        #[serde(default)]
        service: Option<String>,
        #[serde(default)]
        build: bool,
    },
    ForceUp {
        stack_id: String,
        #[serde(default)]
        service: Option<String>,
    },
    Down {
        stack_id: String,
        remove_volumes: bool,
    },
    Restart {
        stack_id: String,
        #[serde(default)]
        service: Option<String>,
    },
    ApplyLocal {
        stack_id: String,
        #[serde(default)]
        service: Option<String>,
    },
    Pull {
        stack_id: String,
        #[serde(default)]
        service: Option<String>,
    },
    Build {
        stack_id: String,
        #[serde(default)]
        service: Option<String>,
        #[serde(default)]
        no_cache: bool,
    },
    Scale {
        stack_id: String,
        service: String,
        replicas: u32,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostDirEntry {
    pub name: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct HostDirListing {
    pub path: String,
    pub parent: Option<String>,
    pub home: String,
    pub compose_file: Option<String>,
    pub selectable: bool,
    pub entries: Vec<HostDirEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ComposeCliInfo {
    pub binary: String,
    pub version: Option<String>,
}
