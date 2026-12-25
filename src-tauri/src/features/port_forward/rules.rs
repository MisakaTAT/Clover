use super::{PORT_FORWARD_BIND_IP, metrics::runtime_state_to_port_forward, runtime, store, targets, types::*};
use crate::{AppError, AppResult, AppState, db::port_forwards as db, events::PortForwardsChanged, features::activity};
use futures_util::{StreamExt, stream};
use std::{collections::HashSet, net::IpAddr, sync::Arc};

/// 绑定地址必须是 IP 字面量，否则 `TcpListener::bind` 会走 DNS 解析
pub(super) fn resolve_bind_address(raw: Option<&str>) -> AppResult<String> {
    let bind_addr = raw.unwrap_or(PORT_FORWARD_BIND_IP).trim();
    if bind_addr.is_empty() {
        return Ok(PORT_FORWARD_BIND_IP.to_string());
    }
    let parsed = bind_addr
        .parse::<IpAddr>()
        .map_err(|_| AppError::validation("port_forward.bind_address_invalid").param("bind_addr", bind_addr))?;
    if parsed.is_multicast() {
        return Err(AppError::validation("port_forward.bind_address_multicast"));
    }
    if !parsed.is_loopback() {
        // 非回环地址会把远端服务暴露到局域网
        log::warn!(
            target: "clover_lib::features::port_forward",
            "port forward will be reachable beyond localhost; bind_address={}",
            parsed
        );
    }
    Ok(parsed.to_string())
}

pub(super) async fn list_all_port_forwards(ctx: &AppState) -> AppResult<Vec<PortForward>> {
    let _guard = ctx.runtime.forward_changes.lock().await;
    let rules = store::snapshot(&ctx.db).await?;
    let registry = ctx.runtime.port_forwards.read().unwrap_or_else(|e| e.into_inner());
    let idle = Default::default();
    Ok(rules
        .iter()
        .map(|rule| runtime_state_to_port_forward(rule, registry.get(&rule.id).unwrap_or(&idle)))
        .collect())
}

fn changed() -> AppError {
    AppError::conflict("port_forward.rule_changed")
}
async fn row(ctx: &AppState, id: &str) -> AppResult<db::PortForwardRule> {
    db::get(&ctx.db, id)
        .await?
        .ok_or_else(|| AppError::not_found("port_forward.not_found"))
}

async fn resolve(ctx: &AppState, rule: &mut PortForwardRule) -> AppResult<(ForwardTarget, runtime::SshEnvironment)> {
    let environment = runtime::ssh_environment(ctx, &rule.environment_id).await?;
    let target = targets::rule_target(ctx, rule).await?;
    Ok((target, environment))
}

pub(super) async fn save(
    ctx: &AppState,
    id: Option<String>,
    input: ForwardInput,
    start: bool,
) -> AppResult<PortForward> {
    let editing = id.is_some();
    let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let env = &input.environment_id;
    let result = async {
        let bind_address = resolve_bind_address(Some(&input.bind_address))?;
        let revision = ctx.runtime.connection_revision(env);
        let previous = if editing { Some(row(ctx, &id).await?) } else { None };
        let container_name = previous
            .as_ref()
            .filter(|row| row.environment_id == *env)
            .cloned()
            .map(store::decode)
            .transpose()?
            .filter(|rule| rule.container_id == input.container_id)
            .map(|rule| rule.container_name)
            .unwrap_or_default();
        let mut rule = PortForwardRule {
            id: id.clone(),
            environment_id: env.clone(),
            target_kind: input.target_kind,
            remote_host: input.remote_host,
            container_id: input.container_id,
            container_name,
            container_port: input.container_port,
            local_port: input.local_port,
            bind_address,
            auto_start: input.auto_start,
        };
        // Docker I/O must not hold the environment write lock.
        let (target, environment) = resolve(ctx, &mut rule).await?;
        let _guard = ctx.runtime.forward_changes.lock().await;
        if revision != ctx.runtime.connection_revision(env) || (editing && previous != db::get(&ctx.db, &id).await?) {
            return Err(changed());
        }
        if ctx
            .runtime
            .port_forwards
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&id)
            .is_some_and(|s| s.pending.is_some() || !start && s.handle.is_some())
        {
            return Err(changed());
        }
        let prepared = if start {
            Some(runtime::prepare(ctx, &rule, target, environment).await?)
        } else {
            None
        };
        store::save(&ctx.db, &rule, editing).await?;
        match prepared {
            Some(p) => runtime::install(ctx, &rule, p).await,
            None => runtime::remove(ctx, &id).await,
        }
        ctx.events.emit(&PortForwardsChanged);
        let registry = ctx.runtime.port_forwards.read().unwrap_or_else(|e| e.into_inner());
        Ok(runtime_state_to_port_forward(
            &rule,
            registry.get(&id).unwrap_or(&Default::default()),
        ))
    }
    .await;
    activity::audit(
        ctx,
        Some(env),
        "port_forward",
        Some(&id),
        if editing { "update" } else { "create" },
        &result,
    )
    .await;
    result
}

// The reservation belongs to this exact start. Stop, delete and environment
// replacement all remove it, even if the Docker request is still in flight.
struct Start {
    rule: PortForwardRule,
    token: Arc<()>,
}

impl Start {
    fn reserve(ctx: &AppState, rule: PortForwardRule) -> Self {
        let token = Arc::new(());
        ctx.runtime
            .port_forwards
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .entry(rule.id.clone())
            .or_default()
            .pending = Some(token.clone());
        ctx.events.emit(&PortForwardsChanged);
        Self { rule, token }
    }
    async fn run(mut self, ctx: &AppState) -> AppResult<()> {
        let r = &mut self.rule;
        let original_id = r.container_id.clone();
        let resolved = resolve(ctx, r).await;
        let _guard = ctx.runtime.forward_changes.lock().await;
        let current = ctx
            .runtime
            .port_forwards
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&r.id)
            .and_then(|s| s.pending.as_ref())
            .is_some_and(|pending| Arc::ptr_eq(pending, &self.token));
        if !current {
            return Err(changed());
        }
        let result = async {
            let (target, environment) = resolved?;
            r.bind_address = resolve_bind_address(Some(&r.bind_address))?;
            let prepared = runtime::prepare(ctx, r, target, environment).await?;
            if original_id != r.container_id {
                store::save(&ctx.db, r, true).await?;
            }
            runtime::install(ctx, r, prepared).await;
            Ok::<_, AppError>(())
        }
        .await;
        if let Err(error) = &result {
            // A confirmed missing target must not leave a listener pointing at
            // an address Docker can reassign to a different container.
            if matches!(
                error.code.as_str(),
                "port_forward.container_changed"
                    | "port_forward.container_stopped"
                    | "port_forward.port_changed"
                    | "port_forward.no_address"
            ) {
                runtime::remove(ctx, &r.id).await;
            }
            let mut registry = ctx.runtime.port_forwards.write().unwrap_or_else(|e| e.into_inner());
            let state = registry.entry(r.id.clone()).or_default();
            state.pending = None;
            if state.handle.is_none() {
                state.last_error = Some(PortForwardError::now(error.clone()))
            }
        }
        ctx.events.emit(&PortForwardsChanged);
        result
    }
}

fn applicable(action: ForwardAction, active: bool, pending: bool) -> bool {
    match action {
        ForwardAction::Start => !active && !pending,
        ForwardAction::Restart => active && !pending,
        ForwardAction::Stop => active || pending,
        ForwardAction::Delete => true,
    }
}

async fn perform(ctx: &AppState, id: &str, action: ForwardAction) -> AppResult<bool> {
    let guard = ctx.runtime.forward_changes.lock().await;
    let record = row(ctx, id).await?;
    let env = record.environment_id.clone();
    let (active, pending) = ctx
        .runtime
        .port_forwards
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
        .map(|s| (s.handle.is_some(), s.pending.is_some()))
        .unwrap_or_default();
    if !applicable(action, active, pending) {
        return Ok(false);
    }
    let result = async {
        match action {
            ForwardAction::Delete | ForwardAction::Stop => {
                if action == ForwardAction::Delete {
                    db::delete(&ctx.db, id).await?;
                }
                runtime::remove(ctx, id).await;
                ctx.events.emit(&PortForwardsChanged);
                drop(guard);
                Ok(())
            }
            ForwardAction::Start | ForwardAction::Restart => {
                let start = Start::reserve(ctx, store::decode(record)?);
                drop(guard);
                start.run(ctx).await
            }
        }
    }
    .await;
    let name = match action {
        ForwardAction::Delete => "delete",
        ForwardAction::Start => "start",
        ForwardAction::Stop => "stop",
        ForwardAction::Restart => "restart",
    };
    activity::audit(ctx, Some(&env), "port_forward", Some(id), name, &result).await;
    result.map(|_| true)
}

pub(super) async fn apply(ctx: &AppState, ids: Vec<String>, action: ForwardAction) -> AppResult<Vec<ForwardOutcome>> {
    let mut seen = HashSet::new();
    let unique: Vec<_> = ids.into_iter().filter(|id| seen.insert(id.clone())).collect();
    Ok(stream::iter(unique)
        .map(|id| async move {
            let result = perform(ctx, &id, action).await;
            ForwardOutcome {
                id,
                skipped: matches!(result, Ok(false)),
                error: result.err(),
            }
        })
        .buffered(6)
        .collect()
        .await)
}

fn schedule(ctx: &AppState, starts: Vec<Start>) {
    let ctx = ctx.clone();
    tokio::spawn(async move {
        stream::iter(starts)
            .for_each_concurrent(6, |start| {
                let ctx = &ctx;
                async move {
                    let env = start.rule.environment_id.clone();
                    let id = start.rule.id.clone();
                    let result = start.run(ctx).await;
                    activity::audit(ctx, Some(&env), "port_forward", Some(&id), "start", &result).await;
                }
            })
            .await;
    });
}

pub(crate) async fn restore(ctx: &AppState) {
    let _guard = ctx.runtime.forward_changes.lock().await;
    let result = async {
        let mut starts = Vec::new();
        for rule in store::snapshot(&ctx.db).await?.into_iter().filter(|r| r.auto_start) {
            if !ctx
                .runtime
                .port_forwards
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .contains_key(&rule.id)
            {
                starts.push(Start::reserve(ctx, rule));
            }
        }
        schedule(ctx, starts);
        AppResult::Ok(())
    }
    .await;
    if let Err(e) = result {
        log::error!("Cannot restore port forwards: {e}")
    }
}

// Called with forward_changes held. Release old listeners before returning,
// and let the new requests run after the environment locks are released.
pub(crate) async fn environment_changed(
    ctx: &AppState,
    rows: Vec<db::PortForwardRule>,
    restart: bool,
) -> AppResult<()> {
    if rows.is_empty() {
        return Ok(());
    }
    let mut starts = Vec::new();
    for row in rows {
        let active = ctx
            .runtime
            .port_forwards
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&row.id)
            .is_some_and(|s| s.handle.is_some() || s.pending.is_some());
        runtime::remove(ctx, &row.id).await;
        if restart && active {
            starts.push(Start::reserve(ctx, store::decode(row)?));
        }
    }
    schedule(ctx, starts);
    ctx.events.emit(&PortForwardsChanged);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_to_loopback() {
        assert_eq!(resolve_bind_address(None).unwrap(), "127.0.0.1");
        assert_eq!(resolve_bind_address(Some("")).unwrap(), "127.0.0.1");
        assert_eq!(resolve_bind_address(Some("  ")).unwrap(), "127.0.0.1");
    }

    #[test]
    fn rejects_non_literal_addresses() {
        assert!(resolve_bind_address(Some("localhost")).is_err());
        assert!(resolve_bind_address(Some("example.com")).is_err());
        assert!(resolve_bind_address(Some("224.0.0.1")).is_err());
    }

    #[test]
    fn accepts_literal_addresses() {
        assert_eq!(resolve_bind_address(Some("0.0.0.0")).unwrap(), "0.0.0.0");
        assert_eq!(resolve_bind_address(Some(" 192.168.1.5 ")).unwrap(), "192.168.1.5");
        assert_eq!(resolve_bind_address(Some("::1")).unwrap(), "::1");
    }

    #[tokio::test]
    async fn stop_cancels_pending_start_without_changing_auto_start() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [6; 32]).await?;
        sqlx::query("INSERT INTO environments(id,name,kind,config_json,created_at,updated_at) VALUES ('env','Test','ssh','{}','now','now')").execute(&ctx.db).await?;
        let rule = PortForwardRule {
            id: "one".into(),
            environment_id: "env".into(),
            auto_start: true,
            target_kind: Default::default(),
            remote_host: None,
            container_id: "0123456789ab".into(),
            container_name: "test".into(),
            container_port: 80,
            local_port: 0,
            bind_address: "127.0.0.1".into(),
        };
        store::save(&ctx.db, &rule, false).await?;
        let pending = Start::reserve(&ctx, rule);
        assert_eq!(list_all_port_forwards(&ctx).await?[0].status, ForwardStatus::Starting);
        let results = apply(
            &ctx,
            vec!["one".into(), "one".into(), "missing".into()],
            ForwardAction::Stop,
        )
        .await?;
        assert_eq!(results.len(), 2);
        assert!(!results[0].skipped && results[0].error.is_none());
        assert!(results[1].error.is_some());
        assert_eq!(pending.run(&ctx).await.unwrap_err().code, "port_forward.rule_changed");
        let stopped = list_all_port_forwards(&ctx).await?.remove(0);
        assert!(stopped.auto_start);
        assert_eq!(stopped.status, ForwardStatus::Stopped);
        assert!(!perform(&ctx, "one", ForwardAction::Restart).await?);
        assert!(!perform(&ctx, "one", ForwardAction::Stop).await?);
        assert!(perform(&ctx, "one", ForwardAction::Start).await.is_err());
        assert_eq!(list_all_port_forwards(&ctx).await?[0].status, ForwardStatus::Failed);
        assert!(perform(&ctx, "one", ForwardAction::Delete).await?);
        assert!(list_all_port_forwards(&ctx).await?.is_empty());
        Ok(())
    }
}
