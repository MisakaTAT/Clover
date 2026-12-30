use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct Image {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    pub created_at: String,
    pub created_ago: String,
    pub used_by_count: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct ImageLayer {
    pub id: String,
    pub created_at: String,
    pub size: String,
    pub command: String,
    pub comment: String,
}

#[derive(Serialize, Deserialize, Type)]
pub struct ImageTagInput {
    pub source_image: String,
    pub repo: String,
    pub tag: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ImageUpdateStatus {
    UpToDate,
    UpdateAvailable,
    Unknown,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ImageUpdateCheckResult {
    pub image: String,
    #[serde(default)]
    pub local_image_id: Option<String>,
    pub local_digest: Option<String>,
    pub remote_digest: Option<String>,
    pub status: ImageUpdateStatus,
    pub checked_at: String,
    pub error: Option<String>,
    pub error_detail: Option<String>,
}

#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ImageOperation {
    Check {
        images: Vec<String>,
    },
    Pull {
        image: String,
        platform: Option<String>,
    },
    Push {
        image: String,
    },
    Build {
        image: String,
        options: ImageBuildOptions,
    },
    Import {
        path: String,
    },
    Export {
        image: String,
        image_id: String,
        directory: String,
        file_name: String,
    },
}

#[derive(Deserialize, Type)]
pub struct ImageBuildOptions {
    pub context: BuildContext,
    pub platform: String,
    pub target: String,
    pub no_cache: bool,
    pub pull: bool,
}

#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BuildContext {
    Inline { content: String },
    Archive { path: String, dockerfile: String },
}
