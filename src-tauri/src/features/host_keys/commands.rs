use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;

use super::types::{HostKeyPrompt, KnownHostEntry};

#[tauri::command]
pub async fn list_pending_host_keys(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<HostKeyPrompt>> {
    Ok(ctx.ssh_pool.known_hosts.pending_prompts().await)
}

#[tauri::command]
pub async fn dismiss_host_key(
    host: String,
    port: u16,
    fingerprint: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    ctx.ssh_pool.known_hosts.dismiss(&host, port, &fingerprint).await;
    Ok(())
}

#[tauri::command]
pub async fn trust_host_key(
    host: String,
    port: u16,
    fingerprint: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    ctx.ssh_pool.known_hosts.trust(&host, port, &fingerprint).await
}

#[tauri::command]
pub async fn list_known_hosts(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<KnownHostEntry>> {
    Ok(ctx
        .ssh_pool
        .known_hosts
        .list()
        .await?
        .into_iter()
        .map(|row| KnownHostEntry {
            host: row.host,
            port: row.port,
            fingerprint: row.fingerprint,
        })
        .collect())
}

#[tauri::command]
pub async fn forget_host_key(host: String, port: u16, ctx: State<'_, Arc<AppState>>) -> AppResult<bool> {
    ctx.ssh_pool.known_hosts.forget(&host, port).await
}

#[tauri::command]
pub async fn clear_known_hosts(ctx: State<'_, Arc<AppState>>) -> AppResult<u32> {
    Ok(ctx.ssh_pool.known_hosts.clear().await? as u32)
}

#[tauri::command]
pub async fn probe_host_key(
    host: String,
    port: u16,
    env_id: Option<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    let env = match env_id {
        Some(id) => Some(crate::features::environments::get_environment(&ctx, &id).await?),
        None => None,
    };
    crate::ssh::probe_host_key(&ctx.ssh_pool, &host, port, env.as_ref().map(|env| &env.connection)).await
}
