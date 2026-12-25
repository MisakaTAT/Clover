use std::{
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        LazyLock, Mutex,
        atomic::{AtomicU8, Ordering},
    },
};

use log::{LevelFilter, Metadata};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tempfile::NamedTempFile;
use tokio::sync::watch;

use crate::config::logging::{
    self, DEFAULT_DEPENDENCY_LOG_LEVEL, DEFAULT_LOG_LEVEL, log_level_name, resolve_level_filter,
};
use crate::{AppError, AppResult};

const APP_SETTINGS_FILE: &str = "app-settings.json";
static SETTINGS_WRITE: Mutex<()> = Mutex::new(());
static APP_LOG_LEVEL: AtomicU8 = AtomicU8::new(DEFAULT_LOG_LEVEL as u8);
static DEPENDENCY_LOG_LEVEL: AtomicU8 = AtomicU8::new(DEFAULT_DEPENDENCY_LOG_LEVEL as u8);

static DESKTOP: LazyLock<watch::Sender<DesktopSettings>> =
    LazyLock::new(|| watch::Sender::new(DesktopSettings::default()));

#[derive(Default, Deserialize, Serialize)]
struct AppSettings {
    #[serde(flatten)]
    logging: logging::AppSettings,
    #[serde(flatten)]
    desktop: DesktopSettings,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(default)]
pub struct DesktopSettings {
    pub close_to_tray: bool,
    pub desktop_notifications: bool,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            desktop_notifications: true,
        }
    }
}

pub fn desktop_settings() -> DesktopSettings {
    *DESKTOP.borrow()
}

pub fn watch_desktop_settings() -> watch::Receiver<DesktopSettings> {
    DESKTOP.subscribe()
}

pub fn update_desktop_settings(app: &AppHandle, desktop: DesktopSettings) -> AppResult<DesktopSettings> {
    let dir = settings_dir(app)?;
    let _guard = SETTINGS_WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let mut settings = load_settings(&dir, false)?;
    settings.desktop = desktop;
    write_settings(&dir, &settings)?;
    DESKTOP.send_replace(desktop);
    Ok(desktop)
}

/// Only the primary instance migrates the file, before the settings commands run.
pub fn init(dir: &Path) {
    match load_settings(dir, true) {
        Ok(settings) => apply(settings),
        Err(error) => log::warn!("Could not load app settings: {error}"),
    }
}

pub(crate) fn snapshot(dir: &Path) -> AppResult<serde_json::Value> {
    Ok(serde_json::to_value(load_settings(dir, false)?)?)
}

pub(crate) fn restore(dir: &Path, prefs: serde_json::Value) -> AppResult<()> {
    let settings = serde_json::from_value(prefs)
        .map_err(|error| AppError::internal("settings.parse_failed").with_source(error))?;
    let _guard = SETTINGS_WRITE.lock().unwrap_or_else(|e| e.into_inner());
    write_settings(dir, &settings)?;
    apply(settings);
    Ok(())
}

fn apply(mut settings: AppSettings) {
    DESKTOP.send_replace(settings.desktop);
    for target in [LogTarget::App, LogTarget::Dependency] {
        let (level, default, slot) = target.fields(&mut settings);
        slot.store(resolve_level_filter(level.as_deref(), default) as u8, Ordering::Relaxed);
    }
}

pub fn log_record_enabled(metadata: &Metadata) -> bool {
    logging::log_record_enabled(
        metadata,
        APP_LOG_LEVEL.load(Ordering::Relaxed),
        DEPENDENCY_LOG_LEVEL.load(Ordering::Relaxed),
    )
}

pub enum LogTarget {
    App,
    Dependency,
}

impl LogTarget {
    fn fields(self, settings: &mut AppSettings) -> (&mut Option<String>, LevelFilter, &'static AtomicU8) {
        let settings = &mut settings.logging;
        match self {
            Self::App => (&mut settings.log_level, DEFAULT_LOG_LEVEL, &APP_LOG_LEVEL),
            Self::Dependency => (
                &mut settings.dependency_log_level,
                DEFAULT_DEPENDENCY_LOG_LEVEL,
                &DEPENDENCY_LOG_LEVEL,
            ),
        }
    }

    pub fn get(self, app: &AppHandle) -> AppResult<String> {
        let mut settings = load_settings(&settings_dir(app)?, false)?;
        let (level, default, _) = self.fields(&mut settings);
        Ok(log_level_name(resolve_level_filter(level.as_deref(), default)).into())
    }

    pub fn update(self, app: &AppHandle, level: &str) -> AppResult<String> {
        let dir = settings_dir(app)?;
        let _guard = SETTINGS_WRITE.lock().unwrap_or_else(|e| e.into_inner());
        let mut settings = load_settings(&dir, false)?;
        let (field, default, slot) = self.fields(&mut settings);
        let filter = resolve_level_filter(Some(level), default);
        let normalized = log_level_name(filter);
        *field = Some(normalized.into());
        write_settings(&dir, &settings)?;
        slot.store(filter as u8, Ordering::Relaxed);
        Ok(normalized.into())
    }
}

fn load_settings(dir: &Path, migrate: bool) -> AppResult<AppSettings> {
    let path = dir.join(APP_SETTINGS_FILE);
    let raw = match std::fs::read(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(AppSettings::default()),
        Err(error) => return Err(AppError::internal("settings.read_failed").with_source(error)),
    };
    let invalid = |error| AppError::internal("settings.parse_failed").with_source(error);
    let stored: serde_json::Value = serde_json::from_slice(&raw).map_err(invalid)?;
    let settings = AppSettings::deserialize(&stored).map_err(invalid)?;
    if migrate
        && stored != serde_json::to_value(&settings)?
        && let Err(error) = write_settings(dir, &settings)
    {
        log::warn!("Could not migrate app settings: {error}");
    }
    Ok(settings)
}

fn atomic_write(dir: &Path, contents: &[u8]) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let mut temp = NamedTempFile::new_in(dir)?;
    temp.write_all(contents)?;
    temp.as_file().sync_all()?;
    temp.persist(dir.join(APP_SETTINGS_FILE))?;
    #[cfg(unix)]
    if let Err(e) = std::fs::File::open(dir).and_then(|file| file.sync_all()) {
        log::warn!("Could not sync settings directory: {e}");
    }
    Ok(())
}

fn write_settings(dir: &Path, settings: &AppSettings) -> AppResult<()> {
    let json = serde_json::to_vec_pretty(settings)
        .map_err(|e| AppError::internal("settings.serialize_failed").with_source(e))?;
    atomic_write(dir, &json).map_err(|e| AppError::internal("settings.write_failed").with_source(e))
}

fn settings_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map_err(|e| AppError::internal("config.data_dir_unavailable").with_source(e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_settings_preserve_legacy_log_levels_and_default_each_missing_field() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        assert_eq!(load_settings(dir, true).unwrap().desktop, DesktopSettings::default());
        assert!(!dir.join(APP_SETTINGS_FILE).exists());
        atomic_write(dir, br#"{"log_level":"debug","dependency_log_level":"error"}"#).unwrap();
        let mut settings = load_settings(dir, false).unwrap();
        assert!(settings.desktop.close_to_tray && settings.desktop.desktop_notifications);
        settings.desktop.close_to_tray = false;
        write_settings(dir, &settings).unwrap();
        let mut settings = load_settings(dir, false).unwrap();
        assert_eq!(settings.logging.log_level.as_deref(), Some("debug"));
        assert_eq!(settings.logging.dependency_log_level.as_deref(), Some("error"));
        *LogTarget::App.fields(&mut settings).0 = Some("trace".into());
        write_settings(dir, &settings).unwrap();
        let json = serde_json::to_value(load_settings(dir, false).unwrap()).unwrap();
        assert_eq!(json["close_to_tray"], false);
        assert_eq!(json["desktop_notifications"], true);
        assert_eq!(json["log_level"], "trace");
        atomic_write(dir, br#"{"desktop_notifications":false}"#).unwrap();
        let desktop = load_settings(dir, false).unwrap().desktop;
        assert!(desktop.close_to_tray && !desktop.desktop_notifications);
    }

    #[test]
    fn load_settings_migrates_missing_and_removed_fields_to_the_current_schema() {
        let dir = tempfile::tempdir().unwrap();
        atomic_write(
            dir.path(),
            br#"{"log_level":"debug","desktop_notifications":false,"removed_setting":true}"#,
        )
        .unwrap();

        let settings = load_settings(dir.path(), true).unwrap();
        assert_eq!(settings.logging.log_level.as_deref(), Some("debug"));
        assert!(settings.desktop.close_to_tray);
        assert!(!settings.desktop.desktop_notifications);

        let migrated: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.path().join(APP_SETTINGS_FILE)).unwrap()).unwrap();
        assert_eq!(migrated["close_to_tray"], true);
        assert_eq!(migrated["desktop_notifications"], false);
        assert!(migrated.get("removed_setting").is_none());
    }

    #[test]
    fn migration_preserves_current_and_invalid_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(APP_SETTINGS_FILE);
        let current = serde_json::to_vec(&AppSettings::default()).unwrap();
        atomic_write(dir.path(), &current).unwrap();
        load_settings(dir.path(), true).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), current);
        atomic_write(dir.path(), b"{invalid").unwrap();
        assert!(load_settings(dir.path(), true).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"{invalid");
    }

    #[cfg(unix)]
    #[test]
    fn read_only_settings_still_apply_when_migration_cannot_write() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let original = br#"{"close_to_tray":false}"#;
        atomic_write(dir.path(), original).unwrap();
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o500)).unwrap();
        let settings = load_settings(dir.path(), true);
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(!settings.unwrap().desktop.close_to_tray);
    }
}
