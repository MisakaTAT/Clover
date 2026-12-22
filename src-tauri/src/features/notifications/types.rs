use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Serialize, Type, sqlx::FromRow)]
pub struct NotificationChannelSummary {
    pub id: String,
    pub name: String,
    pub provider: String,
    #[sqlx(json)]
    pub events: Vec<String>,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Deserialize, Type)]
pub struct CreateNotificationChannelInput {
    pub name: String,
    pub provider: String,
    pub endpoint: String,
    pub events: Vec<String>,
    pub enabled: bool,
}

#[derive(Deserialize, Type)]
pub struct UpdateNotificationChannelInput {
    pub name: String,
    pub provider: String,
    pub endpoint: Option<String>,
    pub events: Vec<String>,
    pub enabled: bool,
}
