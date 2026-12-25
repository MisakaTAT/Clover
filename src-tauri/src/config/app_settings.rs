use std::{
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU8, Ordering},
    },
};

use log::{LevelFilter, Metadata};
use tauri::{AppHandle, Manager};
use tempfile::NamedTempFile;

use crate::config::logging::{
    self, AppSettings, DEFAULT_DEPENDENCY_LOG_LEVEL, DEFAULT_LOG_LEVEL, log_level_name, resolve_level_filter,
};
use crate::{AppError, AppResult};

const APP_SETTINGS_FILE: &str = "app-settings.json";
static SETTINGS_WRITE: Mutex<()> = Mutex::new(());
static APP_LOG_LEVEL: AtomicU8 = AtomicU8::new(DEFAULT_LOG_LEVEL as u8);
static DEPENDENCY_LOG_LEVEL: AtomicU8 = AtomicU8::new(DEFAULT_DEPENDENCY_LOG_LEVEL as u8);

/// Seeds the live log levels from disk before the logger is built.
pub fn init_log_levels(identifier: &str) {
    let Some(dir) = dirs::data_dir() else { return };
    let mut settings = match read_settings(&dir.join(identifier)) {
        Ok(settings) => settings,
        Err(error) => {
            eprintln!("Could not load log levels: {error}");
            return;
        }
    };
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
        let mut settings = read_settings(&settings_dir(app)?)?;
        let (level, default, _) = self.fields(&mut settings);
        Ok(log_level_name(resolve_level_filter(level.as_deref(), default)).into())
    }

    pub fn update(self, app: &AppHandle, level: &str) -> AppResult<String> {
        let dir = settings_dir(app)?;
        let _guard = SETTINGS_WRITE.lock().unwrap_or_else(|e| e.into_inner());
        let mut settings = read_settings(&dir)?;
        let (field, default, slot) = self.fields(&mut settings);
        let filter = resolve_level_filter(Some(level), default);
        let normalized = log_level_name(filter);
        *field = Some(normalized.into());
        write_settings(&dir, &settings)?;
        slot.store(filter as u8, Ordering::Relaxed);
        Ok(normalized.into())
    }
}

fn read_settings(dir: &Path) -> AppResult<AppSettings> {
    match std::fs::read(dir.join(APP_SETTINGS_FILE)) {
        Ok(raw) => serde_json::from_slice(&raw).map_err(|e| AppError::internal("settings.parse_failed").with_source(e)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(AppSettings::default()),
        Err(e) => Err(AppError::internal("settings.read_failed").with_source(e)),
    }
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
