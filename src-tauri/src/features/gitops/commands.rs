use crate::{AppResult, AppState, features::gitops, features::gitops::types::*, features::stacks::types::StackSummary};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn list_git_repositories(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<GitRepositorySummary>> {
    gitops::list_git_repositories(&ctx).await
}

#[tauri::command]
pub async fn create_git_repository(
    ctx: State<'_, Arc<AppState>>,
    input: GitRepositoryInput,
) -> AppResult<GitRepositorySummary> {
    gitops::create_git_repository(&ctx, input).await
}

#[tauri::command]
pub async fn update_git_repository(
    ctx: State<'_, Arc<AppState>>,
    id: String,
    input: GitRepositoryInput,
) -> AppResult<GitRepositorySummary> {
    gitops::update_git_repository(&ctx, &id, input).await
}

#[tauri::command]
pub async fn delete_git_repository(ctx: State<'_, Arc<AppState>>, id: String) -> AppResult<()> {
    gitops::delete_git_repository(&ctx, &id).await
}

#[tauri::command]
pub async fn test_git_repository(ctx: State<'_, Arc<AppState>>, id: String) -> AppResult<GitRepositoryTestResult> {
    gitops::test_git_repository(&ctx, &id).await
}

#[tauri::command]
pub async fn create_git_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: CreateGitStackInput,
) -> AppResult<StackSummary> {
    gitops::create_git_stack(&ctx, &env_id, input).await
}

#[tauri::command]
pub async fn list_git_stack_bindings(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<Vec<GitStackEntry>> {
    gitops::list_git_stack_bindings(&ctx, &env_id).await
}

#[tauri::command]
pub async fn get_git_stack_binding(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<GitStackBinding> {
    gitops::binding_in_environment(&ctx, &env_id, &stack_id).await
}

#[tauri::command]
pub async fn update_git_stack_binding(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    input: UpdateGitStackBindingInput,
) -> AppResult<GitStackBinding> {
    gitops::update_git_stack_binding(&ctx, &env_id, &stack_id, input).await
}

#[tauri::command]
pub async fn sync_git_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    force_redeploy: bool,
) -> AppResult<GitSyncResult> {
    gitops::sync_git_stack(&ctx, &env_id, &stack_id, force_redeploy).await
}

#[tauri::command]
pub async fn pick_git_private_key(app: tauri::AppHandle) -> AppResult<Option<String>> {
    gitops::repositories::pick_private_key(app).await
}

#[tauri::command]
pub async fn preview_git_stack_sync(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<GitSyncPreview> {
    gitops::preview_git_stack_sync(&ctx, &env_id, &stack_id).await
}

#[tauri::command]
pub async fn list_git_stack_commits(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    limit: Option<u32>,
) -> AppResult<Vec<GitCommitSummary>> {
    gitops::list_git_stack_commits(&ctx, &env_id, &stack_id, limit).await
}

#[tauri::command]
pub async fn rollback_git_stack(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
    commit_sha: String,
    pause_auto_sync: Option<bool>,
) -> AppResult<GitSyncResult> {
    gitops::rollback_git_stack(&ctx, &env_id, &stack_id, &commit_sha, pause_auto_sync).await
}

#[tauri::command]
pub async fn detach_git_stack_binding(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    stack_id: String,
) -> AppResult<()> {
    gitops::detach_git_stack_binding(&ctx, &env_id, &stack_id).await
}
