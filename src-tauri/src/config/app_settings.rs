use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};

use crate::config::logging::{
    self, AppSettings, DEFAULT_DEPENDENCY_LOG_LEVEL, DEFAULT_LOG_LEVEL, log_level_name, normalize_log_level,
    resolve_level_filter,
};
use log::{LevelFilter, Metadata};
use tauri::{AppHandle, Manager};

use crate::{AppError, AppResult};
use std::path::Path;
use tempfile::NamedTempFile;

const APP_SETTINGS_FILE: &str = "app-settings.json";
/// Live log levels, read by the logger filter on every record so level changes
/// apply without restarting the app.
static APP_LOG_LEVEL: AtomicU8 = AtomicU8::new(LevelFilter::Info as u8);
static DEPENDENCY_LOG_LEVEL: AtomicU8 = AtomicU8::new(LevelFilter::Warn as u8);

/// Seeds the live log levels from disk before the logger is built.
pub fn init_log_levels() {
    let settings = startup_settings_path()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<AppSettings>(&raw).ok())
        .unwrap_or_default();

    store_level(
        &APP_LOG_LEVEL,
        resolve_level_filter(settings.log_level.as_deref(), LevelFilter::Info),
    );
    store_level(
        &DEPENDENCY_LOG_LEVEL,
        resolve_level_filter(settings.dependency_log_level.as_deref(), LevelFilter::Warn),
    );
}

/// Logger filter: app records follow the app level, everything else follows the
/// dependency level. Both are read live, so changes need no restart.
pub fn log_record_enabled(metadata: &Metadata) -> bool {
    logging::log_record_enabled(
        metadata,
        APP_LOG_LEVEL.load(Ordering::Relaxed),
        DEPENDENCY_LOG_LEVEL.load(Ordering::Relaxed),
    )
}

pub fn get_log_level(app: &AppHandle) -> AppResult<String> {
    let settings = read_settings(app)?;
    Ok(normalize_log_level(settings.log_level.as_deref(), DEFAULT_LOG_LEVEL).to_string())
}

pub fn update_log_level(app: &AppHandle, level: String) -> AppResult<String> {
    let filter = resolve_level_filter(Some(&level), LevelFilter::Info);
    let normalized = log_level_name(filter);
    let mut settings = read_settings(app)?;
    settings.log_level = Some(normalized.to_string());
    write_settings(app, &settings)?;
    store_level(&APP_LOG_LEVEL, filter);
    Ok(normalized.to_string())
}

pub fn get_dependency_log_level(app: &AppHandle) -> AppResult<String> {
    let settings = read_settings(app)?;
    Ok(normalize_log_level(settings.dependency_log_level.as_deref(), DEFAULT_DEPENDENCY_LOG_LEVEL).to_string())
}

pub fn update_dependency_log_level(app: &AppHandle, level: String) -> AppResult<String> {
    let filter = resolve_level_filter(Some(&level), LevelFilter::Warn);
    let normalized = log_level_name(filter);
    let mut settings = read_settings(app)?;
    settings.dependency_log_level = Some(normalized.to_string());
    write_settings(app, &settings)?;
    store_level(&DEPENDENCY_LOG_LEVEL, filter);
    Ok(normalized.to_string())
}

fn read_settings(app: &AppHandle) -> AppResult<AppSettings> {
    let path = settings_path(app)?;
    if !path.exists() {
        return Ok(AppSettings::default());
    }

    let raw = std::fs::read_to_string(path).map_err(|e| AppError::internal("settings.read_failed").with_source(e))?;
    serde_json::from_str(&raw).map_err(|e| AppError::internal("settings.parse_failed").with_source(e))
}

fn atomic_write(path: &Path, contents: &[u8]) -> AppResult<()> {
    let dir = path.parent().unwrap_or(path);
    std::fs::create_dir_all(dir).map_err(|e| AppError::internal("config.data_dir_create_failed").with_source(e))?;

    let mut temp =
        NamedTempFile::new_in(dir).map_err(|e| AppError::internal("config.tempfile_create_failed").with_source(e))?;
    use std::io::Write;
    temp.write_all(contents)
        .map_err(|e| AppError::internal("config.tempfile_write_failed").with_source(e))?;
    temp.as_file_mut()
        .sync_all()
        .map_err(|e| AppError::internal("config.tempfile_sync_failed").with_source(e))?;
    temp.persist(path)
        .map_err(|e| AppError::internal("config.file_replace_failed").with_source(e.error))?;

    if let Ok(dir_file) = std::fs::File::open(dir) {
        let _ = dir_file.sync_all();
    }

    Ok(())
}

fn write_settings(app: &AppHandle, settings: &AppSettings) -> AppResult<()> {
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| AppError::internal("settings.serialize_failed").with_source(e))?;
    atomic_write(&settings_path(app)?, json.as_bytes())
        .map_err(|e| AppError::internal("settings.write_failed").with_detail(e.detail.unwrap_or(e.code)))
}

fn settings_path(app: &AppHandle) -> AppResult<PathBuf> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::internal("config.data_dir_unavailable").with_source(e))?;
    Ok(data_dir.join(APP_SETTINGS_FILE))
}

fn startup_settings_path() -> Option<PathBuf> {
    dirs::data_dir().map(|dir| dir.join(super::APP_IDENTIFIER).join(APP_SETTINGS_FILE))
}

fn store_level(slot: &AtomicU8, level: LevelFilter) {
    slot.store(level as u8, Ordering::Relaxed);
}
