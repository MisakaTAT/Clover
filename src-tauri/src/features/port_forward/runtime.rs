use super::bridge::{BridgeShared, accept_loop, bridge_once};
use super::types::{ForwardTarget, PortForwardError, PortForwardRule};
use super::{store, targets};
use crate::config::timeouts::{PORT_FORWARD_WARMUP_DELAYS_SECS, PORT_FORWARD_WARMUP_TIMEOUT};
use crate::error::{AppError, AppErrorKind, AppResult};
use crate::runtime::{PortForwardRuntimeHandle, PortForwardRuntimeState};
use crate::{
    AppState,
    features::environments::types::{Environment, EnvironmentConnection},
};
use log::warn;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::{net::TcpListener, sync::watch};

pub(super) async fn stop_runtime_handle(mut handle: PortForwardRuntimeHandle) {
    let _ = handle.stop_tx.send(true);
    if let Some(mut join) = handle.join.take()
        && tokio::time::timeout(std::time::Duration::from_secs(2), &mut join)
            .await
            .is_err()
    {
        join.abort();
        let _ = join.await;
    }
}

pub(super) async fn remove(ctx: &AppState, id: &str) {
    let old = ctx
        .runtime
        .port_forwards
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .remove(id);
    if let Some(handle) = old.and_then(|s| s.handle) {
        stop_runtime_handle(handle).await;
    }
}

pub(super) struct SshEnvironment {
    environment: Arc<Environment>,
    host: String,
}

pub(super) struct Prepared {
    listener: Arc<TcpListener>,
    port: u16,
    target: ForwardTarget,
    environment: SshEnvironment,
}

// Reserve the socket before committing an edit. A restart can retain the same
// listener (including an automatically allocated port) while replacing its task.
pub(super) async fn prepare(
    ctx: &AppState,
    rule: &PortForwardRule,
    target: ForwardTarget,
    environment: SshEnvironment,
) -> AppResult<Prepared> {
    let bind = &rule.bind_address;
    let reusable = ctx
        .runtime
        .port_forwards
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(&rule.id)
        .and_then(|s| s.handle.as_ref())
        .filter(|h| {
            h.listener
                .local_addr()
                .is_ok_and(|a| a.ip().to_string() == *bind && (rule.local_port == 0 || a.port() == rule.local_port))
        })
        .map(|h| h.listener.clone());
    let listener = match reusable {
        Some(socket) => socket,
        None => Arc::new(TcpListener::bind((bind.as_str(), rule.local_port)).await.map_err(|e| {
            AppError::conflict("port_forward.local_port_unavailable")
                .param("port", rule.local_port)
                .with_source(e)
        })?),
    };
    let port = listener
        .local_addr()
        .map_err(|e| AppError::internal("port_forward.local_addr_read_failed").with_source(e))?
        .port();
    Ok(Prepared {
        listener,
        port,
        target,
        environment,
    })
}

pub(super) async fn install(ctx: &AppState, rule: &PortForwardRule, prepared: Prepared) {
    let Prepared {
        listener,
        port,
        target,
        environment,
    } = prepared;
    remove(ctx, &rule.id).await;
    let SshEnvironment { environment, host } = environment;
    let (stop_tx, mut stop_rx) = watch::channel(false);
    let shared = Arc::new(BridgeShared {
        pool: ctx.ssh_pool.clone(),
        environment,
        target: Arc::new(RwLock::new(target)),
        active_connections: Arc::default(),
        tx_bytes: Arc::default(),
        rx_bytes: Arc::default(),
    });
    let mut handle = PortForwardRuntimeHandle {
        stop_tx,
        join: None,
        listener: listener.clone(),
        target: shared.target.clone(),
        local_port: port,
        active_connections: shared.active_connections.clone(),
        tx_bytes: shared.tx_bytes.clone(),
        rx_bytes: shared.rx_bytes.clone(),
    };
    let mut registry = ctx.runtime.port_forwards.write().unwrap_or_else(|e| e.into_inner());
    let id = rule.id.clone();
    let mut rule = rule.clone();
    let ctx = ctx.clone();
    handle.join = Some(tokio::spawn(async move {
        tokio::select! {
            biased;
            _ = stop_rx.changed() => {},
            _ = supervise(&ctx, &mut rule, listener, shared, &host) => {},
        }
    }));
    registry.insert(
        id,
        PortForwardRuntimeState {
            handle: Some(handle),
            warmup_retrying: true,
            last_sample_at: Some(std::time::Instant::now()),
            ..Default::default()
        },
    );
}

pub(super) async fn ssh_environment(ctx: &AppState, id: &str) -> AppResult<SshEnvironment> {
    let env = crate::features::environments::get_environment(ctx, id).await?;
    let EnvironmentConnection::Ssh { host, .. } = &env.connection else {
        return Err(AppError::validation("port_forward.requires_ssh"));
    };
    Ok(SshEnvironment {
        host: host.clone(),
        environment: Arc::new(env),
    })
}

fn retryable(error: &AppError) -> bool {
    !error.is_host_key()
        && !matches!(error.code.as_str(), "ssh.no_common_algo" | "port_forward.accept_failed")
        && !matches!(
            error.kind,
            AppErrorKind::Auth | AppErrorKind::Permission | AppErrorKind::Validation
        )
}

async fn refresh_target(ctx: &AppState, rule: &mut PortForwardRule, shared: &BridgeShared) -> AppResult<ForwardTarget> {
    let mut updated = rule.clone();
    let target = targets::rule_target(ctx, &mut updated).await?;
    if updated != *rule {
        // Stop and replacement hold this lock and cancel the entire supervisor.
        let _guard = ctx.runtime.forward_changes.lock().await;
        store::save(&ctx.db, &updated, true).await?;
        *rule = updated;
    }
    *shared.target.write().unwrap_or_else(|e| e.into_inner()) = target.clone();
    Ok(target)
}

async fn reconnect(ctx: &AppState, rule: &mut PortForwardRule, shared: &BridgeShared) -> AppResult<()> {
    shared.pool.warm_up(&shared.environment).await?;
    let target = refresh_target(ctx, rule, shared).await?;
    // An authenticated SSH session can still point at an unavailable service.
    let probe = shared.open(&target).await?;
    let _ = probe.close().await;
    Ok(())
}

async fn supervise(
    ctx: &AppState,
    rule: &mut PortForwardRule,
    listener: Arc<TcpListener>,
    shared: Arc<BridgeShared>,
    host: &str,
) {
    let mut attempt = 0usize;
    let mut outcome = tokio::time::timeout(PORT_FORWARD_WARMUP_TIMEOUT, shared.pool.warm_up(&shared.environment)).await;
    loop {
        let result = outcome.unwrap_or_else(|_| {
            Err(AppError::timeout("port_forward.warmup_timeout")
                .param("host", host)
                .retryable(true))
        });
        let terminal = result.as_ref().is_err_and(|error| !retryable(error));
        {
            let mut registry = ctx.runtime.port_forwards.write().unwrap_or_else(|e| e.into_inner());
            let Some(entry) = registry.get_mut(&rule.id) else {
                return;
            };
            if !entry
                .handle
                .as_ref()
                .is_some_and(|h| Arc::ptr_eq(&h.target, &shared.target))
            {
                return;
            }
            entry.last_error = result.as_ref().err().cloned().map(PortForwardError::now);
            entry.warmup_retrying = result.is_err() && !terminal;
            if terminal {
                entry.handle = None;
            }
        }
        ctx.events.emit(&crate::events::PortForwardsChanged);
        if terminal {
            return;
        }
        if let Err(error) = result {
            let delay = PORT_FORWARD_WARMUP_DELAYS_SECS[attempt.min(PORT_FORWARD_WARMUP_DELAYS_SECS.len() - 1)];
            warn!(
                "port forward retry; env_id={} rule_id={} delay_secs={delay} code={}",
                rule.environment_id, rule.id, error.code
            );
            attempt = attempt.saturating_add(1);
            tokio::time::sleep(Duration::from_secs(delay)).await;
            outcome = tokio::time::timeout(PORT_FORWARD_WARMUP_TIMEOUT, reconnect(ctx, rule, &shared)).await;
        } else {
            attempt = 0;
            // A recreated container can change IP. Refresh its address independently
            // of the listener so established connections keep relaying data.
            let stale = tokio::sync::Notify::new();
            let (target_error, mut errors) = watch::channel(None);
            let listening = accept_loop(&listener, |stream| {
                bridge_once(stream, shared.clone(), target_error.clone())
            });
            tokio::pin!(listening);
            let rule_id = rule.id.clone();
            let refresh = async {
                loop {
                    stale.notified().await;
                    if rule.target_kind == super::types::ForwardTargetKind::Container {
                        match tokio::time::timeout(PORT_FORWARD_WARMUP_TIMEOUT, refresh_target(ctx, rule, &shared))
                            .await
                        {
                            Ok(Ok(_)) => ctx.events.emit(&crate::events::PortForwardsChanged),
                            Ok(Err(e)) => warn!("port forward target refresh failed: {e}"),
                            Err(_) => warn!("port forward target refresh timed out"),
                        }
                    }
                }
            };
            tokio::pin!(refresh);
            outcome = loop {
                tokio::select! {
                    error = &mut listening => break Ok(Err(error)),
                    _ = &mut refresh => unreachable!(),
                    Ok(()) = errors.changed() => {
                        let error = errors.borrow_and_update().clone();
                        if error.is_some() {
                            stale.notify_one();
                        }
                        {
                            let mut registry = ctx.runtime.port_forwards.write().unwrap_or_else(|e| e.into_inner());
                            let Some(entry) = registry.get_mut(&rule_id) else { return };
                            if !entry.handle.as_ref().is_some_and(|h| Arc::ptr_eq(&h.target, &shared.target)) {
                                return;
                            }
                            entry.last_error = error.map(PortForwardError::now);
                        }
                        ctx.events.emit(&crate::events::PortForwardsChanged);
                    }
                }
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broken_listener_is_terminal_but_a_new_tunnel_can_be_retried() {
        assert!(!retryable(&AppError::unavailable("port_forward.accept_failed")));
        assert!(retryable(
            &AppError::unavailable("port_forward.remote_unreachable").retryable(true)
        ));
    }

    #[test]
    fn credentials_and_host_keys_stop_reconnection() {
        assert!(!retryable(&AppError::auth("ssh.auth_incomplete")));
        assert!(!retryable(
            &AppError::unavailable("ssh.host_key_changed")
                .param("host", "example.org")
                .param("port", 22)
        ));
        assert!(!retryable(
            &AppError::validation("ssh.key_not_found").param("path", "id_ed25519")
        ));
        assert!(retryable(&AppError::unavailable("ssh.disconnected")));
        assert!(retryable(&AppError::not_found("port_forward.container_changed")));
    }
}
