use crate::AppState;
use font_kit::source::SystemSource;
use log::{debug, info};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

use super::daemon_types::{DaemonSettings, DaemonUpdate};
use super::dashboard_types::{DashboardSummary, DockerDiskDetails, DockerDiskUsage, HostDiskUsage, HostMetrics};
use super::info_types::DockerEngineInfo;
use crate::config::app_settings;
use crate::features;
use crate::{AppError, AppResult};

#[tauri::command]
#[specta::specta]
pub async fn list_system_fonts() -> AppResult<Vec<String>> {
    debug!(target: "clover_lib::features::system", "listing system fonts");
    let source = SystemSource::new();
    let mut fonts = source
        .all_families()
        .map_err(|e| AppError::internal("system.fonts_list_failed").with_source(e))?;
    fonts.sort_unstable();
    fonts.dedup();
    info!(target: "clover_lib::features::system", "listed system fonts; count={}", fonts.len());
    Ok(fonts)
}

#[tauri::command]
#[specta::specta]
pub async fn check_docker_access(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerEngineInfo> {
    super::check_docker_access(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_docker_info(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerEngineInfo> {
    super::get_docker_info(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_docker_daemon_settings(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DaemonSettings> {
    super::get_docker_daemon_settings(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_docker_daemon_settings(
    env_id: String,
    params: DaemonUpdate,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::update_docker_daemon_settings(ctx.inner(), env_id, params).await
}

#[tauri::command]
#[specta::specta]
pub async fn restart_docker_daemon(
    env_id: String,
    sudo_password: Option<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::restart_docker_daemon(ctx.inner(), env_id, sudo_password).await
}

#[tauri::command]
#[specta::specta]
pub async fn open_devtools(app: AppHandle) -> AppResult<()> {
    let webview = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::not_found("app.main_window_missing"))?;

    webview.open_devtools();
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn check_app_update(
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
    channel: super::app_update::UpdateChannel,
    auto_download: bool,
) -> AppResult<Option<super::app_update::AppUpdate>> {
    super::app_update::check(&app, ctx.runtime.clone(), channel, auto_download).await
}

#[tauri::command]
#[specta::specta]
pub async fn install_app_update(
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
    channel: super::app_update::UpdateChannel,
    version: String,
    progress: tauri::ipc::Channel<super::app_update::UpdateProgress>,
) -> AppResult<super::app_update::InstallOutcome> {
    ctx.runtime.updates.install(&app, channel, &version, progress).await
}

#[tauri::command]
#[specta::specta]
pub async fn cancel_app_update(app: AppHandle, ctx: State<'_, Arc<AppState>>, background: bool) -> AppResult<()> {
    ctx.runtime.updates.cancel(&app, background).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_log_level(app: AppHandle) -> AppResult<String> {
    app_settings::get_log_level(&app)
}

#[tauri::command]
#[specta::specta]
pub async fn update_log_level(app: AppHandle, level: String) -> AppResult<String> {
    app_settings::update_log_level(&app, level)
}

#[tauri::command]
#[specta::specta]
pub async fn get_dependency_log_level(app: AppHandle) -> AppResult<String> {
    app_settings::get_dependency_log_level(&app)
}

#[tauri::command]
#[specta::specta]
pub async fn update_dependency_log_level(app: AppHandle, level: String) -> AppResult<String> {
    app_settings::update_dependency_log_level(&app, level)
}

#[tauri::command]
#[specta::specta]
pub async fn get_dashboard_summary(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DashboardSummary> {
    super::get_dashboard_summary(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_host_metrics(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Option<HostMetrics>> {
    super::get_host_metrics(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_host_disk_usage(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Option<HostDiskUsage>> {
    super::get_host_disk_usage(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_docker_disk_usage(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerDiskUsage> {
    super::get_docker_disk_usage(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_docker_disk_details(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerDiskDetails> {
    super::disk_usage::get_docker_disk_details(ctx.inner(), env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_topology_graph(
    env_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<crate::features::topology::types::TopologyGraph> {
    features::topology::get_topology_graph(ctx.inner(), env_id).await
}
