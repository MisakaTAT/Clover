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
pub async fn stack_up(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    config: Option<UpdateStackInput>,
) -> AppResult<StackOpResult> {
    stacks::stack_up(ctx.inner(), &env_id, &stack_id, config).await
}

#[tauri::command]
#[specta::specta]
pub async fn stack_down(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    remove_volumes: bool,
) -> AppResult<StackOpResult> {
    stacks::stack_down(ctx.inner(), &env_id, &stack_id, remove_volumes).await
}

#[tauri::command]
#[specta::specta]
pub async fn stack_restart(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<StackOpResult> {
    stacks::stack_restart(ctx.inner(), &env_id, &stack_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn stack_pull_redeploy(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<StackOpResult> {
    stacks::stack_pull_redeploy(ctx.inner(), &env_id, &stack_id).await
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
