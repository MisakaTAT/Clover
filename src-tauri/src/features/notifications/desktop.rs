use std::sync::{LazyLock, RwLock};

use serde_json::Value;
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

use super::{AlertBody, AlertFailure, alert_heading, with_subject};

macro_rules! catalog {
    ($name:literal) => {
        LazyLock::new(|| {
            serde_json::from_str(include_str!(concat!(
                "../../../../src/app/i18n/locales/",
                $name,
                ".json"
            )))
            .expect("bundled locale must be valid JSON")
        })
    };
}

static EN: LazyLock<Value> = catalog!("en");
static ZH_CN: LazyLock<Value> = catalog!("zh-CN");
static JA: LazyLock<Value> = catalog!("ja");
static LOCALE: RwLock<&LazyLock<Value>> = RwLock::new(&EN);

pub(crate) fn set_locale(locale: &str) {
    let catalog = match locale {
        "zh-CN" => &ZH_CN,
        "ja" => &JA,
        _ => &EN,
    };
    *LOCALE.write().unwrap_or_else(|error| error.into_inner()) = catalog;
}

fn interpolate<'a>(template: &str, parameter: impl Fn(&str) -> Option<&'a str>) -> Option<String> {
    let mut result = String::new();
    let mut rest = template;
    while let Some((before, after)) = rest.split_once("{{") {
        let (key, tail) = after.split_once("}}")?;
        result.push_str(before);
        result.push_str(parameter(key)?);
        rest = tail;
    }
    result.push_str(rest);
    Some(result)
}

fn error_message<'a>(catalog: &Value, code: &str, parameter: impl Fn(&str) -> Option<&'a str>) -> String {
    code.split('.')
        .try_fold(&catalog["backend"]["errors"], |value, segment| value.get(segment))
        .and_then(|entry| entry.get("message"))
        .and_then(Value::as_str)
        .filter(|message| !message.trim().is_empty())
        .and_then(|message| interpolate(message, parameter))
        .unwrap_or_else(|| code.to_owned())
}

fn notification_text(catalog: &Value, event: &str, title: &str, body: &AlertBody) -> (String, String) {
    let AlertBody::Failure { name, failure } = body else {
        return (title.to_owned(), body.provider_message());
    };
    let title = catalog["ui"]["automation"][event].as_str().unwrap_or(title);
    let message = match failure {
        AlertFailure::Error { code, params } => error_message(catalog, code, |key| {
            // Docker's raw endpoint can contain credentials. Keep it out of system notifications.
            params.get(key).filter(|_| key != "raw").map(String::as_str)
        }),
        AlertFailure::Batch { failed, total, reasons } => {
            let reasons = reasons
                .iter()
                .map(|(code, count)| format!("{} × {count}", error_message(catalog, code, |_| None)))
                .collect::<Vec<_>>()
                .join(", ");
            let failed = failed.to_string();
            let total = total.to_string();
            let summary = catalog["backend"]["notifications"]["batch_failed"]
                .as_str()
                .and_then(|text| {
                    interpolate(text, |key| match key {
                        "failed" => Some(failed.as_str()),
                        "total" => Some(total.as_str()),
                        _ => None,
                    })
                });
            with_subject(summary.as_deref(), reasons)
        }
    };
    (title.to_owned(), with_subject(name.as_deref(), message))
}

pub(super) fn show(
    app: &AppHandle,
    event: &str,
    title: &str,
    body: &AlertBody,
    env_id: Option<&str>,
    env_name: Option<&str>,
) -> tauri_plugin_notification::Result<()> {
    let catalog = *LOCALE.read().unwrap_or_else(|error| error.into_inner());
    let (title, message) = notification_text(catalog, event, title, body);
    app.notification()
        .builder()
        .title(alert_heading(&title, env_id, env_name))
        .body(message)
        .show()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::AppError;

    #[test]
    fn git_sync_notifications_use_the_app_language_and_error_parameters() {
        let error = AppError::timeout("ssh.connect_timeout")
            .param("host", "host")
            .param("port", 22)
            .with_detail("private detail");
        let body = AlertBody::Failure {
            name: Some("Web".into()),
            failure: error.into(),
        };
        for catalog in [&EN, &ZH_CN, &JA] {
            let (title, message) = notification_text(catalog, "git_sync_failed", "Git sync failed", &body);
            assert_eq!(title, catalog["ui"]["automation"]["git_sync_failed"]);
            assert!(message.starts_with("Web · "));
            assert!(message.contains("host:22"), "{message}");
            assert!(!message.contains("{{"));
            assert!(!message.contains("ssh.connect_timeout"));
            assert!(!message.contains("private detail"));
        }
        assert_eq!(body.provider_message(), "Web · ssh.connect_timeout");
    }

    #[test]
    fn scheduled_job_notifications_translate_grouped_failures_and_preserve_untranslated_codes() {
        let body = AlertBody::Failure {
            name: Some("Nightly".into()),
            failure: AlertFailure::Batch {
                failed: 3,
                total: 4,
                reasons: [("ssh.auth_incomplete".into(), 2), ("unregistered".into(), 1)].into(),
            },
        };
        let (_, message) = notification_text(&ZH_CN, "scheduled_job_failed", "Scheduled job failed", &body);
        assert_eq!(
            message,
            "Nightly · 共 4 项，失败 3 项 · 认证未完成 × 2, unregistered × 1"
        );
        assert_eq!(
            body.provider_message(),
            "Nightly · 3 of 4 failed · ssh.auth_incomplete × 2, unregistered × 1"
        );
        assert_eq!(
            error_message(&ZH_CN, "ssh.connect_timeout", |_| None),
            "ssh.connect_timeout"
        );
    }
}
