use crate::{AppResult, AppState, features::activity, features::activity::types::*};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn list_activity_logs(ctx: State<'_, Arc<AppState>>, query: ActivityLogQuery) -> AppResult<ActivityLogPage> {
    activity::list_activity_logs(ctx.inner(), query).await
}

#[tauri::command]
#[specta::specta]
pub async fn clear_activity_logs(ctx: State<'_, Arc<AppState>>, older_than_days: Option<u32>) -> AppResult<()> {
    activity::clear_activity_logs(ctx.inner(), older_than_days)
        .await
        .map(|_| ())
}
