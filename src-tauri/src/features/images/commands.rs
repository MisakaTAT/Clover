use crate::AppState;
use std::sync::Arc;
use tauri::State;

use super::types::{Image, ImageLayer, ImageTagInput, ImageUpdateCheckResult};
use crate::AppResult;
use crate::features::cleanup::CleanupResult;

#[tauri::command]
#[specta::specta]
pub async fn list_images(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<Image>> {
    super::list_images(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn inspect_image(env_id: String, image_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<String> {
    super::inspect_image(ctx.inner(), env_id, image_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_image_history(
    env_id: String,
    image_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ImageLayer>> {
    super::get_image_history(ctx.inner(), env_id, image_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn remove_image(
    env_id: String,
    image_id: String,
    force: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::remove_image(ctx.inner(), env_id, image_id, force).await
}

#[tauri::command]
#[specta::specta]
pub async fn prune_dangling_images(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_dangling_images(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn prune_unused_images(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_unused_images(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn prune_builder_cache(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<CleanupResult> {
    super::prune_builder_cache(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn start_image_task(
    env_id: String,
    operation: super::types::ImageOperation,
    output: tauri::ipc::Channel<crate::events::ImageTaskFrame>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::task::start(ctx.inner(), env_id, operation, output).await
}

#[tauri::command]
#[specta::specta]
pub async fn cancel_image_task(stream_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::task::cancel(ctx.inner(), &stream_id)
}

#[tauri::command]
#[specta::specta]
pub async fn tag_image(env_id: String, input: ImageTagInput, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::tag_image(ctx.inner(), env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn check_image_updates(
    env_id: String,
    images: Vec<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ImageUpdateCheckResult>> {
    super::check_image_updates(ctx.inner(), env_id, images).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_cached_image_updates(
    env_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ImageUpdateCheckResult>> {
    super::get_cached_image_updates(ctx.inner(), env_id).await
}
