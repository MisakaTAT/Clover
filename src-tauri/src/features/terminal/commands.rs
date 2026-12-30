use crate::{AppState, runtime::TerminalMsg};
use std::sync::Arc;
use tauri::State;

use super::types::{ContainerExecTerminalParams, TerminalOutput};
use crate::AppResult;

#[tauri::command]
pub async fn open_terminal(
    env_id: String,
    cols: u32,
    rows: u32,
    ctx: State<'_, Arc<AppState>>,
    output: tauri::ipc::Channel<TerminalOutput>,
) -> AppResult<String> {
    super::open_terminal(ctx.inner(), env_id, cols, rows, output).await
}

#[tauri::command]
pub async fn open_container_exec_terminal(
    env_id: String,
    params: ContainerExecTerminalParams,
    ctx: State<'_, Arc<AppState>>,
    output: tauri::ipc::Channel<TerminalOutput>,
) -> AppResult<String> {
    super::open_container_exec_terminal(ctx.inner(), env_id, params, output).await
}

#[tauri::command]
pub async fn write_terminal(session_id: String, bytes: Vec<u8>, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    ctx.runtime
        .dispatch_terminal(&session_id, TerminalMsg::Data(bytes))
        .await
}

#[tauri::command]
pub async fn resize_terminal(session_id: String, cols: u32, rows: u32, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    ctx.runtime
        .dispatch_terminal(&session_id, TerminalMsg::Resize { cols, rows })
        .await
}

#[tauri::command]
pub fn close_terminal(session_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    ctx.runtime.close_terminal(&session_id);
    Ok(())
}
