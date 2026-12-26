use crate::{AppResult, AppState, events::AppstoreSyncProgress};
use std::sync::Arc;
use tauri::{State, ipc::Channel};

use super::types::{AppDetail, AppListItem, AppstoreCacheInfo, AppstoreSettings};

#[tauri::command]
pub async fn sync_appstore(
    progress: Channel<AppstoreSyncProgress>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<AppstoreSyncProgress>> {
    super::sync::run(ctx.inner(), &progress).await
}

#[tauri::command]
pub async fn list_apps(source_id: Option<String>, ctx: State<'_, Arc<AppState>>) -> AppResult<Arc<Vec<AppListItem>>> {
    super::list_apps(ctx.inner(), source_id.as_deref()).await
}

#[tauri::command]
pub async fn get_appstore_settings(ctx: State<'_, Arc<AppState>>) -> AppResult<AppstoreSettings> {
    super::get_appstore_settings(ctx.inner()).await
}

#[tauri::command]
pub async fn update_appstore_settings(
    settings: Option<AppstoreSettings>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<AppstoreSettings> {
    super::update_appstore_settings(
        ctx.inner(),
        settings.unwrap_or_else(super::catalog::default_appstore_settings),
    )
    .await
}

#[tauri::command]
pub async fn get_appstore_cache_info(ctx: State<'_, Arc<AppState>>) -> AppResult<AppstoreCacheInfo> {
    super::get_appstore_cache_info(ctx.inner()).await
}

#[tauri::command]
pub async fn clear_appstore_cache(ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::clear_appstore_cache(ctx.inner()).await
}

#[tauri::command]
pub async fn get_app_detail(source_id: String, app_key: String, ctx: State<'_, Arc<AppState>>) -> AppResult<AppDetail> {
    super::get_app_detail(ctx.inner(), &source_id, &app_key).await
}

#[tauri::command]
pub async fn get_app_icon(source_id: String, app_key: String, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::get_app_icon(ctx.inner(), &source_id, &app_key).await
}

#[tauri::command]
pub async fn get_app_icons(
    source_id: String,
    app_keys: Vec<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<std::collections::HashMap<String, String>> {
    super::get_app_icons(ctx.inner(), &source_id, app_keys).await
}
