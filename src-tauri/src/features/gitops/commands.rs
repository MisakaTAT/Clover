use crate::{AppResult, AppState, features::gitops, features::gitops::types::*, features::stacks::types::StackSummary};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn list_git_repositories(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<GitRepositorySummary>> {
    gitops::list_git_repositories(&ctx).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_git_repository(
    ctx: State<'_, Arc<AppState>>,
    input: CreateGitRepositoryInput,
) -> AppResult<GitRepositorySummary> {
    gitops::create_git_repository(&ctx, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_git_repository(
    ctx: State<'_, Arc<AppState>>,
    id: String,
    input: UpdateGitRepositoryInput,
) -> AppResult<GitRepositorySummary> {
    gitops::update_git_repository(&ctx, &id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_git_repository(ctx: State<'_, Arc<AppState>>, id: String) -> AppResult<()> {
    gitops::delete_git_repository(&ctx, &id).await
}

#[tauri::command]
#[specta::specta]
pub async fn test_git_repository(ctx: State<'_, Arc<AppState>>, id: String) -> AppResult<GitRepositoryTestResult> {
    gitops::test_git_repository(&ctx, &id).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_git_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: CreateGitStackInput,
) -> AppResult<StackSummary> {
    gitops::create_git_stack(&ctx, &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_git_stack_bindings(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<Vec<GitStackEntry>> {
    gitops::list_git_stack_bindings(&ctx, &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_git_stack_binding(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<GitStackBinding> {
    gitops::binding_in_environment(&ctx, &env_id, &stack_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_git_stack_binding(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    input: UpdateGitStackBindingInput,
) -> AppResult<GitStackBinding> {
    gitops::update_git_stack_binding(&ctx, &env_id, &stack_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn sync_git_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    force_redeploy: bool,
) -> AppResult<GitSyncResult> {
    gitops::sync_git_stack(&ctx, &env_id, &stack_id, force_redeploy).await
}
