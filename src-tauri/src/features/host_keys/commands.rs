use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::{HostKeyPrompt, KnownHostEntry};
use crate::AppResult;

#[tauri::command]
pub async fn list_pending_host_keys(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<HostKeyPrompt>> {
    super::list_pending_host_keys(ctx.inner()).await
}

#[tauri::command]
pub async fn dismiss_host_key(
    host: String,
    port: u16,
    fingerprint: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::dismiss_host_key(ctx.inner(), host, port, fingerprint).await
}

#[tauri::command]
pub async fn trust_host_key(
    host: String,
    port: u16,
    fingerprint: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::trust_host_key(ctx.inner(), host, port, fingerprint).await
}

#[tauri::command]
pub async fn list_known_hosts(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<KnownHostEntry>> {
    super::list_known_hosts(ctx.inner()).await
}

#[tauri::command]
pub async fn forget_host_key(host: String, port: u16, ctx: State<'_, Arc<AppState>>) -> AppResult<bool> {
    super::forget_host_key(ctx.inner(), host, port).await
}

#[tauri::command]
pub async fn clear_known_hosts(ctx: State<'_, Arc<AppState>>) -> AppResult<u32> {
    super::clear_known_hosts(ctx.inner()).await
}

#[tauri::command]
pub async fn probe_host_key(host: String, port: u16, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::probe_host_key(ctx.inner(), host, port).await
}
