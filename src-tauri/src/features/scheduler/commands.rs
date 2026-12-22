use super::types::*;
use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;
#[tauri::command]
#[specta::specta]
pub async fn list_scheduled_jobs(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<ScheduledJob>> {
    super::list_scheduled_jobs(ctx.inner()).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_scheduled_job(
    input: CreateScheduledJobInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<ScheduledJob> {
    super::create_scheduled_job(ctx.inner(), input).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_scheduled_job(
    id: String,
    input: UpdateScheduledJobInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<ScheduledJob> {
    super::update_scheduled_job(ctx.inner(), &id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_scheduled_job(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::delete_scheduled_job(ctx.inner(), &id).await
}

#[tauri::command]
#[specta::specta]
pub async fn run_scheduled_job_now(id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<ScheduledJobRunResult> {
    super::run_scheduled_job_now(ctx.inner(), &id).await
}
