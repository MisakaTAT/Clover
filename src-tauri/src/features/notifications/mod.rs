pub(crate) mod commands;
#[cfg(desktop)]
mod desktop;
mod repository;
pub(crate) mod types;
use super::{
    activity, docker_events,
    network_settings::{self, ProxyScope},
};
use crate::config::app_settings::{self, DesktopSettings};
#[cfg(desktop)]
use crate::state::AppEvents;
use crate::{AppError, AppResult, AppState, crypto, events::DockerEvent, features::notifications::types::*};
#[cfg(desktop)]
pub(crate) use desktop::set_locale as set_desktop_locale;
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::{Arc, LazyLock},
    time::Duration,
};
use tokio::sync::Semaphore;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_PENDING_DELIVERIES: usize = 64;
const MAX_CONCURRENT_SENDS: usize = 8;
static SEND_SLOTS: Semaphore = Semaphore::const_new(MAX_CONCURRENT_SENDS);
static DELIVERY_SLOTS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(MAX_PENDING_DELIVERIES)));

pub(crate) const EVENTS: &[&str] = &[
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
pub(super) fn validate_channel(name: &str, provider: &str, events: &[String], endpoint: Option<&str>) -> AppResult<()> {
    if name.trim().is_empty() || events.iter().any(|v| !EVENTS.contains(&v.as_str())) {
        return Err(invalid());
    }
    if !matches!(
        provider,
        "webhook" | "slack" | "discord" | "feishu" | "dingtalk" | "wecom" | "apprise"
    ) {
        return Err(invalid());
    }
    if let Some(raw) = endpoint {
        let url = reqwest::Url::parse(raw).map_err(|_| invalid())?;
        if !matches!(url.scheme(), "http" | "https") || !url.has_host() {
            return Err(invalid());
        }
    }
    Ok(())
}

async fn save(
    ctx: &AppState,
    id: Option<&str>,
    input: UpdateNotificationChannelInput,
) -> AppResult<NotificationChannelSummary> {
    let endpoint = input.endpoint.as_deref().map(str::trim).filter(|s| !s.is_empty());
    validate_channel(&input.name, &input.provider, &input.events, endpoint)?;
    let endpoint = endpoint
        .map(|s| crypto::encrypt_string(&ctx.secrets.master_key()?, s))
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

fn alert_heading(title: &str, env_id: Option<&str>, env_name: Option<&str>) -> String {
    match env_name.filter(|name| !name.is_empty()).or(env_id) {
        Some(name) => format!("[{name}] {title}"),
        None => title.to_owned(),
    }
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
    let text = format!("{}\n{message}", alert_heading(title, env_id, env_name));
    Ok(match provider {
        "webhook" => {
            json!({"event_type":event_type,"title":title,"message":message,"environment_id":env_id,"severity":severity})
        }
        "slack" => json!({"text":text}),
        "discord" => json!({"content":text,"allowed_mentions":{"parse":[]}}),
        "feishu" => json!({"msg_type":"text","content":{"text":text}}),
        "dingtalk" | "wecom" => json!({"msgtype":"text","text":{"content":text}}),
        "apprise" => {
            json!({"title":title,"body":alert_heading(message, env_id, env_name),"type":severity})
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
    let client = ctx
        .runtime
        .notification_http_client(async {
            let builder = reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .redirect(reqwest::redirect::Policy::none());
            network_settings::http_client(ctx, ProxyScope::Notifications, builder)
                .await?
                .build()
                .map_err(|error| AppError::internal("http.client_init_failed").with_source(error))
        })
        .await?;
    let response = client.post(endpoint).json(&payload).send().await.map_err(|error| {
        let detail = if error.is_timeout() {
            "Notification request timed out"
        } else if error.is_connect() {
            "Could not connect to the notification service"
        } else {
            "Notification request failed before receiving a response"
        };
        failed().with_detail(detail)
    })?;
    if !response.status().is_success() {
        return Err(failed().with_detail(format!("Notification service returned HTTP {}", response.status())));
    }
    if matches!(target.provider.as_str(), "feishu" | "dingtalk" | "wecom") {
        let body = response
            .json::<Value>()
            .await
            .map_err(|_| failed().with_detail("Notification service returned an invalid response"))?;
        let code = body
            .get("code")
            .or_else(|| body.get("errcode"))
            .or_else(|| body.get("StatusCode"))
            .and_then(Value::as_i64);
        if code != Some(0) {
            let detail = code
                .map(|code| format!("Notification service rejected the message (code {code})"))
                .unwrap_or_else(|| "Notification service response did not include a success code".into());
            return Err(failed().with_detail(detail));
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

fn container_dedupe_key(event_type: &str, env_id: &str, actor_id: &str, fallback_message: &str) -> String {
    if actor_id.is_empty() {
        format!("{event_type}:{env_id}:{fallback_message}")
    } else {
        format!("{event_type}:{env_id}:{actor_id}")
    }
}

#[derive(Clone)]
pub(super) enum AlertFailure {
    Error {
        code: String,
        params: BTreeMap<String, String>,
    },
    Batch {
        failed: usize,
        total: u64,
        reasons: BTreeMap<String, usize>,
    },
}

impl From<AppError> for AlertFailure {
    fn from(error: AppError) -> Self {
        Self::Error {
            code: error.code,
            params: error.params,
        }
    }
}

pub(super) enum AlertBody {
    Text(String),
    Failure {
        name: Option<String>,
        failure: AlertFailure,
    },
}

fn with_subject(subject: Option<&str>, message: String) -> String {
    match subject {
        Some(name) => format!("{name} · {message}"),
        None => message,
    }
}

impl AlertBody {
    fn provider_message(&self) -> String {
        match self {
            Self::Text(message) => message.clone(),
            Self::Failure { name, failure } => {
                let message = match failure {
                    AlertFailure::Error { code, .. } => code.clone(),
                    AlertFailure::Batch { failed, total, reasons } => {
                        let reasons = reasons
                            .iter()
                            .map(|(code, count)| format!("{code} × {count}"))
                            .collect::<Vec<_>>()
                            .join(", ");
                        format!("{failed} of {total} failed · {reasons}")
                    }
                };
                with_subject(name.as_deref(), message)
            }
        }
    }
}

/// Enqueue delivery so provider latency and outages never delay the originating operation.
pub(super) fn dispatch_alert(
    ctx: &AppState,
    event_type: &str,
    title: &str,
    body: AlertBody,
    env_id: Option<&str>,
    severity: &str,
) {
    let key = dedupe_key(event_type, title, &body.provider_message(), env_id, severity);
    dispatch_alert_with_key(ctx, event_type, title, body, env_id, severity, &key);
}

fn desktop_subscribed(settings: &DesktopSettings, event: &str) -> bool {
    settings.desktop_notifications && settings.desktop_notification_events.iter().any(|e| e == event)
}

fn dispatch_alert_with_key(
    ctx: &AppState,
    event_type: &str,
    title: &str,
    body: AlertBody,
    env_id: Option<&str>,
    severity: &str,
    key: &str,
) {
    let slot = match ctx.runtime.claim_notification(key, || {
        DELIVERY_SLOTS
            .clone()
            .try_acquire_owned()
            .map_err(|_| AppError::unavailable("notifications.queue_full"))
    }) {
        Ok(Some(slot)) => slot,
        Ok(None) => return,
        Err(error) => {
            // Record one warning per environment and event class during an overload burst.
            let warning = format!("overflow:{event_type}:{}", env_id.unwrap_or("global"));
            if let Ok(Some(())) = ctx.runtime.claim_notification(&warning, || Ok(())) {
                log::warn!(
                    "notification queue full; event={event_type} env_id={}",
                    env_id.unwrap_or("none")
                );
                let ctx = ctx.clone();
                let env = env_id.map(str::to_owned);
                tokio::spawn(async move {
                    activity::audit::<()>(&ctx, env.as_deref(), "notification_channel", None, "send", &Err(error))
                        .await;
                });
            }
            return;
        }
    };
    let ctx = ctx.clone();
    let (event, title, env, severity) = (
        event_type.to_owned(),
        title.to_owned(),
        env_id.map(str::to_owned),
        severity.to_owned(),
    );
    tokio::spawn(async move {
        let _slot = slot;
        let targets = repository::subscribed(&ctx.db, &event).await.unwrap_or_else(|error| {
            log::warn!(
                "could not read notification subscriptions; event={event} code={}",
                error.code
            );
            Vec::new()
        });
        let notify_desktop = desktop_subscribed(&app_settings::desktop_settings(), &event);
        if !notify_desktop && targets.is_empty() {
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
        #[cfg(desktop)]
        if notify_desktop {
            let app = match &ctx.events {
                AppEvents::Tauri(app) => Some(app),
                #[cfg(test)]
                AppEvents::Mock(_) => None,
            };
            if let Some(app) = app
                && let Err(error) = desktop::show(app, &event, &title, &body, env.as_deref(), env_name.as_deref())
            {
                log::debug!("could not show desktop notification; event={event}: {error}");
            }
        }
        let msg = body.provider_message();
        stream::iter(targets)
            .for_each_concurrent(MAX_CONCURRENT_SENDS, |target| async {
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
                    // Multiple events share the same delivery budget, even across environments.
                    let _permit = SEND_SLOTS.acquire().await.expect("static notification semaphore");
                    send(&ctx, &target, payload).await
                }
                .await;
                if let Err(err) = &result {
                    log::warn!(
                        "notification delivery failed; target_id={} event={} env_id={} code={}",
                        target.id,
                        event,
                        env.as_deref().unwrap_or("none"),
                        err.code
                    );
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

async fn refresh_streams(ctx: &Arc<AppState>, settings: &DesktopSettings) -> AppResult<()> {
    let ids = if desktop_subscribed(settings, "container_exit") || desktop_subscribed(settings, "container_unhealthy") {
        crate::db::environments::list(&ctx.db)
            .await?
            .into_iter()
            .map(|row| row.id)
            .collect()
    } else {
        repository::watched_environments(&ctx.db).await?
    };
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
            && let Err(e) = docker_events::subscribe(ctx, id.clone(), None).await
        {
            log::warn!("failed to subscribe alert stream; env_id={id} code={}", e.code)
        }
    }
    Ok(())
}

pub(super) fn notify_container_event(ctx: &AppState, environment_id: &str, event: &DockerEvent) {
    if let Some((kind, title)) = classify(event) {
        let detail = event.detail.trim();
        let message = if detail.is_empty() {
            format!("{} ({})", event.actor_name, event.actor_id)
        } else {
            format!("{} ({}) {}", event.actor_name, event.actor_id, detail)
        };
        // Docker emits `oom` followed milliseconds later by `die (exit=137)` for the same container.
        // Keying by actor_id preserves concurrent crashes of distinct containers while coalescing
        // the follow-up die event into the OOM alert.
        let key = container_dedupe_key(kind, environment_id, &event.actor_id, &message);
        dispatch_alert_with_key(
            ctx,
            kind,
            title,
            AlertBody::Text(message),
            Some(environment_id),
            "error",
            &key,
        );
    }
}

pub fn spawn_alert_watcher(ctx: Arc<AppState>) {
    let mut desktop = app_settings::watch_desktop_settings();
    tokio::spawn(async move {
        while !ctx.db.is_closed() {
            let settings = desktop.borrow_and_update().clone();
            if let Err(e) = refresh_streams(&ctx, &settings).await {
                log::warn!("failed to refresh alert subscriptions; code={}", e.code)
            }
            tokio::select! {
                _ = ctx.db.close_event() => break,
                _ = desktop.changed() => {},
                _ = tokio::time::sleep(Duration::from_secs(15)) => {},
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn desktop_watchers_release_unsubscribed_environments_and_keep_webhooks() -> AppResult<()> {
        use crate::features::environments::{
            create_environment,
            types::{EnvironmentConnection, EnvironmentInput},
            update_environment,
        };

        let dir = tempfile::tempdir().unwrap();
        let ctx = Arc::new(AppState::for_test(dir.path(), [0; 32]).await?);
        let env = create_environment(
            &ctx,
            EnvironmentInput {
                name: "Local".into(),
                group_name: None,
                tags: vec![],
                connection: EnvironmentConnection::Local {
                    socket_path: Some(dir.path().join("missing.sock").display().to_string()),
                },
            },
        )
        .await?;
        let watching = || {
            ctx.runtime
                .event_streams
                .read()
                .unwrap()
                .get(&env.id)
                .is_some_and(|s| s.watcher)
        };
        let mut settings = DesktopSettings::default();
        refresh_streams(&ctx, &settings).await?;
        assert!(!watching());
        settings.desktop_notifications = true;
        settings
            .desktop_notification_events
            .retain(|event| !event.starts_with("container_"));
        assert!(desktop_subscribed(&settings, "git_sync_failed"));
        assert!(!desktop_subscribed(&settings, "container_exit"));
        refresh_streams(&ctx, &settings).await?;
        assert!(!watching());
        for event in ["container_exit", "container_unhealthy"] {
            settings.desktop_notification_events.push(event.into());
            refresh_streams(&ctx, &settings).await?;
            assert!(watching());
            settings.desktop_notification_events.pop();
            refresh_streams(&ctx, &settings).await?;
            assert!(!watching());
        }

        let channel = create_notification_channel(
            &ctx,
            CreateNotificationChannelInput {
                name: "Alerts".into(),
                provider: "webhook".into(),
                endpoint: "https://example.org/alerts".into(),
                events: vec!["container_exit".into()],
                enabled: true,
            },
        )
        .await?;
        refresh_streams(&ctx, &settings).await?;
        assert!(watching());
        settings.desktop_notifications = false;
        refresh_streams(&ctx, &settings).await?;
        assert!(watching());
        let edit = |connection| EnvironmentInput {
            name: "Renamed".into(),
            group_name: None,
            tags: vec![],
            connection,
        };
        update_environment(&ctx, &env.id, edit(env.connection.clone())).await?;
        assert!(watching());
        let replacement = EnvironmentConnection::Local {
            socket_path: Some(dir.path().join("replacement.sock").display().to_string()),
        };
        update_environment(&ctx, &env.id, edit(replacement)).await?;
        assert!(!watching());
        refresh_streams(&ctx, &settings).await?;
        assert!(watching());
        delete_notification_channel(&ctx, &channel.id).await?;
        refresh_streams(&ctx, &settings).await?;
        assert!(!watching());
        ctx.db.close().await;
        Ok(())
    }

    #[test]
    fn desktop_heading_uses_the_environment_id_when_the_name_is_empty() {
        assert_eq!(alert_heading("Title", Some("prod"), Some("")), "[prod] Title");
        assert_eq!(alert_heading("Title", None, Some("")), "Title");
        assert_eq!(alert_heading("Title", Some("prod"), Some("Web")), "[Web] Title");
    }

    #[test]
    fn duplicates_skip_admission_and_rejected_notifications_can_retry() {
        let registry = crate::runtime::RuntimeRegistry::default();
        let slots = Semaphore::new(1);
        let claim = |key| {
            registry.claim_notification(key, || {
                slots
                    .try_acquire()
                    .map_err(|_| AppError::unavailable("notifications.queue_full"))
            })
        };
        let first = claim("first").unwrap().unwrap();
        assert!(claim("first").unwrap().is_none());
        assert_eq!(claim("second").unwrap_err().code, "notifications.queue_full");
        drop(first);
        assert!(claim("second").unwrap().is_some());
    }

    #[test]
    fn concurrent_container_exits_only_coalesce_identical_alerts() {
        let registry = crate::runtime::RuntimeRegistry::default();
        let claim = |message| {
            let key = dedupe_key("container_exit", "Container exited", message, Some("prod"), "error");
            registry.claim_notification(&key, || Ok(())).unwrap().is_some()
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
    fn oom_coalesces_followup_die_for_same_container_without_dropping_other_containers() {
        let registry = crate::runtime::RuntimeRegistry::default();
        let oom_key = container_dedupe_key("container_exit", "prod", "cid-1", "web (cid-1)");
        let die_same_key = container_dedupe_key("container_exit", "prod", "cid-1", "web (cid-1) exit=137");
        let die_other_key = container_dedupe_key("container_exit", "prod", "cid-2", "worker (cid-2) exit=1");
        assert!(registry.claim_notification(&oom_key, || Ok(())).unwrap().is_some());
        assert!(registry.claim_notification(&die_same_key, || Ok(())).unwrap().is_none());
        assert!(
            registry
                .claim_notification(&die_other_key, || Ok(()))
                .unwrap()
                .is_some()
        );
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
