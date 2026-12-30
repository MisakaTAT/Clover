use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Deserialize, Type)]
#[serde(tag = "kind", content = "id", rename_all = "snake_case")]
pub enum FileTarget {
    Container(String),
    Volume(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum FileEntryKind {
    File,
    Directory,
    Symlink,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub kind: FileEntryKind,
    #[specta(type = specta_typescript::Number)]
    pub size: u64,
    pub mode: String,
    pub modified_at: Option<String>,
    pub link_target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileList {
    pub entries: Vec<FileEntry>,
    pub identity: FileTargetIdentity,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct FileTargetIdentity {
    pub env_id: String,
    pub connection_revision: u32,
    pub resource: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileVersion {
    pub identity: FileTargetIdentity,
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileReadResult {
    pub version: Option<FileVersion>,
    pub path: String,
    pub content: String,
    #[specta(type = specta_typescript::Number)]
    pub size: u64,
    pub is_binary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileWriteInput {
    pub version: FileVersion,
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileTransferResult {
    pub file_name: String,
    #[specta(type = specta_typescript::Number)]
    pub size: u64,
}
