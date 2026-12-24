mod bindings;
mod config;
mod crypto;
mod db;
mod docker;
mod error;
mod events;
mod features;
mod keyring_provider;
mod runtime;
mod scripts;
mod ssh;
mod state;
mod transport;
mod utils;

#[cfg(test)]
mod tests;

use error::{AppError, AppErrorKind, AppResult};
use state::AppState;

use crate::features::port_forward;
use keyring_provider::KeyringSecretProvider;
use log::{LevelFilter, error, info, warn};
use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
pub fn run() {
    let specta_builder = bindings::bindings();

    #[cfg(debug_assertions)]
    if let Err(error) = bindings::write_bindings(&specta_builder) {
        eprintln!("导出 Tauri Specta TypeScript 绑定失败: {error}");
    }

    let invoke_handler = specta_builder.invoke_handler();

    config::app_settings::init_log_levels();

    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir {
                        file_name: Some(env!("CARGO_PKG_NAME").into()),
                    }),
                ])
                .level(LevelFilter::Trace)
                .filter(config::app_settings::log_record_enabled)
                .rotation_strategy(RotationStrategy::KeepSome(10))
                .max_file_size(10_000_000)
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(invoke_handler)
        .setup(move |app| {
            specta_builder.mount_events(app)?;
            let data_dir = app.path().app_data_dir()?;
            let state = tauri::async_runtime::block_on(async {
                let ctx = AppState::init(
                    data_dir,
                    Arc::new(KeyringSecretProvider),
                    state::AppEvents::Tauri(app.handle().clone()),
                )
                .await?;
                features::environments::ensure_default_local_environment(&ctx).await?;
                AppResult::Ok(Arc::new(ctx))
            })?;
            app.manage(state.clone());
            tauri::async_runtime::spawn(async move {
                crate::features::notifications::spawn_alert_watcher(state.clone());
                crate::features::scheduler::spawn_scheduler(state.clone());
                port_forward::spawn_speed_sampler(state.clone());
                port_forward::restore(&state).await;
            });
            match app.path().app_log_dir() {
                Ok(log_dir) => info!(target: "clover_lib::app", "app log directory: {}", log_dir.display()),
                Err(error) => warn!(
                    target: "clover_lib::app",
                    "failed to resolve app log directory: {}",
                    error
                ),
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| {
            error!(target: "clover_lib::app", "app run failed: {}", error);
            eprintln!("运行应用时出错: {error}");
        });
}
