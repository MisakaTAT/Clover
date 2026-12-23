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
pub async fn export_image(
    export_id: String,
    env_id: String,
    image_id: String,
    directory: String,
    file_name: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::export_image(ctx.inner(), export_id, env_id, image_id, directory, file_name).await
}

#[tauri::command]
#[specta::specta]
pub async fn import_image(
    import_id: String,
    env_id: String,
    file_path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::import_image(ctx.inner(), import_id, env_id, file_path).await
}

#[tauri::command]
#[specta::specta]
pub async fn start_image_pull(
    env_id: String,
    image: String,
    output: tauri::ipc::Channel<crate::events::PullFrame>,
    platform: Option<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    super::start_image_pull(ctx.inner(), env_id, image, output, platform).await
}

#[tauri::command]
#[specta::specta]
pub async fn cancel_image_pull(stream_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::cancel_image_pull(ctx.inner(), stream_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn tag_image(env_id: String, input: ImageTagInput, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::tag_image(ctx.inner(), env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn push_image(env_id: String, image: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::push_image(ctx.inner(), env_id, image).await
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
