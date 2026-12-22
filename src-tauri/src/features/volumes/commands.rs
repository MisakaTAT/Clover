use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::Volume;
use crate::AppResult;
use crate::features::cleanup::CleanupResult;

#[tauri::command]
#[specta::specta]
pub async fn list_volumes(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<Volume>> {
    super::list_volumes(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn inspect_volume(env_id: String, name: String, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::inspect_volume(ctx.inner(), env_id, name).await
}

#[tauri::command]
#[specta::specta]
pub async fn remove_volume(env_id: String, name: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::remove_volume(ctx.inner(), env_id, name).await
}

#[tauri::command]
#[specta::specta]
pub async fn prune_unused_volumes(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_unused_volumes(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_volume(
    env_id: String,
    name: String,
    driver: Option<String>,
    driver_opts: Option<std::collections::HashMap<String, String>>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::create_volume(ctx.inner(), env_id, name, driver, driver_opts).await
}
