use super::NetworkSettings;
use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn get_network_settings(ctx: State<'_, Arc<AppState>>) -> AppResult<NetworkSettings> {
    super::load(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_network_settings(
    settings: NetworkSettings,
    password: Option<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<NetworkSettings> {
    super::save(ctx.inner(), settings, password).await
}

#[tauri::command]
#[specta::specta]
pub async fn test_network_proxy(
    settings: NetworkSettings,
    password: Option<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::test(ctx.inner(), settings, password).await
}
