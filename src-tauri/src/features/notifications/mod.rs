pub(crate) mod commands;
mod repository;
pub(crate) mod types;
use super::{
    activity, docker_events,
    network_settings::{self, ProxyScope},
};
use crate::{AppError, AppResult, AppState, crypto, events::DockerEvent, features::notifications::types::*};
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use std::{
    sync::{Arc, LazyLock},
    time::Duration,
};
use tokio::sync::Semaphore;

const MAX_PENDING_DELIVERIES: usize = 64;
static DELIVERY_SLOTS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(MAX_PENDING_DELIVERIES)));

const EVENTS: &[&str] = &[
    "container_exit",
    "container_unhealthy",
    "image_update",
    "git_sync_failed",
    "scheduled_job_failed",
    "safe_pull_blocked",
];
fn invalid() -> AppError {
    AppError::validation("notifications.invalid")
}
fn failed() -> AppError {
    AppError::unavailable("notifications.delivery_failed")
}

pub async fn list_notification_channels(ctx: &AppState) -> AppResult<Vec<NotificationChannelSummary>> {
    repository::list(&ctx.db).await
}

pub async fn create_notification_channel(
    ctx: &AppState,
    input: CreateNotificationChannelInput,
) -> AppResult<NotificationChannelSummary> {
    save(
        ctx,
        None,
        UpdateNotificationChannelInput {
            name: input.name,
            provider: input.provider,
            endpoint: Some(input.endpoint),
            events: input.events,
            enabled: input.enabled,
        },
    )
    .await
}
pub async fn update_notification_channel(
    ctx: &AppState,
    id: &str,
    input: UpdateNotificationChannelInput,
) -> AppResult<NotificationChannelSummary> {
    save(ctx, Some(id), input).await
}
async fn save(
    ctx: &AppState,
    id: Option<&str>,
    input: UpdateNotificationChannelInput,
) -> AppResult<NotificationChannelSummary> {
    let name = input.name.trim();
    if name.is_empty() || input.events.iter().any(|v| !EVENTS.contains(&v.as_str())) {
        return Err(invalid());
    }
    if !matches!(
        input.provider.as_str(),
        "webhook" | "slack" | "discord" | "feishu" | "dingtalk" | "wecom" | "apprise"
    ) {
        return Err(invalid());
    }
    let endpoint = input
        .endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            let url = reqwest::Url::parse(s).map_err(|_| invalid())?;
            if !matches!(url.scheme(), "http" | "https") || !url.has_host() {
                return Err(invalid());
            }
            crypto::encrypt_string(&ctx.secrets.master_key()?, s)
        })
        .transpose()?;
    let action = if id.is_some() { "update" } else { "create" };
    let row = repository::save(&ctx.db, id, &input, endpoint).await?;
    activity::record(ctx, None, "notification_channel", Some(&row.id), action, true, None).await;
    Ok(row)
}
pub async fn delete_notification_channel(ctx: &AppState, id: &str) -> AppResult<()> {
    repository::delete(&ctx.db, id).await?;
    activity::record(ctx, None, "notification_channel", Some(id), "delete", true, None).await;
    Ok(())
}

pub fn format_payload(
    provider: &str,
    event_type: &str,
    title: &str,
    message: &str,
    env_id: Option<&str>,
    env_name: Option<&str>,
    severity: &str,
) -> AppResult<Value> {
    let environment = env_name.or(env_id);
    let text = match environment {
        Some(env) => format!("[{env}] {title}\n{message}"),
        None => format!("{title}\n{message}"),
    };
    Ok(match provider {
        "webhook" => {
            json!({"event_type":event_type,"title":title,"message":message,"environment_id":env_id,"severity":severity})
        }
        "slack" => json!({"text":text}),
        "discord" => json!({"content":text,"allowed_mentions":{"parse":[]}}),
        "feishu" => json!({"msg_type":"text","content":{"text":text}}),
        "dingtalk" | "wecom" => json!({"msgtype":"text","text":{"content":text}}),
        "apprise" => {
            json!({"title":title,"body":environment.map_or_else(||message.to_owned(),|env|format!("[{env}] {message}")),"type":severity})
        }
        _ => return Err(invalid()),
    })
}

#[derive(sqlx::FromRow)]
struct Target {
    id: String,
    provider: String,
    endpoint_enc: String,
}

async fn send(ctx: &AppState, target: &Target, payload: Value) -> AppResult<()> {
    let endpoint = crypto::decrypt_string(&ctx.secrets.master_key()?, &target.endpoint_enc)?;
    let builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none());
    let client = network_settings::http_client(ctx, ProxyScope::Notifications, builder)
        .await?
        .build()
        .map_err(|error| AppError::internal("http.client_init_failed").with_source(error))?;
    let response = client
        .post(endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|_| failed())?;
    if !response.status().is_success() {
        return Err(failed());
    }
    if matches!(target.provider.as_str(), "feishu" | "dingtalk" | "wecom") {
        let body = response.json::<Value>().await.map_err(|_| failed())?;
        if body
            .get("code")
            .or_else(|| body.get("errcode"))
            .or_else(|| body.get("StatusCode"))
            .and_then(Value::as_i64)
            != Some(0)
        {
            return Err(failed());
        }
    }
    Ok(())
}

pub async fn test_notification_channel(ctx: &AppState, id: &str) -> AppResult<()> {
    let target = repository::target(&ctx.db, id).await?;
    let payload = format_payload(
        &target.provider,
        "test",
        "Clover",
        "Test notification",
        None,
        None,
        "info",
    )?;
    let result = send(ctx, &target, payload).await;
    activity::audit(ctx, None, "notification_channel", Some(id), "test", &result).await;
    result
}

fn dedupe_key(event_type: &str, title: &str, message: &str, env_id: Option<&str>, severity: &str) -> String {
    format!(
        "{event_type}:{}:{severity}:{title}:{message}",
        env_id.unwrap_or("global")
    )
}

/// Enqueue delivery so provider latency and outages never delay the originating operation.
pub fn dispatch_alert(
    ctx: &AppState,
    event_type: &str,
    title: &str,
    message: &str,
    env_id: Option<&str>,
    severity: &str,
) {
    let key = dedupe_key(event_type, title, message, env_id, severity);
    if !ctx.runtime.claim_notification(&key) {
        log::debug!("Coalescing duplicate notification event={event_type}");
        return;
    }
    let Some(slot) = DELIVERY_SLOTS.clone().try_acquire_owned().ok() else {
        log::warn!("Notification queue is full, dropping event={event_type}");
        return;
    };
    let ctx = ctx.clone();
    let (event, title, msg, env, severity) = (
        event_type.to_owned(),
        title.to_owned(),
        message.to_owned(),
        env_id.map(str::to_owned),
        severity.to_owned(),
    );
    tokio::spawn(async move {
        let _slot = slot;
        let targets = repository::subscribed(&ctx.db, &event).await;
        let Ok(targets) = targets else {
            log::warn!("Could not read notification subscriptions");
            return;
        };
        if targets.is_empty() {
            return;
        }
        let env_name = match env.as_deref() {
            Some(id) => crate::db::environments::get(&ctx.db, id)
                .await
                .ok()
                .flatten()
                .map(|row| row.name),
            None => None,
        };
        stream::iter(targets)
            .for_each_concurrent(8, |target| async {
                let target = target;
                let result = async {
                    let payload = format_payload(
                        &target.provider,
                        &event,
                        &title,
                        &msg,
                        env.as_deref(),
                        env_name.as_deref(),
                        &severity,
                    )?;
                    send(&ctx, &target, payload).await
                }
                .await;
                if let Err(err) = &result {
                    log::warn!("Notification {} failed: {}", target.id, err.code);
                    activity::audit(
                        &ctx,
                        env.as_deref(),
                        "notification_channel",
                        Some(&target.id),
                        "send",
                        &result,
                    )
                    .await;
                }
            })
            .await;
    });
}

fn classify(e: &DockerEvent) -> Option<(&'static str, &'static str)> {
    if e.event_type != "container" {
        return None;
    }
    if e.action == "oom" {
        Some(("container_exit", "Container OOM killed"))
    } else if e.action == "die"
        && e.detail
            .split(',')
            .filter_map(|s| s.trim().strip_prefix("exit="))
            .any(|s| s.parse::<i32>().is_ok_and(|n| n != 0))
    {
        Some(("container_exit", "Container exited"))
    } else if e.action.starts_with("health_status")
        && (e.action.contains("unhealthy") || e.detail.contains("unhealthy"))
    {
        Some(("container_unhealthy", "Container unhealthy"))
    } else {
        None
    }
}

async fn refresh_streams(ctx: &Arc<AppState>) -> AppResult<()> {
    let ids = repository::watched_environments(&ctx.db).await?;
    let old: Vec<_> = ctx
        .runtime
        .event_streams
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .filter(|(_, s)| s.watcher)
        .map(|(id, _)| id.clone())
        .collect();
    for id in &old {
        if !ids.contains(id) {
            docker_events::release(ctx, id, docker_events::Consumer::Watcher)
        }
    }
    for id in ids {
        if !old.contains(&id)
            && let Err(e) = docker_events::subscribe(ctx, id, None).await
        {
            log::warn!("Alert stream: {}", e.code)
        }
    }
    Ok(())
}

pub(super) fn notify_container_event(ctx: &AppState, environment_id: &str, event: &DockerEvent) {
    if let Some((kind, title)) = classify(event) {
        dispatch_alert(
            ctx,
            kind,
            title,
            &format!("{} ({}) {}", event.actor_name, event.actor_id, event.detail),
            Some(environment_id),
            "error",
        );
    }
}

pub fn spawn_alert_watcher(ctx: Arc<AppState>) {
    tokio::spawn(async move {
        while !ctx.db.is_closed() {
            if let Err(e) = refresh_streams(&ctx).await {
                log::warn!("Alert subscriptions: {}", e.code)
            }
            tokio::time::sleep(Duration::from_secs(15)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_container_exits_only_coalesce_identical_alerts() {
        let registry = crate::runtime::RuntimeRegistry::default();
        let claim = |message| {
            let key = dedupe_key("container_exit", "Container exited", message, Some("prod"), "error");
            registry.claim_notification(&key)
        };
        std::thread::scope(|scope| {
            let first = scope.spawn(|| claim("web (abc) exit=1"));
            let second = scope.spawn(|| claim("worker (def) exit=1"));
            assert!(first.join().unwrap());
            assert!(second.join().unwrap());
        });
        assert!(!claim("web (abc) exit=1"));
    }

    #[test]
    fn oom_uses_container_exit_subscription_without_an_exit_code() {
        let mut event = DockerEvent {
            event_type: "container".into(),
            action: "oom".into(),
            event_id: String::new(),
            event_type_label: String::new(),
            action_tone: String::new(),
            actor_id: String::new(),
            actor_name: String::new(),
            actor_image: String::new(),
            scope: String::new(),
            time: String::new(),
            detail: String::new(),
            attributes: vec![],
        };
        assert_eq!(classify(&event), Some(("container_exit", "Container OOM killed")));
        event.event_type = "network".into();
        assert_eq!(classify(&event), None);
    }

    #[test]
    fn provider_payloads() {
        for (provider, expected) in [
            (
                "webhook",
                json!({"event_type":"image_update","title":"T","message":"M","environment_id":"env-id","severity":"info"}),
            ),
            ("slack", json!({"text":"[E] T\nM"})),
            ("discord", json!({"content":"[E] T\nM","allowed_mentions":{"parse":[]}})),
            ("feishu", json!({"msg_type":"text","content":{"text":"[E] T\nM"}})),
            ("dingtalk", json!({"msgtype":"text","text":{"content":"[E] T\nM"}})),
            ("wecom", json!({"msgtype":"text","text":{"content":"[E] T\nM"}})),
            ("apprise", json!({"title":"T","body":"[E] M","type":"info"})),
        ] {
            assert_eq!(
                format_payload(provider, "image_update", "T", "M", Some("env-id"), Some("E"), "info").unwrap(),
                expected,
                "{provider}"
            );
        }
        assert_eq!(
            format_payload("slack", "image_update", "T", "M", Some("env-id"), None, "info").unwrap(),
            json!({"text":"[env-id] T\nM"})
        );
    }
}
