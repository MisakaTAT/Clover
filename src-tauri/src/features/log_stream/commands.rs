use crate::AppState;
use crate::features::containers::types::ContainerLogsQuery;
use std::sync::Arc;
use tauri::State;

use crate::AppResult;

#[tauri::command]
#[specta::specta]
pub async fn stop_log_stream(stream_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::stop_log_stream(ctx.inner(), stream_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn start_log_stream_filtered(
    env_id: String,
    container_id: String,
    query: ContainerLogsQuery,
    output: tauri::ipc::Channel<crate::events::LogFrame>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::start_log_stream_filtered(ctx.inner(), env_id, container_id, query, output).await
}
