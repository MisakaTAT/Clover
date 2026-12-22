use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct CleanupResult {
    pub deleted_count: u32,
    pub reclaimed: String,
}
