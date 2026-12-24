use crate::{AppResult, AppState, features::stacks, features::stacks::types::*};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn detect_compose_cli(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<ComposeCliInfo> {
    stacks::detect_compose_cli(ctx.inner(), &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_stacks(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<Vec<StackSummary>> {
    stacks::list_stacks(ctx.inner(), &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_stack_detail(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<StackDetail> {
    stacks::get_stack_detail(ctx.inner(), &env_id, &stack_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: CreateStackInput,
) -> AppResult<StackSummary> {
    stacks::create_stack(ctx.inner(), &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    input: UpdateStackInput,
) -> AppResult<StackDetail> {
    stacks::update_stack(ctx.inner(), &env_id, &stack_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    opts: DeleteStackOptions,
) -> AppResult<()> {
    stacks::delete_stack(ctx.inner(), &env_id, &stack_id, opts).await
}

#[tauri::command]
#[specta::specta]
pub async fn discover_external_stacks(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
) -> AppResult<Vec<DiscoveredExternalStack>> {
    stacks::discover_external_stacks(ctx.inner(), &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn adopt_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: AdoptStackInput,
) -> AppResult<StackDetail> {
    stacks::adopt_stack(ctx.inner(), &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn start_deployment(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    request: DeploymentRequest,
    output: tauri::ipc::Channel<crate::events::DeploymentFrame>,
) -> AppResult<String> {
    super::deployment::start(ctx.inner(), env_id, request, output)
}
#[tauri::command]
#[specta::specta]
pub async fn cancel_deployment(ctx: State<'_, Arc<AppState>>, task_id: String) -> AppResult<()> {
    super::deployment::cancel(ctx.inner(), &task_id)
}

#[tauri::command]
#[specta::specta]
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
