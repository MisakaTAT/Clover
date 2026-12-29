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
pub async fn list_host_dirs(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    path: Option<String>,
) -> AppResult<HostDirListing> {
    stacks::list_host_dirs(ctx.inner(), &env_id, path).await
}

#[tauri::command]
pub async fn preview_host_dir(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    working_dir: String,
    compose_file: Option<String>,
) -> AppResult<HostDirPreview> {
    stacks::preview_host_dir(ctx.inner(), &env_id, working_dir, compose_file).await
}

#[tauri::command]
pub async fn register_stack_dir(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: RegisterStackDirInput,
) -> AppResult<StackDetail> {
    stacks::register_stack_dir(ctx.inner(), &env_id, input).await
}

#[tauri::command]
pub async fn validate_stack_config(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: ValidateStackConfigInput,
) -> AppResult<StackConfigValidation> {
    stacks::validate_stack_config(ctx.inner(), &env_id, input).await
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
