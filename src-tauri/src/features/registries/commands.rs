use crate::{AppResult, AppState, features::registries::types::*};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn list_registries(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<RegistrySummary>> {
    super::list_registries(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_registry(input: CreateRegistryInput, ctx: State<'_, Arc<AppState>>) -> AppResult<RegistrySummary> {
    super::create_registry(ctx.inner(), input).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_registry(
    id: String,
    input: UpdateRegistryInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<RegistrySummary> {
    super::update_registry(ctx.inner(), id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_registry(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::delete_registry(ctx.inner(), id).await
}

#[tauri::command]
#[specta::specta]
pub async fn test_registry_connection(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<RegistryTestResult> {
    super::test_registry_connection(ctx.inner(), id).await
}
