use crate::{AppResult, AppState, features::environments, features::environments::types::*, ssh::SshConfigHost};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn list_environments(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<EnvironmentSummary>> {
    environments::list_environments(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_environment(input: CreateEnvironmentInput, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    Ok(environments::create_environment(ctx.inner(), input).await?.id)
}

#[tauri::command]
#[specta::specta]
pub async fn update_environment(
    id: String,
    input: UpdateEnvironmentInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<bool> {
    environments::update_environment(ctx.inner(), &id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_environment(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    environments::delete_environment(ctx.inner(), &id).await
}

#[tauri::command]
#[specta::specta]
pub async fn test_environment_connection(
    input: EnvironmentConnectionTest,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Option<String>> {
    let env = environments::environment_for_test(ctx.inner(), input).await?;
    environments::test_environment_connection(ctx.inner(), &env).await
}

#[tauri::command]
#[specta::specta]
pub async fn detect_local_sockets() -> AppResult<Vec<DetectedLocalSocket>> {
    Ok(tokio::task::spawn_blocking(environments::detect_local_sockets).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn list_ssh_config_hosts() -> AppResult<Vec<SshConfigHost>> {
    environments::list_ssh_config_hosts().await
}
