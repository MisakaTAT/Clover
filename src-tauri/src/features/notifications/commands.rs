use super::types::*;
use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;
#[tauri::command]
#[specta::specta]
pub async fn list_notification_channels(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<NotificationChannelSummary>> {
    super::list_notification_channels(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_notification_channel(
    input: CreateNotificationChannelInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<NotificationChannelSummary> {
    super::create_notification_channel(ctx.inner(), input).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_notification_channel(
    id: String,
    input: UpdateNotificationChannelInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<NotificationChannelSummary> {
    super::update_notification_channel(ctx.inner(), &id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_notification_channel(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::delete_notification_channel(ctx.inner(), &id).await
}

#[tauri::command]
#[specta::specta]
pub async fn test_notification_channel(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::test_notification_channel(ctx.inner(), &id).await
}
