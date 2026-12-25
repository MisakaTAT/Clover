use crate::{AppResult, AppState, features::stacks, features::stacks::types::*};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn detect_compose_cli(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<ComposeCliInfo> {
    stacks::detect_compose_cli(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn list_stacks(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<Vec<StackSummary>> {
    stacks::list_stacks(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_stack_detail(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<StackDetail> {
    stacks::get_stack_detail(ctx.inner(), &env_id, &stack_id).await
}

#[tauri::command]
pub async fn create_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: CreateStackInput,
) -> AppResult<StackSummary> {
    stacks::create_stack(ctx.inner(), &env_id, input).await
}

#[tauri::command]
pub async fn update_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    input: UpdateStackInput,
) -> AppResult<StackDetail> {
    stacks::update_stack(ctx.inner(), &env_id, &stack_id, input).await
}

#[tauri::command]
pub async fn delete_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    opts: DeleteStackOptions,
) -> AppResult<()> {
    stacks::delete_stack(ctx.inner(), &env_id, &stack_id, opts).await
}

#[tauri::command]
pub async fn discover_external_stacks(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
) -> AppResult<Vec<DiscoveredExternalStack>> {
    stacks::discover_external_stacks(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn adopt_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: AdoptStackInput,
) -> AppResult<StackDetail> {
    stacks::adopt_stack(ctx.inner(), &env_id, input).await
}

#[tauri::command]
pub async fn start_deployment(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    request: DeploymentRequest,
    output: tauri::ipc::Channel<crate::events::DeploymentFrame>,
) -> AppResult<String> {
    Ok(super::deployment::start(ctx.inner(), env_id, request, output))
}
#[tauri::command]
pub async fn cancel_deployment(ctx: State<'_, Arc<AppState>>, task_id: String) -> AppResult<()> {
    ctx.runtime.stop_stream(&format!("deployment:{task_id}"));
    Ok(())
}

#[tauri::command]
pub async fn get_stack_logs(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    tail: u32,
    timestamps: bool,
    service: Option<String>,
) -> AppResult<String> {
    stacks::get_stack_logs(ctx.inner(), &env_id, &stack_id, tail, timestamps, service).await
}

#[tauri::command]
pub async fn start_stack_log_stream(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    tail: u32,
    timestamps: bool,
    service: Option<String>,
) -> AppResult<String> {
    stacks::start_stack_log_stream(ctx.inner(), &env_id, &stack_id, tail, timestamps, service).await
}

#[tauri::command]
pub async fn stop_stack_log_stream(ctx: State<'_, Arc<AppState>>, stream_id: String) -> AppResult<()> {
    stacks::stop_stack_log_stream(ctx.inner(), &stream_id);
    Ok(())
}

#[tauri::command]
pub async fn check_stack_drift(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<StackDriftInfo> {
    stacks::check_stack_drift(ctx.inner(), &env_id, &stack_id).await
}

#[tauri::command]
pub async fn reload_stack_from_disk(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<StackDetail> {
    stacks::reload_stack_from_disk(ctx.inner(), &env_id, &stack_id).await
}
