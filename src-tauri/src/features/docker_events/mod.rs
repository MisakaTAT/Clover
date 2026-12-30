pub(crate) mod commands;
use crate::AppState;
use std::sync::Arc;
use std::{collections::BTreeSet, time::Duration};

use bollard::models::EventMessage;
use futures_util::StreamExt;
use log::{Level, debug, info, log};
use tokio::sync::watch;

use crate::config::timeouts::{DOCKER_EVENT_RECONNECT_DELAYS_SECS, DOCKER_EVENT_REFRESH_BATCH_MS};
use crate::error::{AppError, AppErrorKind, AppResult};
use crate::events::{
    DockerEvent, DockerEventAttribute, DockerResource, DockerStreamEvent, DockerStreamFrame, EventStreamStatus,
    EventSubscription,
};

use crate::runtime::EventStreamHandle;
use crate::state::AppEvents;
use crate::utils::formatting::format_unix_seconds_time;
use uuid::Uuid;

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
        event_id: Uuid::new_v4().to_string(),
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

fn emit_frame(events: &AppEvents, stream_id: &str, frame: DockerStreamFrame) {
    events.emit(&DockerStreamEvent {
        stream_id: stream_id.to_owned(),
        frame,
    });
}

#[derive(Default)]
struct PendingRefresh {
    revision: u32,
    resources: BTreeSet<DockerResource>,
    images: super::images::ImageEventBatch,
}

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
        self.resources.insert(resource);
        Some(resource)
    }

    fn observe(&mut self, ctx: &AppState, env_id: &str, event: &DockerEvent) {
        if self.revision != ctx.runtime.connection_revision(env_id) {
            return;
        }
        match self.record(&event.event_type, &event.action) {
            Some(DockerResource::Container) => ctx.runtime.invalidate_container_summaries(env_id),
            Some(DockerResource::Image) => self.images.record(ctx, env_id, event),
            _ => {}
        }
    }

    async fn flush(&mut self, ctx: &AppState, env_id: &str, stream_id: &str) {
        self.images.flush(ctx, env_id, self.revision).await;
        self.emit_refresh(&ctx.events, stream_id);
    }

    fn emit_refresh(&mut self, events: &AppEvents, id: &str) {
        if self.resources.is_empty() {
            return;
        }
        let resources = std::mem::take(&mut self.resources).into_iter().collect();
        emit_frame(events, id, DockerStreamFrame::Refresh(resources));
    }
}

fn can_reconnect(error: &AppError) -> bool {
    error.retryable
        && !error.is_host_key()
        && !matches!(
            error.kind,
            AppErrorKind::Auth | AppErrorKind::Permission | AppErrorKind::NotFound | AppErrorKind::Validation
        )
}

fn emit_stream_status(
    ctx: &AppState,
    stream_id: &str,
    status_slot: &watch::Sender<EventStreamStatus>,
    status: EventStreamStatus,
) {
    status_slot.send_replace(status);
    emit_frame(&ctx.events, stream_id, DockerStreamFrame::Status(status));
}

async fn read_events(
    ctx: &Arc<AppState>,
    env_id: &str,
    stream_id: &str,
    status_slot: &watch::Sender<EventStreamStatus>,
    pending: &mut PendingRefresh,
    attempt: &mut usize,
) -> AppResult<()> {
    let env = ctx.environment_context(env_id).await?;
    let connected = {
        let ctx = ctx.clone();
        let stream_id = stream_id.to_owned();
        let env_id = env_id.to_owned();
        let status_slot = status_slot.clone();
        let reconnect = *attempt > 0;
        move || {
            emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Connected);
            info!("event stream connected; stream_id={stream_id} env_id={env_id}");
            if reconnect {
                use DockerResource::*;
                ctx.runtime.invalidate_container_summaries(&env_id);
                emit_frame(
                    &ctx.events,
                    &stream_id,
                    DockerStreamFrame::Refresh(vec![Container, Image, Network, Volume]),
                );
            }
        }
    };
    let docker = env.docker.event_client(connected).await?;
    let mut stream = docker.events(None);
    let period = Duration::from_millis(DOCKER_EVENT_REFRESH_BATCH_MS);
    let mut flush_at: Option<tokio::time::Instant> = None;
    loop {
        let sleep = async {
            match flush_at {
                Some(deadline) => tokio::time::sleep_until(deadline).await,
                None => std::future::pending::<()>().await,
            }
        };
        tokio::select! {
            () = sleep => {
                flush_at = None;
                pending.flush(ctx, env_id, stream_id).await;
            }
            item = stream.next() => {
                let Some(raw) = item else { return Ok(()) };
                let event = parse_docker_event(raw?);
                super::notifications::notify_container_event(ctx, env_id, &event);
                pending.observe(ctx, env_id, &event);
                if !pending.resources.is_empty() && flush_at.is_none() {
                    flush_at = Some(tokio::time::Instant::now() + period);
                }
                *attempt = 0;
                emit_frame(&ctx.events, stream_id, DockerStreamFrame::Data(Box::new(event)));
            }
        }
    }
}

async fn run_event_stream_task(
    env_id: String,
    stream_id: String,
    status_slot: watch::Sender<EventStreamStatus>,
    mut stop_rx: watch::Receiver<bool>,
    ctx: Arc<AppState>,
) {
    let mut attempt = 0usize;
    let mut pending = PendingRefresh {
        revision: ctx.runtime.connection_revision(&env_id),
        ..Default::default()
    };
    let mut last_failure = None;
    let run = async {
        loop {
            emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Connecting);
            let result = read_events(&ctx, &env_id, &stream_id, &status_slot, &mut pending, &mut attempt).await;
            pending.flush(&ctx, &env_id, &stream_id).await;
            // The headers callback marks successful connections even on an idle daemon.
            if *status_slot.borrow() == EventStreamStatus::Connected {
                last_failure = None;
            }
            let failure = match &result {
                Err(error) => error.code.clone(),
                Ok(()) => "EOF".to_owned(),
            };
            let level = if last_failure.as_ref() == Some(&failure) {
                Level::Debug
            } else {
                Level::Warn
            };
            log!(
                level,
                "event stream disconnected; stream_id={stream_id} env_id={env_id} code={failure}"
            );
            last_failure = Some(failure);
            let retry = result.as_ref().err().is_none_or(can_reconnect);
            if let Err(error) = result {
                emit_frame(&ctx.events, &stream_id, DockerStreamFrame::Error(error));
            }
            emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Disconnected);
            if !retry {
                return;
            }
            let delay = reconnect_delay(attempt);
            attempt = attempt.saturating_add(1);
            debug!(
                "event stream waiting to reconnect; stream_id={stream_id} env_id={env_id} delay_secs={}",
                delay.as_secs()
            );
            tokio::time::sleep(delay).await;
        }
    };

    // One cancellation boundary covers context loading, version negotiation, the stream and backoff.
    tokio::select! {
        biased;
        _ = stop_rx.wait_for(|stopped| *stopped) => {},
        _ = ctx.db.close_event() => {},
        _ = run => return,
    }
    pending.flush(&ctx, &env_id, &stream_id).await;
    info!("event stream stopped; stream_id={stream_id} env_id={env_id}");
    emit_stream_status(&ctx, &stream_id, &status_slot, EventStreamStatus::Stopped);
}

fn reconnect_delay(attempt: usize) -> Duration {
    let delays = DOCKER_EVENT_RECONNECT_DELAYS_SECS;
    Duration::from_secs(delays[attempt.min(delays.len() - 1)])
}

pub async fn start_event_stream(ctx: &Arc<AppState>, env_id: String) -> AppResult<EventSubscription> {
    let subscription_id = Uuid::new_v4().to_string();
    let stream_id = subscribe(ctx, env_id, Some(subscription_id.clone())).await?;
    Ok(EventSubscription {
        stream_id,
        subscription_id,
    })
}

pub(super) async fn subscribe(ctx: &Arc<AppState>, env_id: String, subscriber: Option<String>) -> AppResult<String> {
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    let mut streams = ctx.runtime.event_streams.write().unwrap_or_else(|e| e.into_inner());
    let handle = streams.entry(env_id.clone()).or_insert_with(|| EventStreamHandle {
        watcher: false,
        subscribers: Default::default(),
        stream_id: Uuid::new_v4().to_string(),
        stop_tx: watch::Sender::new(false),
        status: watch::Sender::new(EventStreamStatus::Connecting),
    });
    let stream_id = handle.stream_id.clone();
    // Keep alert watchers registered after a terminal failure so their polling loop
    // does not reconnect. A new subscriber can explicitly restart the stream.
    if handle.stop_tx.is_closed() {
        handle.status.send_replace(EventStreamStatus::Connecting);
        tokio::spawn(run_event_stream_task(
            env_id,
            stream_id.clone(),
            handle.status.clone(),
            handle.stop_tx.subscribe(),
            ctx.clone(),
        ));
    } else if subscriber.is_some() {
        let status = *handle.status.borrow();
        emit_frame(&ctx.events, &stream_id, DockerStreamFrame::Status(status));
    }
    if let Some(id) = subscriber {
        handle.subscribers.insert(id);
    } else {
        handle.watcher = true;
    }
    Ok(stream_id)
}

pub(crate) enum Consumer<'a> {
    Subscription(&'a str),
    Watcher,
    All,
}

pub(crate) fn release(ctx: &AppState, id: &str, consumer: Consumer<'_>) {
    let mut streams = ctx.runtime.event_streams.write().unwrap_or_else(|e| e.into_inner());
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
        assert!(pending.resources.is_empty());
        let action = "health_status: unhealthy";
        assert_eq!(build_detail("container", action, &[]), "unhealthy");
        for change in ["start", action, "stop"] {
            assert_eq!(pending.record("container", change), Some(DockerResource::Container));
            assert_eq!(pending.record("container", "exec_start: date"), None);
        }
        assert_eq!(pending.resources, BTreeSet::from([DockerResource::Container]));
    }

    #[test]
    fn refresh_batches_mixed_resources_once() {
        use DockerResource::*;
        let events = AppEvents::mock();
        let mut rx = events.listen::<DockerStreamEvent>();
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
        pending.emit_refresh(&events, "stream");
        pending.emit_refresh(&events, "stream");
        let event = rx.try_recv().unwrap();
        assert_eq!(event.stream_id, "stream");
        let DockerStreamFrame::Refresh(resources) = event.frame else {
            panic!("expected a refresh frame");
        };
        assert_eq!(resources, [Container, Image, Network, Volume]);
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn external_image_events_expire_only_affected_checks_before_refresh() -> AppResult<()> {
        use crate::{db, events::ImageUpdatesChanged, features::images::get_cached_image_updates};
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [5; 32]).await?;
        let rows = serde_json::json!([
            {"image":"nginx", "status":"up_to_date", "checked_at":"yesterday"},
            {"image":"web:dev", "local_image_id":"sha256:abc", "status":"up_to_date", "checked_at":"yesterday"},
            {"image":"web:stable", "local_image_id":"sha256:abc", "status":"up_to_date", "checked_at":"yesterday"},
            {"image":"gone", "local_image_id":"def", "status":"up_to_date", "checked_at":"yesterday"},
            {"image":"fresh", "status":"up_to_date", "checked_at":"9999-01-01T00:00:00Z"}
        ]);
        db::kv::set(&ctx.db, "image_updates:dev", &rows).await?;
        db::kv::set(&ctx.db, "image_updates:other", &rows).await?;
        let mut updates = ctx.events.listen::<ImageUpdatesChanged>();
        let mut pending = PendingRefresh::default();
        for (action, id, name) in [
            ("pull", "docker.io/library/nginx:latest", ""),
            ("tag", "sha256:abc", "web:dev"),
            ("untag", "sha256:abc", "web:dev"),
            ("delete", "sha256:def", ""),
            ("pull", "fresh", ""),
            ("load", "", ""),
            ("save", "web:stable", ""),
        ] {
            let event = parse_docker_event(EventMessage {
                typ: Some(EventMessageTypeEnum::IMAGE),
                action: Some(action.into()),
                actor: Some(EventActor {
                    id: Some(id.into()),
                    attributes: Some(HashMap::from([("name".into(), name.into())])),
                }),
                ..Default::default()
            });
            pending.observe(&ctx, "dev", &event);
        }
        pending.flush(&ctx, "dev", "stream").await;
        assert_eq!(updates.try_recv().unwrap().env_id, "dev");
        assert!(updates.try_recv().is_err());
        let cached = get_cached_image_updates(&ctx, "dev").await?;
        assert_eq!(
            cached.iter().map(|row| row.image.as_str()).collect::<Vec<_>>(),
            ["web:stable", "fresh"]
        );
        assert_eq!(get_cached_image_updates(&ctx, "other").await?.len(), 5);
        Ok(())
    }

    async fn tcp_environment(ctx: &AppState, endpoint: String) -> AppResult<String> {
        use crate::features::environments::types::*;
        let env = super::super::environments::create_environment(
            ctx,
            EnvironmentInput {
                name: "test".into(),
                tags: vec![],
                group_name: None,
                connection: EnvironmentConnection::TcpTls {
                    endpoint,
                    tls_verify: false,
                    ca_cert_pem: None,
                    client_cert_pem: None,
                    client_key_pem: None,
                },
            },
        )
        .await?;
        Ok(env.id)
    }

    #[test]
    fn permanent_failures_override_retry_hints_and_backoff_is_capped() {
        for kind in [
            AppErrorKind::Auth,
            AppErrorKind::Permission,
            AppErrorKind::NotFound,
            AppErrorKind::Validation,
        ] {
            assert!(!can_reconnect(&AppError::new("test", kind).retryable(true)));
        }
        assert!(!can_reconnect(
            &AppError::unavailable(crate::error::HOST_KEY_CHANGED).retryable(true)
        ));
        assert!(can_reconnect(
            &AppError::timeout("docker.request_timeout").retryable(true)
        ));
        assert_eq!(reconnect_delay(0), Duration::from_secs(2));
        assert_eq!(reconnect_delay(usize::MAX), Duration::from_secs(300));
    }

    async fn accept_version(listener: &tokio::net::TcpListener) -> AppResult<tokio::net::TcpStream> {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let (mut socket, _) = listener.accept().await?;
        let mut request = BufReader::new(&mut socket);
        let mut line = String::new();
        request.read_line(&mut line).await?;
        assert!(line.contains("/version"), "{line}");
        while line != "\r\n" {
            line.clear();
            assert!(request.read_line(&mut line).await? > 0);
        }
        Ok(socket)
    }

    #[tokio::test]
    async fn denied_negotiation_ends_task_until_a_new_subscription() -> AppResult<()> {
        use tokio::{io::AsyncWriteExt, net::TcpListener, time::timeout};
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [5; 32]).await?);
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let id = tcp_environment(&ctx, format!("tcp://{}", listener.local_addr()?)).await?;
        let mut rx = ctx.events.listen::<DockerStreamEvent>();
        let stream = subscribe(&ctx, id.clone(), None).await?;
        let mut socket = timeout(Duration::from_secs(3), accept_version(&listener))
            .await
            .unwrap()?;
        socket
            .write_all(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 6\r\n\r\ndenied")
            .await?;
        let stop = ctx.runtime.event_streams.read().unwrap()[&id].stop_tx.clone();
        timeout(Duration::from_secs(1), stop.closed())
            .await
            .expect("permission error should end the task");
        assert!(matches!(
            rx.try_recv().unwrap().frame,
            DockerStreamFrame::Status(EventStreamStatus::Connecting)
        ));
        let DockerStreamFrame::Error(error) = rx.try_recv().unwrap().frame else {
            panic!("missing permission error")
        };
        assert_eq!(error.kind, AppErrorKind::Permission);
        assert_eq!(error.code, "docker.api_client_error");
        assert_eq!(error.params["status"], "403");
        assert!(!error.retryable);
        assert!(matches!(
            rx.try_recv().unwrap().frame,
            DockerStreamFrame::Status(EventStreamStatus::Disconnected)
        ));
        assert!(rx.try_recv().is_err());
        assert!(ctx.runtime.event_streams.read().unwrap()[&id].watcher);
        let sub = start_event_stream(&ctx, id.clone()).await?;
        assert_eq!(stream, sub.stream_id);
        let _socket = timeout(Duration::from_secs(3), accept_version(&listener))
            .await
            .unwrap()?;
        release(&ctx, &id, Consumer::All);
        Ok(())
    }

    #[tokio::test]
    async fn releasing_during_version_negotiation_stops_without_an_error() -> AppResult<()> {
        use tokio::{net::TcpListener, time::timeout};
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [5; 32]).await?);
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let id = tcp_environment(&ctx, format!("tcp://{}", listener.local_addr()?)).await?;
        let mut rx = ctx.events.listen::<DockerStreamEvent>();
        let sub = start_event_stream(&ctx, id.clone()).await?;
        let _socket = timeout(Duration::from_secs(3), accept_version(&listener))
            .await
            .unwrap()?;
        let stop = ctx.runtime.event_streams.read().unwrap()[&id].stop_tx.clone();
        release(&ctx, &id, Consumer::Subscription(&sub.subscription_id));
        timeout(Duration::from_secs(1), stop.closed())
            .await
            .expect("must not wait for HTTP headers");
        assert!(matches!(
            rx.try_recv().unwrap().frame,
            DockerStreamFrame::Status(EventStreamStatus::Connecting)
        ));
        assert!(matches!(
            rx.try_recv().unwrap().frame,
            DockerStreamFrame::Status(EventStreamStatus::Stopped)
        ));
        assert!(rx.try_recv().is_err());
        Ok(())
    }

    #[tokio::test]
    async fn replacing_host_detaches_old_stream_and_pending_image_events() -> AppResult<()> {
        use crate::features::environments::{types::*, update_environment};
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [5; 32]).await?);
        let env = tcp_environment(&ctx, "http://127.0.0.1:1".into()).await?;
        let old = start_event_stream(&ctx, env.clone()).await?;
        let mut pending = PendingRefresh::default();
        let event = parse_docker_event(EventMessage {
            typ: Some(EventMessageTypeEnum::IMAGE),
            action: Some("pull".into()),
            actor: Some(EventActor {
                id: Some("web".into()),
                ..Default::default()
            }),
            ..Default::default()
        });
        pending.observe(&ctx, &env, &event);
        update_environment(
            &ctx,
            &env,
            EnvironmentInput {
                name: "new".into(),
                tags: vec![],
                group_name: None,
                connection: EnvironmentConnection::TcpTls {
                    endpoint: "http://127.0.0.1:2".into(),
                    tls_verify: false,
                    ca_cert_pem: None,
                    client_cert_pem: None,
                    client_key_pem: None,
                },
            },
        )
        .await?;
        let new = start_event_stream(&ctx, env.clone()).await?;
        assert_ne!(old.stream_id, new.stream_id);
        release(&ctx, &env, Consumer::Subscription(&old.subscription_id));
        assert_eq!(ctx.runtime.event_streams.read().unwrap()[&env].stream_id, new.stream_id);
        let key = format!("image_updates:{env}");
        let rows = serde_json::json!([{"image":"web", "status":"up_to_date", "checked_at":"yesterday"}]);
        crate::db::kv::set(&ctx.db, &key, &rows).await?;
        pending.flush(&ctx, &env, &old.stream_id).await;
        assert_eq!(crate::db::kv::get(&ctx.db, &key).await?, Some(rows));
        release(&ctx, &env, Consumer::All);
        Ok(())
    }

    #[tokio::test]
    async fn stale_stop_cannot_cancel_other_subscribers_or_watcher() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [5; 32]).await?);
        let id = tcp_environment(&ctx, "http://127.0.0.1:1".into()).await?;
        let a = start_event_stream(&ctx, id.clone()).await?;
        let b = start_event_stream(&ctx, id.clone()).await?;
        assert_eq!(a.stream_id, b.stream_id);
        assert_ne!(a.subscription_id, b.subscription_id);
        let history = ctx.runtime.metrics_for(&id);
        for _ in 0..2 {
            release(&ctx, &id, Consumer::Subscription(&a.subscription_id));
        }
        assert_eq!(subscribe(&ctx, id.clone(), None).await?, b.stream_id);
        assert!(Arc::ptr_eq(&history, &ctx.runtime.metrics_for(&id)));
        release(&ctx, &id, Consumer::Subscription(&b.subscription_id));
        assert!(!Arc::ptr_eq(&history, &ctx.runtime.metrics_for(&id)));
        assert!(ctx.runtime.event_streams.read().unwrap().contains_key(&id));
        release(&ctx, &id, Consumer::Watcher);
        assert!(ctx.runtime.event_streams.read().unwrap().is_empty());
        Ok(())
    }
}
