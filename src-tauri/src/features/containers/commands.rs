use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::*;
use crate::AppResult;
use crate::features::cleanup::CleanupResult;

#[tauri::command]
pub async fn list_containers(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<Container>> {
    super::list_containers(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn start_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::audited_container_action(ctx.inner(), &env_id, &container_id, BatchContainerAction::Start).await
}

#[tauri::command]
pub async fn stop_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::audited_container_action(ctx.inner(), &env_id, &container_id, BatchContainerAction::Stop).await
}

#[tauri::command]
pub async fn pause_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::audited_container_action(ctx.inner(), &env_id, &container_id, BatchContainerAction::Pause).await
}

#[tauri::command]
pub async fn unpause_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::audited_container_action(ctx.inner(), &env_id, &container_id, BatchContainerAction::Unpause).await
}

#[tauri::command]
pub async fn restart_container(env_id: String, container_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::audited_container_action(ctx.inner(), &env_id, &container_id, BatchContainerAction::Restart).await
}

#[tauri::command]
pub async fn remove_container(
    env_id: String,
    container_id: String,
    force: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::audited_container_action(
        ctx.inner(),
        &env_id,
        &container_id,
        BatchContainerAction::Remove { force },
    )
    .await
}

#[tauri::command]
pub async fn prune_stopped_containers(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_stopped_containers(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn run_container(env_id: String, params: RunContainer, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::run_container(ctx.inner(), &env_id, params).await
}

#[tauri::command]
pub async fn get_container_detail(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<ContainerDetail> {
    super::get_container_detail(ctx.inner(), &env_id, &container_id).await
}

#[tauri::command]
pub async fn get_container_processes(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<ContainerProcesses> {
    super::get_container_processes(ctx.inner(), &env_id, &container_id).await
}

#[tauri::command]
pub async fn get_container_recreate_spec(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<RunContainer> {
    super::get_container_recreate_spec(ctx.inner(), &env_id, &container_id).await
}

#[tauri::command]
pub async fn update_container(
    env_id: String,
    container_id: String,
    local_image_id: Option<String>,
    output: tauri::ipc::Channel<ContainerUpdateStep>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::recreate::update_container(ctx.inner(), &env_id, &container_id, local_image_id, |step| {
        let _ = output.send(step);
    })
    .await
}

#[tauri::command]
pub async fn recreate_container(
    env_id: String,
    container_id: String,
    spec: RunContainer,
    pull_image: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::recreate_container(ctx.inner(), &env_id, &container_id, spec, pull_image).await
}

#[tauri::command]
pub async fn batch_container_action(
    env_id: String,
    container_ids: Vec<String>,
    action: BatchContainerAction,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<BatchActionResult> {
    super::batch_container_action(ctx.inner(), &env_id, container_ids, action).await
}

#[tauri::command]
pub async fn get_container_logs_structured(
    env_id: String,
    container_id: String,
    query: ContainerLogsQuery,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerLogLine>> {
    super::get_container_logs_structured(ctx.inner(), &env_id, &container_id, query).await
}

#[tauri::command]
pub async fn get_container_stats_history(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerStatsPoint>> {
    super::get_container_stats_history(ctx.inner(), &env_id, &container_id).await
}

#[tauri::command]
pub async fn list_containers_inline_stats(
    env_id: String,
    container_ids: Vec<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerInlineStats>> {
    super::list_containers_inline_stats(ctx.inner(), &env_id, container_ids).await
}

#[tauri::command]
pub async fn list_containers_restart_counts(
    env_id: String,
    container_ids: Vec<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ContainerRestartCount>> {
    super::list_containers_restart_counts(ctx.inner(), &env_id, container_ids).await
}
