use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Type, sqlx::FromRow)]
pub struct ActivityLogEntry {
    #[specta(type = specta_typescript::Number)]
    pub id: i64,
    pub environment_id: Option<String>,
    pub environment_name: Option<String>,
    pub actor: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub action: String,
    pub status: String,
    pub detail: Option<String>,
    pub created_at: String,
}

#[derive(Default, Deserialize, Type)]
pub struct ActivityLogQuery {
    pub environment_id: Option<String>,
    pub resource_type: Option<String>,
    pub status: Option<String>,
    pub search: Option<String>,
    /// Raw codes whose localized labels match the search term.
    pub matching_actions: Vec<String>,
    pub matching_resources: Vec<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ActivityLogPage {
    pub items: Vec<ActivityLogEntry>,
    #[specta(type = specta_typescript::Number)]
    pub total: u64,
}
