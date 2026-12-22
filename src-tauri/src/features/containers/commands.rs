use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::*;
use crate::AppResult;
use crate::features::cleanup::CleanupResult;

#[tauri::command]
#[specta::specta]
pub async fn list_containers(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<Container>> {
    super::list_containers(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn start_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::start_container(ctx.inner(), env_id, container_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn stop_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::stop_container(ctx.inner(), env_id, container_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn restart_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::restart_container(ctx.inner(), env_id, container_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn remove_container(
    env_id: String,
    container_id: String,
    force: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::remove_container(ctx.inner(), env_id, container_id, force).await
}

#[tauri::command]
#[specta::specta]
pub async fn prune_stopped_containers(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_stopped_containers(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn inspect_container(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::inspect_container(ctx.inner(), env_id, container_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn run_container(env_id: String, params: RunContainer, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::run_container(ctx.inner(), env_id, params).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_container_detail(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<ContainerDetail> {
    super::get_container_detail(ctx.inner(), env_id, container_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_container_recreate_spec(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<RunContainer> {
    super::get_container_recreate_spec(ctx.inner(), env_id, container_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn recreate_container(
    env_id: String,
    container_id: String,
    spec: RunContainer,
    pull_image: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::recreate_container(ctx.inner(), env_id, container_id, spec, pull_image).await
}

#[tauri::command]
#[specta::specta]
pub async fn batch_container_action(
    env_id: String,
    container_ids: Vec<String>,
    action: BatchContainerAction,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<BatchActionResult> {
    super::batch_container_action(ctx.inner(), env_id, container_ids, action).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_container_logs_structured(
    env_id: String,
    container_id: String,
    query: ContainerLogsQuery,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerLogLine>> {
    super::get_container_logs_structured(ctx.inner(), env_id, container_id, query).await
}

#[tauri::command]
#[specta::specta]
pub async fn sample_container_stats_history(
    env_id: String,
    container_id: String,
    limit: u32,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerStatsPoint>> {
    super::sample_container_stats_history(ctx.inner(), env_id, container_id, limit).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_containers_inline_stats(
    env_id: String,
    container_ids: Vec<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerInlineStats>> {
    super::list_containers_inline_stats(ctx.inner(), env_id, container_ids).await
}
