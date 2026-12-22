use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::{Network, NetworkCreate};
use crate::AppResult;
use crate::features::cleanup::CleanupResult;

#[tauri::command]
#[specta::specta]
pub async fn list_networks(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<Network>> {
    super::list_networks(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn inspect_network(env_id: String, network_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::inspect_network(ctx.inner(), env_id, network_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn remove_network(env_id: String, network_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::remove_network(ctx.inner(), env_id, network_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn prune_unused_networks(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_unused_networks(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_network(env_id: String, params: NetworkCreate, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::create_network(ctx.inner(), env_id, params).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_network_detail(
    env_id: String,
    network_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<super::types::NetworkDetail> {
    super::get_network_detail(ctx.inner(), env_id, network_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn connect_container_to_network(
    env_id: String,
    network_id: String,
    input: super::types::NetworkConnectInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::connect_container_to_network(ctx.inner(), env_id, network_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn disconnect_container_from_network(
    env_id: String,
    network_id: String,
    input: super::types::NetworkDisconnectInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::disconnect_container_from_network(ctx.inner(), env_id, network_id, input).await
}
