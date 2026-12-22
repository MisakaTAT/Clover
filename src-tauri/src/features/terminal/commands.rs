use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::{ContainerExecTerminalParams, TerminalEvent};
use crate::AppResult;

#[tauri::command]
#[specta::specta]
pub async fn open_terminal(
    env_id: String,
    cols: u32,
    rows: u32,
    ctx: State<'_, Arc<AppState>>,
    output: tauri::ipc::Channel<TerminalEvent>,
) -> AppResult<String> {
    super::open_terminal(ctx.inner(), env_id, cols, rows, output).await
}

#[tauri::command]
#[specta::specta]
pub async fn open_container_exec_terminal(
    env_id: String,
    params: ContainerExecTerminalParams,
    ctx: State<'_, Arc<AppState>>,
    output: tauri::ipc::Channel<TerminalEvent>,
) -> AppResult<String> {
    super::open_container_exec_terminal(ctx.inner(), env_id, params, output).await
}

#[tauri::command]
#[specta::specta]
pub async fn write_terminal(session_id: String, bytes: Vec<u8>, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::write_terminal(&ctx, &session_id, bytes).await
}

#[tauri::command]
#[specta::specta]
pub async fn resize_terminal(session_id: String, cols: u32, rows: u32, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::resize_terminal(&ctx, &session_id, cols, rows).await
}

#[tauri::command]
#[specta::specta]
pub fn close_terminal(session_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    ctx.runtime.close_terminal(&session_id)
}
