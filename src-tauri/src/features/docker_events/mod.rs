pub(crate) mod commands;
use crate::AppState;
use std::sync::{Arc, RwLock};
use std::{collections::BTreeSet, time::Duration};

use bollard::models::EventMessage;
use futures_util::StreamExt;
use log::{debug, error, info, warn};
use tokio::sync::watch;

use crate::config::timeouts::{DOCKER_EVENT_RECONNECT_DELAYS_SECS, DOCKER_EVENT_REFRESH_BATCH_MS};
use crate::docker::client::map_bollard_error;
use crate::error::{AppError, AppResult};
use crate::events::{
    DockerEvent, DockerEventAttribute, DockerResource, DockerStreamError, DockerStreamPayload, DockerStreamRefresh,
    DockerStreamStatus, EventStreamStatus, EventSubscription,
};

use crate::runtime::{EventStreamHandle, lock_read, lock_write};
use crate::utils::formatting::format_unix_seconds_time;
use crate::utils::id::generate_id;

fn event_attributes(attrs: std::collections::HashMap<String, String>) -> Vec<DockerEventAttribute> {
    let mut attributes: Vec<_> = attrs
        .into_iter()
        .map(|(key, value)| DockerEventAttribute { key, value })
        .collect();
    attributes.sort_by(|a, b| a.key.cmp(&b.key));
    attributes
}

fn event_type_label(event_type: &str) -> &str {
    match event_type {
        "container" => "Container",
        "image" => "Image",
        "network" => "Network",
        "volume" => "Volume",
        "" => "Other",
        other => other,
    }
}

fn action_tone(action: &str) -> &'static str {
    if matches!(action, "start" | "create" | "pull" | "connect" | "mount") {
        return "success";
    }
    if matches!(
        action,
        "stop" | "die" | "kill" | "destroy" | "delete" | "remove" | "disconnect" | "unmount"
    ) {
        return "danger";
    }
    if matches!(
        action,
        "restart" | "pause" | "unpause" | "rename" | "update" | "tag" | "untag"
    ) {
        return "warning";
    }
    "muted"
}

fn build_detail(event_type: &str, action: &str, attrs: &[DockerEventAttribute]) -> String {
    let get = |key: &str| attrs.iter().find(|a| a.key == key).map(|a| a.value.as_str());
    let mut parts = Vec::new();
    if let Some(code) = get("exitCode") {
        parts.push(format!("exit={code}"));
    }
    if let Some(sig) = get("signal") {
        parts.push(format!("signal={sig}"));
    }
    if event_type == "network" {
        if let Some(driver) = get("type") {
            parts.push(format!("driver={driver}"));
        }
        if let Some(container) = get("container") {
            parts.push(format!("container={container:.12}"));
        }
    }
    if event_type == "volume"
        && let Some(driver) = get("driver")
    {
        parts.push(format!("driver={driver}"));
    }
    if action.starts_with("health_status")
        && let Some(status) = action
            .strip_prefix("health_status:")
            .map(str::trim)
            .or_else(|| get("health_status"))
    {
        parts.push(status.to_owned());
    }
    if parts.is_empty() {
        for attr in attrs.iter().filter(|a| !a.value.is_empty()).take(3) {
            parts.push(format!("{}={:.48}", attr.key, attr.value));
        }
    }
    parts.join(", ")
}

fn parse_docker_event(raw: EventMessage) -> DockerEvent {
    let action = raw.action.unwrap_or_default();
    let time = raw.time.unwrap_or(0);
    let actor = raw.actor.unwrap_or_default();
    let actor_id = actor.id.unwrap_or_default();
    let mut attrs = actor.attributes.unwrap_or_default();
    let event_type = raw.typ.map(|v| v.to_string()).unwrap_or_default();
    let actor_name = attrs.remove("name").unwrap_or_default();
    let actor_image = attrs.remove("image").unwrap_or_default();
    let attributes = event_attributes(attrs);
    let detail = build_detail(&event_type, &action, &attributes);
    DockerEvent {
        event_id: generate_id(),
        event_type_label: event_type_label(&event_type).to_string(),
        action_tone: action_tone(&action).to_string(),
        event_type,
        action,
        actor_id,
        actor_name,
        actor_image,
        scope: raw.scope.map(|v| v.to_string()).unwrap_or_default(),
        time: format_unix_seconds_time(time),
        detail,
        attributes,
    }
}

#[derive(Default)]
struct PendingRefresh(BTreeSet<DockerResource>);

impl PendingRefresh {
    fn record(&mut self, kind: &str, action: &str) -> Option<DockerResource> {
        use DockerResource::*;
        let resource = match kind {
            "container"
                if matches!(
                    action,
                    "create"
                        | "destroy"
                        | "start"
                        | "stop"
                        | "restart"
                        | "die"
                        | "pause"
                        | "unpause"
                        | "kill"
                        | "rename"
                        | "update"
                ) || action.starts_with("health_status") =>
            {
                Container
            }
            "image" if matches!(action, "delete" | "import" | "load" | "pull" | "push" | "tag" | "untag") => Image,
            "network" if matches!(action, "create" | "destroy" | "connect" | "disconnect" | "remove") => Network,
            "volume" if matches!(action, "create" | "destroy" | "mount" | "unmount") => Volume,
            _ => return None,
        };
        self.0.insert(resource);
        Some(resource)
    }

    fn flush(&mut self, events: &crate::state::AppEvents, id: &str) {
        if self.0.is_empty() {
            return;
        }
        events.emit(&DockerStreamRefresh {
            stream_id: id.into(),
            resources: std::mem::take(&mut self.0).into_iter().collect(),
        });
    }
}

enum StreamLoopExit {
    Stopped,
    Reconnect(Option<AppError>),
}

fn emit_stream_status(
    ctx: &AppState,
    stream_id: &str,
    status_slot: &Arc<RwLock<EventStreamStatus>>,
    status: EventStreamStatus,
) {
    if let Ok(mut current) = lock_write(status_slot, "docker_events.status_lock_failed") {
        *current = status;
    }
    ctx.events.emit(&DockerStreamStatus {
        stream_id: stream_id.to_string(),
        status,
    });
}

async fn run_event_stream_task(
    env_id: String,
    stream_id: String,
    status_slot: Arc<RwLock<EventStreamStatus>>,
    mut stop_rx: watch::Receiver<bool>,
    ctx: Arc<AppState>,
) {
    let mut attempt = 0usize;
    info!(target: "clover_lib::features::docker_events", "event stream task started; stream_id={} env_id={}", stream_id, env_id);

    loop {
        if ctx.db.is_closed() || stop_rx.has_changed().is_err() || *stop_rx.borrow() {
            info!(target: "clover_lib::features::docker_events", "event stream stopped before connect; stream_id={} env_id={}", stream_id, env_id);
            emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Stopped);
            return;
        }

        emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Connecting);

        let mut pending = PendingRefresh::default();
        let stream_result = async {
            let docker = match super::support::streaming_client(&ctx,&env_id).await {
                Ok(docker) => docker,
                Err(error) => {
                    warn!(
                        target: "clover_lib::features::docker_events",
                        "event stream open failed; stream_id={} env_id={} attempt={} code={} message={} detail={:?}",
                        stream_id,
                        env_id,
                        attempt + 1,
                        error.code,
                        error,
                        error.detail
                    );
                    return Ok::<StreamLoopExit, AppError>(StreamLoopExit::Reconnect(Some(
                        AppError::unavailable("docker.events_start_failed")
                            .with_detail(error.detail.unwrap_or(error.code))
                            .retryable(true),
                    )));
                }
            };
            let mut stream = docker.events(None::<bollard::query_parameters::EventsOptions>);
            emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Connected);
            info!(target: "clover_lib::features::docker_events", "event stream connected; stream_id={} env_id={}", stream_id, env_id);

            if attempt > 0 {
                use DockerResource::*;
                pending.0.extend([Container, Image, Network, Volume]);
                pending.flush(&ctx.events, &stream_id);
            }
            let period = Duration::from_millis(DOCKER_EVENT_REFRESH_BATCH_MS);
            let mut timer = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
            timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

            loop {
                tokio::select! {
                    _ = ctx.db.close_event() => return Ok(StreamLoopExit::Stopped),
                    changed = stop_rx.changed() => {
                        if changed.is_err() || *stop_rx.borrow() {
                            info!(target: "clover_lib::features::docker_events", "event stream stop requested; stream_id={} env_id={}", stream_id, env_id);
                            return Ok::<StreamLoopExit, AppError>(StreamLoopExit::Stopped);
                        }
                    }
                    _ = timer.tick() => pending.flush(&ctx.events, &stream_id),
                    item = stream.next() => {
                        match item {
                            Some(Ok(raw)) => {
                                let event = parse_docker_event(raw);
                                super::notifications::notify_container_event(&ctx, &env_id, &event);
                                if pending.record(&event.event_type, &event.action) == Some(DockerResource::Container) {
                                    ctx.runtime.invalidate_container_summaries(&env_id);
                                }
                                attempt = 0;
                                ctx.events.emit(&DockerStreamPayload {
                                    stream_id: stream_id.clone(),
                                    event,
                                });
                            }
                            Some(Err(error)) => {
                                let error = map_bollard_error(error);
                                warn!(
                                    target: "clover_lib::features::docker_events",
                                    "event stream interrupted; stream_id={} env_id={} code={} message={} detail={:?}",
                                    stream_id,
                                    env_id,
                                    error.code,
                                    error,
                                    error.detail
                                );
                                return Ok(StreamLoopExit::Reconnect(Some(error)));
                            }
                            None => {
                                warn!(target: "clover_lib::features::docker_events", "event stream closed by remote; stream_id={} env_id={}", stream_id, env_id);
                                return Ok(StreamLoopExit::Reconnect(None));
                            }
                        }
                    }
                }
            }
        }
        .await;

        pending.flush(&ctx.events, &stream_id);
        match stream_result {
            Ok(StreamLoopExit::Stopped) => {
                info!(target: "clover_lib::features::docker_events", "event stream stopped; stream_id={} env_id={}", stream_id, env_id);
                emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Stopped);
                return;
            }
            Ok(StreamLoopExit::Reconnect(error)) => {
                attempt += 1;
                if let Some(error) = error {
                    warn!(target: "clover_lib::features::docker_events", "event stream scheduling reconnect; stream_id={} env_id={} attempt={} code={} message={} detail={:?}", stream_id, env_id, attempt, error.code, error, error.detail);
                    ctx.events.emit(&DockerStreamError {
                        stream_id: stream_id.clone(),
                        error,
                    });
                } else {
                    warn!(target: "clover_lib::features::docker_events", "event stream scheduling reconnect after EOF; stream_id={} env_id={} attempt={}", stream_id, env_id, attempt);
                }
            }
            Err(error) => {
                error!(target: "clover_lib::features::docker_events", "event stream loop failed; stream_id={} env_id={} attempt={} code={} message={} detail={:?}", stream_id, env_id, attempt + 1, error.code, error, error.detail);
                ctx.events.emit(&DockerStreamError {
                    stream_id: stream_id.clone(),
                    error,
                });
                attempt += 1;
            }
        }

        emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Disconnected);
        debug!(target: "clover_lib::features::docker_events", "event stream waiting to reconnect; stream_id={} env_id={} delay_secs={}", stream_id, env_id, reconnect_delay(attempt).as_secs());
        let stopped = tokio::time::timeout(reconnect_delay(attempt), stop_rx.changed())
            .await
            .ok()
            .and_then(Result::ok)
            .is_some_and(|_| *stop_rx.borrow());
        if stopped {
            info!(target: "clover_lib::features::docker_events", "event stream stopped during reconnect wait; stream_id={} env_id={}", stream_id, env_id);
            emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Stopped);
            return;
        }
    }
}

fn reconnect_delay(attempt: usize) -> Duration {
    let secs = DOCKER_EVENT_RECONNECT_DELAYS_SECS
        .get(attempt)
        .copied()
        .unwrap_or_else(|| DOCKER_EVENT_RECONNECT_DELAYS_SECS.last().copied().unwrap_or(30));
    Duration::from_secs(secs)
}

pub async fn start_event_stream(ctx: &Arc<AppState>, env_id: String) -> AppResult<EventSubscription> {
    let subscription_id = generate_id();
    let stream_id = subscribe(ctx, env_id, Some(subscription_id.clone())).await?;
    Ok(EventSubscription {
        stream_id,
        subscription_id,
    })
}

pub(super) async fn subscribe(ctx: &Arc<AppState>, env_id: String, subscriber: Option<String>) -> AppResult<String> {
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    ctx.environment_context(&env_id).await?;
    let mut streams = lock_write(&ctx.runtime.event_streams, "docker_events.streams_lock_failed")?;
    if let Some(existing) = streams.get_mut(&env_id) {
        if let Some(id) = subscriber {
            let status = *lock_read(&existing.status, "docker_events.status_lock_failed")?;
            existing.subscribers.insert(id);
            ctx.events.emit(&DockerStreamStatus {
                stream_id: existing.stream_id.clone(),
                status,
            });
        } else {
            existing.watcher = true;
        }
        return Ok(existing.stream_id.clone());
    }
    let stream_id = generate_id();
    let (stop_tx, stop_rx) = watch::channel(false);
    let status = Arc::new(RwLock::new(EventStreamStatus::Connecting));

    let sid = stream_id.clone();
    let status_for_thread = status.clone();
    let state = ctx.clone();
    streams.insert(
        env_id.clone(),
        EventStreamHandle {
            watcher: subscriber.is_none(),
            subscribers: subscriber.into_iter().collect(),
            stream_id: stream_id.clone(),
            stop_tx,
            status,
        },
    );
    tokio::spawn(run_event_stream_task(
        env_id.clone(),
        sid,
        status_for_thread,
        stop_rx,
        state,
    ));
    info!(target: "clover_lib::features::docker_events", "event stream registered; env_id={} stream_id={}", env_id, stream_id);

    Ok(stream_id)
}

pub fn stop_event_stream(ctx: &AppState, env_id: &str, subscription_id: &str) -> AppResult<()> {
    release(ctx, env_id, Consumer::Subscription(subscription_id))
}

pub(super) enum Consumer<'a> {
    Subscription(&'a str),
    Watcher,
    All,
}

pub(super) fn release(ctx: &AppState, id: &str, consumer: Consumer<'_>) -> AppResult<()> {
    let mut streams = lock_write(&ctx.runtime.event_streams, "docker_events.streams_lock_failed")?;
    if let Some(h) = streams.get_mut(id) {
        match consumer {
            Consumer::Subscription(token) => {
                // The last workspace left this environment. An alert watcher may still use the stream.
                if h.subscribers.remove(token) && h.subscribers.is_empty() {
                    ctx.runtime.clear_metric_history(id);
                }
            }
            Consumer::Watcher => h.watcher = false,
            Consumer::All => {
                h.watcher = false;
                h.subscribers.clear();
            }
        }
        if !h.watcher && h.subscribers.is_empty() {
            let _ = h.stop_tx.send(true);
            streams.remove(id);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use bollard::models::{EventActor, EventMessage, EventMessageTypeEnum};
    use std::collections::HashMap;

    #[test]
    fn event_attributes_preserve_original_keys_and_values_in_sorted_order() {
        let attrs = HashMap::from([
            ("zeta".to_string(), "last".to_string()),
            ("alpha".to_string(), "first".to_string()),
            ("access_token".to_string(), "secret".to_string()),
            ("name".to_string(), "worker".to_string()),
            ("desktop.docker.binds".to_string(), "/src:/app".to_string()),
        ]);

        let parsed = parse_docker_event(EventMessage {
            typ: Some(EventMessageTypeEnum::SERVICE),
            action: Some("update".into()),
            actor: Some(EventActor {
                attributes: Some(attrs),
                ..Default::default()
            }),
            ..Default::default()
        });
        assert_eq!(parsed.actor_name, "worker");
        assert_eq!(parsed.event_type_label, "service");
        assert_eq!(
            parsed.detail,
            "access_token=secret, alpha=first, desktop.docker.binds=/src:/app"
        );
        let attributes = parsed.attributes;
        assert_eq!(attributes[0].value, "secret");
        assert_eq!(attributes[3].value, "last");
        assert_eq!(
            attributes.iter().map(|attr| attr.key.as_str()).collect::<Vec<_>>(),
            ["access_token", "alpha", "desktop.docker.binds", "zeta"]
        );
    }

    #[test]
    fn exec_events_are_kept_and_actor_ids_are_not_shortened() {
        let actor_id = "0123456789abcdef0123456789abcdef";
        let event = parse_docker_event(EventMessage {
            typ: Some(EventMessageTypeEnum::CONTAINER),
            action: Some("exec_start: run --password=example".to_string()),
            actor: Some(EventActor {
                id: Some(actor_id.to_string()),
                ..Default::default()
            }),
            time: Some(1),
            time_nano: Some(2),
            ..Default::default()
        });

        assert_eq!(event.action, "exec_start: run --password=example");
        assert!(!event.event_id.contains("example"));
        assert_eq!(event.actor_id, actor_id);
    }

    #[test]
    fn missing_action_or_timestamp_does_not_drop_or_merge_events() {
        let raw = EventMessage {
            typ: Some(EventMessageTypeEnum::DAEMON),
            ..Default::default()
        };
        let first = parse_docker_event(raw.clone());
        let second = parse_docker_event(raw);
        assert_eq!(first.event_type, "daemon");
        assert!(first.action.is_empty());
        assert_ne!(first.event_id, second.event_id);
    }

    #[test]
    fn container_cache_is_invalidated_per_change_even_within_one_refresh_batch() {
        let mut pending = PendingRefresh::default();
        for action in ["exec_create: sh", "exec_start: sh", "exec_die", "attach", "resize"] {
            assert_eq!(pending.record("container", action), None);
        }
        assert!(pending.0.is_empty());
        let action = "health_status: unhealthy";
        assert_eq!(build_detail("container", action, &[]), "unhealthy");
        for change in ["start", action, "stop"] {
            assert_eq!(pending.record("container", change), Some(DockerResource::Container));
            assert_eq!(pending.record("container", "exec_start: date"), None);
        }
        assert_eq!(pending.0, BTreeSet::from([DockerResource::Container]));
    }

    #[test]
    fn refresh_batches_mixed_resources_once() {
        use DockerResource::*;
        let events = crate::state::AppEvents::mock();
        let mut rx = events.listen::<DockerStreamRefresh>();
        let mut pending = PendingRefresh::default();
        for (kind, action) in [
            ("network", "create"),
            ("container", "start"),
            ("volume", "mount"),
            ("container", "die"),
            ("image", "pull"),
        ] {
            pending.record(kind, action);
        }
        pending.flush(&events, "stream");
        pending.flush(&events, "stream");
        assert_eq!(rx.try_recv().unwrap().resources, [Container, Image, Network, Volume]);
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn stale_stop_cannot_cancel_other_subscribers_or_watcher() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [5; 32]).await?);
        use crate::features::environments::types::*;
        let id = super::super::environments::create_environment(
            &ctx,
            CreateEnvironmentInput {
                name: "test".into(),
                tags: vec![],
                group_name: None,
                connection: EnvironmentConnection::TcpTls {
                    endpoint: "http://127.0.0.1:1".into(),
                    tls_verify: false,
                    ca_cert_pem: None,
                    client_cert_pem: None,
                    client_key_pem: None,
                },
            },
        )
        .await?
        .id;
        let a = start_event_stream(&ctx, id.clone()).await?;
        let b = start_event_stream(&ctx, id.clone()).await?;
        assert_eq!(a.stream_id, b.stream_id);
        assert_ne!(a.subscription_id, b.subscription_id);
        let history = ctx.runtime.metrics_for(&id);
        for _ in 0..2 {
            stop_event_stream(&ctx, &id, &a.subscription_id)?;
        }
        assert_eq!(subscribe(&ctx, id.clone(), None).await?, b.stream_id);
        assert!(Arc::ptr_eq(&history, &ctx.runtime.metrics_for(&id)));
        stop_event_stream(&ctx, &id, &b.subscription_id)?;
        assert!(!Arc::ptr_eq(&history, &ctx.runtime.metrics_for(&id)));
        assert!(ctx.runtime.event_streams.read().unwrap().contains_key(&id));
        release(&ctx, &id, Consumer::Watcher)?;
        assert!(ctx.runtime.event_streams.read().unwrap().is_empty());
        Ok(())
    }
}
