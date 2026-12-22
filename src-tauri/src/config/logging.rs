use log::{LevelFilter, Metadata};
use serde::{Deserialize, Serialize};
pub const DEFAULT_LOG_LEVEL: &str = "info";
pub const DEFAULT_DEPENDENCY_LOG_LEVEL: &str = "warn";

/// Log target prefix shared by every log record emitted by this app; anything
/// else comes from a dependency.
const APP_LOG_TARGET_PREFIX: &str = env!("CARGO_CRATE_NAME");

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct AppSettings {
    pub log_level: Option<String>,
    pub dependency_log_level: Option<String>,
}

pub fn normalize_log_level(level: Option<&str>, fallback: &'static str) -> &'static str {
    level.and_then(log_level_filter).map(log_level_name).unwrap_or(fallback)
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
    fn normalizes_log_levels() {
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
        settings.dependency_log_level =
            Some(normalize_log_level(Some("trace"), DEFAULT_DEPENDENCY_LOG_LEVEL).to_string());

        let round_tripped: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert_eq!(round_tripped.log_level.as_deref(), Some("debug"));
        assert_eq!(round_tripped.dependency_log_level.as_deref(), Some("trace"));
    }
}
