use crate::features::containers::types::Container;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum StackSourceType {
    Manual,
    Adopted,
    Appstore,
    Git,
}

impl StackSourceType {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Adopted => "adopted",
            Self::Appstore => "appstore",
            Self::Git => "git",
        }
    }
}

impl std::str::FromStr for StackSourceType {
    type Err = crate::AppError;

    fn from_str(value: &str) -> crate::AppResult<Self> {
        match value {
            "manual" => Ok(Self::Manual),
            "adopted" => Ok(Self::Adopted),
            "appstore" => Ok(Self::Appstore),
            "git" => Ok(Self::Git),
            _ => Err(crate::AppError::internal("stack.source_invalid").with_detail(value)),
        }
    }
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
    pub ports: Vec<String>,
    #[specta(type = Option<specta_typescript::Unknown>)]
    pub source_meta: Option<serde_json::Value>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StackDetail {
    pub summary: StackSummary,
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
    pub compose_yaml: String,
    pub env_vars: Vec<StackEnvVar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct AdoptStackInput {
    pub project_name: String,
    pub working_dir: String,
    pub compose_file: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, Type)]
pub struct DeleteStackOptions {
    pub down_first: bool,
    pub remove_volumes: bool,
    pub remove_files: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DiscoveredExternalStack {
    pub project_name: String,
    pub working_dir: Option<String>,
    pub compose_file: Option<String>,
    pub running_containers: u32,
    pub total_containers: u32,
    pub services: Vec<String>,
}

#[derive(Debug, Serialize, Type)]
pub struct StackDriftInfo {
    pub compose_exists: bool,
    pub compose_drifted: bool,
    pub env_drifted: bool,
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
pub struct ComposeCliInfo {
    pub binary: String,
    pub version: Option<String>,
}
