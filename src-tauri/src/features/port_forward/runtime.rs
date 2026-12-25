use super::bridge::{BridgeShared, accept_loop, error_message};
use super::types::{ForwardTarget, PortForwardError, PortForwardRule};
use crate::config::timeouts::{DOCKER_EVENT_RECONNECT_DELAYS_SECS, PORT_FORWARD_WARMUP_TIMEOUT};
use crate::error::{AppError, AppResult};
use crate::runtime::{PortForwardRuntimeHandle, PortForwardRuntimeState};
use crate::{
    AppState,
    features::environments::types::{Environment, EnvironmentConnection},
};
use log::warn;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};
use tokio::{net::TcpListener, sync::watch};

const LOG_TARGET: &str = "clover_lib::features::port_forward";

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

pub(super) async fn install(ctx: &AppState, id: &str, prepared: Prepared) {
    let Prepared {
        listener,
        port,
        target,
        environment,
    } = prepared;
    remove(ctx, id).await;
    let SshEnvironment { environment, host } = environment;
    let (stop_tx, stop_rx) = watch::channel(false);
    let warmup_stop = stop_tx.subscribe();
    let last_error = Arc::new(Mutex::new(None));
    let tx_bytes = Arc::new(AtomicU64::new(0));
    let rx_bytes = Arc::new(AtomicU64::new(0));
    let join = tokio::spawn(accept_loop(
        listener.clone(),
        Arc::new(BridgeShared {
            pool: ctx.ssh_pool.clone(),
            environment: environment.clone(),
            remote_host: target.host.clone(),
            remote_port: target.port,
            stop_rx,
            last_error: last_error.clone(),
            tx_bytes: tx_bytes.clone(),
            rx_bytes: rx_bytes.clone(),
        }),
    ));
    ctx.runtime
        .port_forwards
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(
            id.into(),
            PortForwardRuntimeState {
                handle: Some(PortForwardRuntimeHandle {
                    stop_tx,
                    join: Some(join),
                    listener,
                    target,
                    local_port: port,
                    tx_bytes,
                    rx_bytes,
                    last_error,
                }),
                warmup_retrying: true,
                last_sample_at: Some(std::time::Instant::now()),
                ..Default::default()
            },
        );
    spawn_environment_warmup(ctx, environment, host, id.into(), warmup_stop);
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

fn spawn_environment_warmup(
    ctx: &AppState,
    environment: Arc<Environment>,
    host: String,
    id: String,
    mut stop: watch::Receiver<bool>,
) {
    let registry = Arc::downgrade(&ctx.runtime);
    let pool = ctx.ssh_pool.clone();
    let events = ctx.events.clone();
    tokio::spawn(async move {
        let mut attempt = 0usize;
        loop {
            let failure = tokio::select! {
                _=stop.changed()=>return,
                result=tokio::time::timeout(PORT_FORWARD_WARMUP_TIMEOUT,pool.warm_up(&environment))=>match result{
                    Ok(Ok(()))=>None,
                    Ok(Err(error))=>Some(error),
                    Err(_)=>Some(AppError::timeout("port_forward.warmup_timeout").param("host",&host).retryable(true)),
                }
            };
            {
                let Some(registry) = registry.upgrade() else { return };
                let mut runtime = registry.port_forwards.write().unwrap_or_else(|e| e.into_inner());
                let Some(entry) = runtime.get_mut(&id) else { return };
                if !entry
                    .handle
                    .as_ref()
                    .is_some_and(|h| h.stop_tx.subscribe().same_channel(&stop))
                {
                    return;
                }
                entry.last_error = failure.clone().map(PortForwardError::now);
                entry.warmup_retrying = failure.is_some();
            }
            // A complete restart can fall between two traffic ticks.
            events.emit(&crate::events::PortForwardsChanged);
            let Some(error) = failure else { return };
            let delay = DOCKER_EVENT_RECONNECT_DELAYS_SECS[attempt.min(DOCKER_EVENT_RECONNECT_DELAYS_SECS.len() - 1)];
            warn!(target:LOG_TARGET,"port forward warmup retry; env_id={} delay_secs={} code={} detail={}",environment.id,delay,error.code,error_message(&error));
            attempt = attempt.saturating_add(1);
            tokio::select! {
                _=stop.changed()=>return,
                _=tokio::time::sleep(std::time::Duration::from_secs(delay))=>{}
            }
        }
    });
}
