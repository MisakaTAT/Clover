use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Serialize, Deserialize, Type)]
pub struct RegistrySummary {
    pub id: String,
    pub name: String,
    pub server_address: String,
    pub username: String,
    pub is_default: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Type)]
pub struct CreateRegistryInput {
    pub name: String,
    pub server_address: String,
    pub username: String,
    pub password: String,
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, Type)]
pub struct UpdateRegistryInput {
    pub name: String,
    pub server_address: String,
    pub username: String,
    pub password: Option<String>,
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, Type)]
pub struct RegistryTestResult {
    pub ok: bool,
    pub message: String,
}
