use crate::AppState;
use font_kit::source::SystemSource;
use log::{debug, info};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

use super::daemon_types::{DaemonSettings, DaemonUpdate};
use super::dashboard_types::{DashboardSummary, DockerDiskDetails, DockerDiskUsage, HostDiskUsage, HostMetrics};
use super::info_types::DockerEngineInfo;
use crate::config::app_settings::{self, DesktopSettings, LogTarget};
use crate::features;
use crate::{AppError, AppResult};

#[tauri::command]
pub async fn list_system_fonts() -> AppResult<Vec<String>> {
    tokio::task::spawn_blocking(|| {
        debug!(target: "clover_lib::features::system", "listing system fonts");
        let source = SystemSource::new();
        let mut fonts = if cfg!(target_os = "linux") {
            source.all_fonts().map(|handles| {
                handles
                    .into_iter()
                    .filter_map(|handle| handle.load().ok())
                    .filter(|font| font.is_monospace())
                    .map(|font| font.family_name())
                    .collect()
            })
        } else {
            source.all_families()
        }
        .map_err(|e| AppError::internal("system.fonts_list_failed").with_source(e))?;
        fonts.sort_unstable();
        fonts.dedup();
        info!(target: "clover_lib::features::system", "listed system fonts; count={}", fonts.len());
        Ok(fonts)
    })
    .await?
}

#[tauri::command]
pub async fn check_docker_access(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerEngineInfo> {
    super::check_docker_access(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_docker_info(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerEngineInfo> {
    super::get_docker_info(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_docker_daemon_settings(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DaemonSettings> {
    super::get_docker_daemon_settings(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn update_docker_daemon_settings(
    env_id: String,
    params: DaemonUpdate,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::update_docker_daemon_settings(ctx.inner(), &env_id, &params).await
}

#[tauri::command]
pub async fn restart_docker_daemon(
    env_id: String,
    sudo_password: Option<String>,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    super::restart_docker_daemon(ctx.inner(), &env_id, sudo_password.as_deref()).await
}

#[tauri::command]
pub fn open_devtools(app: AppHandle) -> AppResult<()> {
    let webview = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::not_found("app.main_window_missing"))?;

    webview.open_devtools();
    Ok(())
}

#[tauri::command]
pub fn restart_app(app: AppHandle) -> AppResult<()> {
    crate::tray::prepare_exit();
    app.request_restart();
    Ok(())
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
    channel: super::app_update::UpdateChannel,
    auto_download: bool,
) -> AppResult<Option<super::app_update::AppUpdate>> {
    super::app_update::check(&app, ctx.inner(), channel, auto_download).await
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
    channel: super::app_update::UpdateChannel,
    version: String,
    progress: tauri::ipc::Channel<super::app_update::UpdateProgress>,
) -> AppResult<super::app_update::InstallOutcome> {
    ctx.runtime
        .updates
        .install(&app, ctx.inner(), channel, &version, progress)
        .await
}

#[tauri::command]
pub async fn cancel_app_update(app: AppHandle, ctx: State<'_, Arc<AppState>>, background: bool) -> AppResult<()> {
    ctx.runtime.updates.cancel(&app, background).await
}

#[tauri::command]
pub fn update_tray_locale(app: AppHandle, locale: String) {
    if let Err(error) = crate::tray::update_tray_locale(&app, &locale) {
        log::warn!("Could not update tray menu language: {error}");
    }
}

#[tauri::command]
pub fn update_window_theme(app: AppHandle, theme: String) {
    let target = match theme.as_str() {
        "dark" => Some(tauri::Theme::Dark),
        "light" => Some(tauri::Theme::Light),
        _ => None,
    };
    if let Some(window) = app.get_webview_window("main")
        && let Err(error) = window.set_theme(target)
    {
        log::warn!("Could not update window theme: {error}");
    }
}

#[tauri::command]
pub fn get_desktop_settings() -> DesktopSettings {
    app_settings::desktop_settings()
}

#[tauri::command]
pub fn update_desktop_settings(app: AppHandle, settings: DesktopSettings) -> AppResult<DesktopSettings> {
    app_settings::update_desktop_settings(&app, settings)
}

#[tauri::command]
pub fn get_log_level(app: AppHandle) -> AppResult<String> {
    LogTarget::App.get(&app)
}

#[tauri::command]
pub fn update_log_level(app: AppHandle, level: String) -> AppResult<String> {
    LogTarget::App.update(&app, &level)
}

#[tauri::command]
pub fn get_dependency_log_level(app: AppHandle) -> AppResult<String> {
    LogTarget::Dependency.get(&app)
}

#[tauri::command]
pub fn update_dependency_log_level(app: AppHandle, level: String) -> AppResult<String> {
    LogTarget::Dependency.update(&app, &level)
}

#[tauri::command]
pub async fn get_dashboard_summary(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DashboardSummary> {
    super::get_dashboard_summary(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_host_metrics(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Option<HostMetrics>> {
    super::get_host_metrics(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_host_disk_usage(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<Option<HostDiskUsage>> {
    super::get_host_disk_usage(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_docker_disk_usage(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerDiskUsage> {
    super::get_docker_disk_usage(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_docker_disk_details(env_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<DockerDiskDetails> {
    super::disk_usage::get_docker_disk_details(ctx.inner(), &env_id).await
}

#[tauri::command]
pub async fn get_topology_graph(
    env_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<crate::features::topology::types::TopologyGraph> {
    features::topology::get_topology_graph(ctx.inner(), &env_id).await
}
