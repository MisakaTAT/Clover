use log::{LevelFilter, Metadata};
use serde::{Deserialize, Serialize};
use tauri_plugin_log::{
    Builder, Target, TargetKind,
    fern::colors::{Color, ColoredLevelConfig},
};

pub const DEFAULT_LOG_LEVEL: LevelFilter = LevelFilter::Info;
pub const DEFAULT_DEPENDENCY_LOG_LEVEL: LevelFilter = LevelFilter::Warn;

/// Log target prefix shared by every log record emitted by this app; anything
/// else comes from a dependency.
const APP_LOG_TARGET_PREFIX: &str = env!("CARGO_CRATE_NAME");

pub fn builder(console: TargetKind, file: TargetKind) -> Builder {
    let colors = ColoredLevelConfig::default()
        .info(Color::Green)
        .debug(Color::Blue)
        .trace(Color::Cyan);

    // fern passes the formatted message to each target. Only the level differs.
    Builder::new()
        .format(|out, message, record| {
            let now = chrono::Local::now();
            out.finish(format_args!(
                "[{}][{}] {message}",
                now.format("%Y-%m-%d %H:%M:%S"),
                record.target()
            ));
        })
        .targets([
            Target::new(console).format(move |out, message, record| {
                out.finish(format_args!("[{}]{message}", colors.color(record.level())));
            }),
            Target::new(file).format(|out, message, record| {
                out.finish(format_args!("[{}]{message}", record.level()));
            }),
        ])
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct AppSettings {
    pub log_level: Option<String>,
    pub dependency_log_level: Option<String>,
}

pub fn resolve_level_filter(level: Option<&str>, fallback: LevelFilter) -> LevelFilter {
    level.and_then(log_level_filter).unwrap_or(fallback)
}

pub fn log_record_enabled(metadata: &Metadata, app: u8, dependency: u8) -> bool {
    metadata.level() as u8
        <= if is_app_target(metadata.target()) {
            app
        } else {
            dependency
        }
}

fn is_app_target(target: &str) -> bool {
    target == APP_LOG_TARGET_PREFIX
        || target
            .strip_prefix(APP_LOG_TARGET_PREFIX)
            .is_some_and(|rest| rest.starts_with("::"))
}

fn log_level_filter(level: &str) -> Option<LevelFilter> {
    match level.trim().to_ascii_lowercase().as_str() {
        "off" => Some(LevelFilter::Off),
        "error" => Some(LevelFilter::Error),
        "warn" | "warning" => Some(LevelFilter::Warn),
        "info" => Some(LevelFilter::Info),
        "debug" => Some(LevelFilter::Debug),
        "trace" => Some(LevelFilter::Trace),
        _ => None,
    }
}

pub fn log_level_name(level: LevelFilter) -> &'static str {
    match level {
        LevelFilter::Off => "off",
        LevelFilter::Error => "error",
        LevelFilter::Warn => "warn",
        LevelFilter::Info => "info",
        LevelFilter::Debug => "debug",
        LevelFilter::Trace => "trace",
    }
}

#[cfg(test)]
mod tests {
    use log::Level;

    use super::*;

    #[test]
    fn formats_once_and_colors_only_the_console_level() {
        let capture = || {
            let (tx, rx) = std::sync::mpsc::channel::<String>();
            (
                TargetKind::Dispatch(tauri_plugin_log::fern::Dispatch::new().chain(tx)),
                rx,
            )
        };
        let (console, stdout) = capture();
        let (file, lines) = capture();
        let app = tauri::test::mock_app();
        let (_, _, logger) = builder(console, file)
            .level(LevelFilter::Trace)
            .split(app.handle())
            .unwrap();
        for (level, color) in [
            (Level::Info, 32),
            (Level::Warn, 33),
            (Level::Error, 31),
            (Level::Debug, 34),
            (Level::Trace, 36),
        ] {
            logger.log(
                &log::Record::builder()
                    .level(level)
                    .target("module")
                    .args(format_args!("hello"))
                    .build(),
            );
            let line = lines.try_recv().unwrap();
            let body = line.trim_end().strip_prefix(&format!("[{level}]")).unwrap();
            let timestamp = body.strip_suffix("[module] hello").unwrap();
            chrono::NaiveDateTime::parse_from_str(timestamp, "[%Y-%m-%d %H:%M:%S]").unwrap();
            assert_eq!(
                stdout.try_recv().unwrap().trim_end(),
                format!("[\x1b[{color}m{level}\x1b[0m]{body}")
            );
        }
    }

    #[test]
    fn normalizes_log_levels() {
        let normalize_log_level = |value: Option<&str>, default| log_level_name(resolve_level_filter(value, default));
        assert_eq!(normalize_log_level(Some("debug"), DEFAULT_LOG_LEVEL), "debug");
        assert_eq!(normalize_log_level(Some("WARNING"), DEFAULT_LOG_LEVEL), "warn");
        assert_eq!(normalize_log_level(Some("unknown"), DEFAULT_LOG_LEVEL), "info");
        assert_eq!(normalize_log_level(None, DEFAULT_LOG_LEVEL), "info");
        assert_eq!(normalize_log_level(None, DEFAULT_DEPENDENCY_LOG_LEVEL), "warn");
    }

    #[test]
    fn app_targets_are_told_apart_from_dependencies() {
        assert!(is_app_target("clover_lib"));
        assert!(is_app_target("clover_lib::docker::transport"));
        assert!(!is_app_target("russh::client"));
        assert!(!is_app_target("bollard::read"));
        assert!(!is_app_target("clover_libextra::thing"));
    }

    #[test]
    fn filter_applies_each_level_to_its_own_targets() {
        let enabled = |target: &str, level: Level| {
            log_record_enabled(
                &Metadata::builder().level(level).target(target).build(),
                LevelFilter::Debug as u8,
                LevelFilter::Warn as u8,
            )
        };

        assert!(enabled("clover_lib::docker::transport", Level::Debug));
        assert!(!enabled("clover_lib::docker::transport", Level::Trace));
        assert!(!enabled("russh::client", Level::Debug));
        assert!(enabled("russh::client", Level::Warn));
    }

    #[test]
    fn updating_one_level_preserves_the_other() {
        let raw = r#"{"log_level":"debug","dependency_log_level":"error"}"#;
        let mut settings: AppSettings = serde_json::from_str(raw).unwrap();
        settings.dependency_log_level = Some(log_level_name(LevelFilter::Trace).to_string());

        let round_tripped: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert_eq!(round_tripped.log_level.as_deref(), Some("debug"));
        assert_eq!(round_tripped.dependency_log_level.as_deref(), Some("trace"));
    }
}
