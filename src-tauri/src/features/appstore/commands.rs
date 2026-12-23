use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::{AppDetail, AppListItem, AppstoreCacheInfo, AppstoreSettings, InstallApp};
use crate::AppResult;
use crate::features::stacks::types::StackSummary;

#[tauri::command]
#[specta::specta]
pub async fn sync_appstore(ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::sync_appstore(ctx.inner()).await.map(|_| ())
}

#[tauri::command]
#[specta::specta]
pub async fn list_apps(source_id: Option<String>, ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<AppListItem>> {
    super::list_apps(ctx.inner(), source_id.as_deref()).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_appstore_settings(ctx: State<'_, Arc<AppState>>) -> AppResult<AppstoreSettings> {
    super::get_appstore_settings(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_appstore_settings(
    settings: AppstoreSettings,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<AppstoreSettings> {
    super::update_appstore_settings(ctx.inner(), settings).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_appstore_cache_info(ctx: State<'_, Arc<AppState>>) -> AppResult<AppstoreCacheInfo> {
    super::get_appstore_cache_info(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn clear_appstore_cache(ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::clear_appstore_cache(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_app_detail(source_id: String, app_key: String, ctx: State<'_, Arc<AppState>>) -> AppResult<AppDetail> {
    super::get_app_detail(ctx.inner(), &source_id, &app_key).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_app_icon(source_id: String, app_key: String, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::get_app_icon(ctx.inner(), &source_id, &app_key).await
}

#[tauri::command]
#[specta::specta]
pub async fn install_app(env_id: String, req: InstallApp, ctx: State<'_, Arc<AppState>>) -> AppResult<StackSummary> {
    super::install_app(ctx.inner(), &env_id, &req).await
}
