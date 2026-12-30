use std::collections::BTreeSet;
use std::sync::atomic::Ordering;
use std::time::Instant;

use crate::AppState;
use network_interface::{NetworkInterface, NetworkInterfaceConfig};
use tokio::time::MissedTickBehavior;

use super::types::{ForwardSpeed, ForwardStatus};
use crate::config::timeouts::PORT_FORWARD_SPEED_TICK;
use crate::error::{AppError, AppResult};
use crate::events::{ForwardTraffic, PortForwardsChanged};
use crate::features::port_forward::types::{LocalAddress, PortForward, PortForwardRule};
use crate::runtime::PortForwardRuntimeState;

const SPEED_EMA_ALPHA: f64 = 0.4;
const SPEED_FLOOR_BPS: f64 = 1.0;

fn smooth(previous: f64, instant: f64) -> f64 {
    let next = SPEED_EMA_ALPHA * instant + (1.0 - SPEED_EMA_ALPHA) * previous;
    if next < SPEED_FLOOR_BPS { 0.0 } else { next }
}

pub(super) fn sample_runtime_speeds(runtime_state: &mut PortForwardRuntimeState, now: Instant) {
    let Some(handle) = runtime_state.handle.as_ref() else {
        runtime_state.last_sample_at = None;
        runtime_state.tx_speed_bps = 0.0;
        runtime_state.rx_speed_bps = 0.0;
        return;
    };

    let tx = handle.tx_bytes.load(Ordering::Relaxed);
    let rx = handle.rx_bytes.load(Ordering::Relaxed);

    if let Some(last_at) = runtime_state.last_sample_at {
        let dt = now.duration_since(last_at).as_secs_f64();
        if dt > 0.0 {
            let tx_instant = tx.saturating_sub(runtime_state.last_tx_bytes) as f64 / dt;
            let rx_instant = rx.saturating_sub(runtime_state.last_rx_bytes) as f64 / dt;
            runtime_state.tx_speed_bps = smooth(runtime_state.tx_speed_bps, tx_instant);
            runtime_state.rx_speed_bps = smooth(runtime_state.rx_speed_bps, rx_instant);
        }
    }
    runtime_state.last_sample_at = Some(now);
    runtime_state.last_tx_bytes = tx;
    runtime_state.last_rx_bytes = rx;
}

pub(super) fn runtime_state_to_port_forward(
    rule: &PortForwardRule,
    runtime_state: &PortForwardRuntimeState,
) -> PortForward {
    let handle = runtime_state.handle.as_ref();
    let (status, last_error) = status(runtime_state);
    PortForward {
        id: rule.id.clone(),
        environment_id: rule.environment_id.clone(),
        target_kind: rule.target_kind,
        remote_host: rule.remote_host.clone(),
        container_id: rule.container_id.clone(),
        container_name: rule.container_name.clone(),
        auto_start: rule.auto_start,
        container_port: rule.container_port,
        bind_address: rule.bind_address.clone(),
        local_port: rule.local_port,
        target: handle.map(|h| h.target.read().unwrap_or_else(|e| e.into_inner()).clone()),
        active_connections: handle.map_or(0, |h| h.active_connections.load(Ordering::Relaxed)),
        tx_total_bytes: handle.map_or(0, |h| h.tx_bytes.load(Ordering::Relaxed)),
        rx_total_bytes: handle.map_or(0, |h| h.rx_bytes.load(Ordering::Relaxed)),
        bound_port: handle.map(|h| h.local_port),
        status,
        last_error,
    }
}

fn status(state: &PortForwardRuntimeState) -> (ForwardStatus, Option<super::types::PortForwardError>) {
    if state.pending.is_some() {
        return (ForwardStatus::Starting, None);
    }
    if state.handle.is_none() {
        return (
            if state.last_error.is_some() {
                ForwardStatus::Failed
            } else {
                ForwardStatus::Stopped
            },
            state.last_error.clone(),
        );
    }
    if state.warmup_retrying {
        return (
            if state.last_error.is_some() {
                ForwardStatus::Reconnecting
            } else {
                ForwardStatus::Starting
            },
            state.last_error.clone(),
        );
    }
    (ForwardStatus::Listening, state.last_error.clone())
}

pub fn spawn_speed_sampler(ctx: std::sync::Arc<AppState>) {
    let weak = std::sync::Arc::downgrade(&ctx);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(PORT_FORWARD_SPEED_TICK);
        let mut had_samples = false;
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            let Some(ctx) = weak.upgrade() else { break };
            let mut runtime = ctx.runtime.port_forwards.write().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            let mut samples = Vec::new();
            let mut changed = false;
            for (id, entry) in runtime.iter_mut() {
                if entry
                    .handle
                    .as_ref()
                    .and_then(|h| h.join.as_ref())
                    .is_some_and(|j| j.is_finished())
                {
                    changed = true;
                    entry.handle = None;
                    entry.last_error = Some(super::types::PortForwardError::now(AppError::unavailable(
                        "port_forward.listener_closed",
                    )));
                }
                if let Some(handle) = &entry.handle {
                    let active_connections = handle.active_connections.load(Ordering::Relaxed);
                    sample_runtime_speeds(entry, now);
                    samples.push(ForwardSpeed {
                        id: id.clone(),
                        active_connections,
                        tx_total_bytes: entry.last_tx_bytes,
                        rx_total_bytes: entry.last_rx_bytes,
                        tx: entry.tx_speed_bps,
                        rx: entry.rx_speed_bps,
                    });
                }
            }
            drop(runtime);
            if changed {
                ctx.events.emit(&PortForwardsChanged);
            }
            let has_samples = !samples.is_empty();
            if has_samples || had_samples {
                ctx.events.emit(&ForwardTraffic { samples });
            }
            had_samples = has_samples;
        }
    });
}

pub fn list_local_addresses() -> AppResult<Vec<LocalAddress>> {
    let interfaces = NetworkInterface::show()
        .map_err(|e| AppError::internal("port_forward.interfaces_list_failed").with_source(e))?;

    let mut seen = BTreeSet::new();
    let mut result: Vec<LocalAddress> = Vec::new();

    result.push(LocalAddress {
        ip: "0.0.0.0".into(),
        name: "port_forward.all_interfaces".into(),
    });
    seen.insert("0.0.0.0".to_string());

    for iface in &interfaces {
        for addr in &iface.addr {
            let ip_str = addr.ip().to_string();
            if seen.contains(&ip_str) || ip_str.contains(':') {
                continue;
            }
            seen.insert(ip_str.clone());
            let label = if ip_str == "127.0.0.1" {
                format!("{ip_str} (localhost)")
            } else {
                format!("{ip_str} ({})", iface.name)
            };
            result.push(LocalAddress {
                ip: ip_str,
                name: label,
            });
        }
    }

    if !seen.contains("127.0.0.1") {
        result.push(LocalAddress {
            ip: "127.0.0.1".into(),
            name: "127.0.0.1 (localhost)".into(),
        });
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::AtomicU64;
    use std::time::Duration;

    use tokio::sync::watch;

    use super::*;
    use crate::runtime::PortForwardRuntimeHandle;

    async fn running_state() -> (PortForwardRuntimeState, Arc<AtomicU64>, Arc<AtomicU64>) {
        let tx_bytes = Arc::new(AtomicU64::new(0));
        let rx_bytes = Arc::new(AtomicU64::new(0));
        let (stop_tx, _rx) = watch::channel(false);
        let state = PortForwardRuntimeState {
            handle: Some(PortForwardRuntimeHandle {
                stop_tx,
                join: None,
                listener: Arc::new(tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap()),
                target: Arc::new(std::sync::RwLock::new(super::super::types::ForwardTarget {
                    container_port: 80,
                    port: 80,
                    host: "127.0.0.1".into(),
                    published: false,
                })),
                local_port: 8080,
                tx_bytes: Arc::clone(&tx_bytes),
                rx_bytes: Arc::clone(&rx_bytes),
                active_connections: Arc::default(),
            }),
            ..PortForwardRuntimeState::default()
        };
        (state, tx_bytes, rx_bytes)
    }

    /// 第一次采样只能建立基线：没有上一次的时间点，算不出速率
    #[tokio::test]
    async fn first_sample_only_seeds_the_baseline() {
        let (mut state, tx, _rx) = running_state().await;
        tx.store(1_000, Ordering::Relaxed);

        sample_runtime_speeds(&mut state, Instant::now());

        assert_eq!(state.tx_speed_bps, 0.0);
        assert_eq!(state.last_tx_bytes, 1_000);
        assert!(state.last_sample_at.is_some());
    }

    #[tokio::test]
    async fn burst_decays_smoothly_instead_of_snapping_to_zero() {
        let (mut state, tx, _rx) = running_state().await;
        let start = Instant::now();
        sample_runtime_speeds(&mut state, start);

        // 一秒内来了 500 KB，之后彻底空闲
        tx.store(500_000, Ordering::Relaxed);
        sample_runtime_speeds(&mut state, start + Duration::from_secs(1));
        let peak = state.tx_speed_bps;
        assert!(peak > 0.0 && peak < 500_000.0, "EMA 应该削峰，实际 {peak}");

        let mut previous = peak;
        for tick in 2..=6 {
            sample_runtime_speeds(&mut state, start + Duration::from_secs(tick));
            assert!(
                state.tx_speed_bps < previous,
                "第 {tick} 个 tick 应继续衰减：{previous} -> {}",
                state.tx_speed_bps
            );
            previous = state.tx_speed_bps;
        }
        assert!(
            previous < peak / 4.0,
            "六个 tick 后应衰减到峰值 1/4 以下，实际 {previous}"
        );
    }

    #[tokio::test]
    async fn steady_traffic_converges_to_the_real_rate() {
        let (mut state, tx, _rx) = running_state().await;
        let start = Instant::now();
        sample_runtime_speeds(&mut state, start);

        // 持续 100 KB/s
        for tick in 1..=30 {
            tx.store(100_000 * tick, Ordering::Relaxed);
            sample_runtime_speeds(&mut state, start + Duration::from_secs(tick));
        }
        assert!(
            (state.tx_speed_bps - 100_000.0).abs() < 1_000.0,
            "应收敛到 100 KB/s，实际 {}",
            state.tx_speed_bps
        );
    }

    #[tokio::test]
    async fn decays_all_the_way_to_zero() {
        let (mut state, tx, _rx) = running_state().await;
        let start = Instant::now();
        sample_runtime_speeds(&mut state, start);
        tx.store(10_000, Ordering::Relaxed);
        sample_runtime_speeds(&mut state, start + Duration::from_secs(1));

        for tick in 2..=40 {
            sample_runtime_speeds(&mut state, start + Duration::from_secs(tick));
        }
        // 不留 0.3 B/s 的尾巴
        assert_eq!(state.tx_speed_bps, 0.0);
    }

    #[tokio::test]
    async fn stopped_rule_reports_zero_and_forgets_the_baseline() {
        let (mut state, tx, _rx) = running_state().await;
        let start = Instant::now();
        sample_runtime_speeds(&mut state, start);
        tx.store(500_000, Ordering::Relaxed);
        sample_runtime_speeds(&mut state, start + Duration::from_secs(1));
        assert!(state.tx_speed_bps > 0.0);

        state.handle = None;
        sample_runtime_speeds(&mut state, start + Duration::from_secs(2));

        assert_eq!(state.tx_speed_bps, 0.0);
        assert_eq!(state.rx_speed_bps, 0.0);
        assert!(state.last_sample_at.is_none());
    }

    #[tokio::test]
    async fn sampler_emits_one_empty_event_after_last_listener_stops() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [1; 32]).await?);
        let mut events = ctx.events.listen::<ForwardTraffic>();
        let (state, tx, _) = running_state().await;
        tx.store(42, Ordering::Relaxed);
        ctx.runtime.port_forwards.write().unwrap().insert("test".into(), state);
        spawn_speed_sampler(ctx.clone());
        let first = tokio::time::timeout(PORT_FORWARD_SPEED_TICK * 3, events.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(first.samples[0].tx_total_bytes, 42);
        ctx.runtime.port_forwards.write().unwrap().clear();
        let last = tokio::time::timeout(PORT_FORWARD_SPEED_TICK * 3, events.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(last.samples.is_empty());
        assert!(
            tokio::time::timeout(PORT_FORWARD_SPEED_TICK * 2, events.recv())
                .await
                .is_err()
        );
        Ok(())
    }

    #[tokio::test]
    async fn binding_and_health_are_independent_of_saved_configuration() {
        let (mut state, _, _) = running_state().await;
        let rule = PortForwardRule {
            id: "a".into(),
            environment_id: "env".into(),
            target_kind: Default::default(),
            remote_host: None,
            container_id: "id".into(),
            container_name: "app".into(),
            auto_start: false,
            container_port: 80,
            bind_address: "127.0.0.1".into(),
            local_port: 0,
        };
        let handle = state.handle.as_ref().unwrap();
        handle.active_connections.store(2, Ordering::Relaxed);
        handle.tx_bytes.store(500, Ordering::Relaxed);
        handle.rx_bytes.store(300, Ordering::Relaxed);
        handle.target.write().unwrap().host = "10.1.1.2".into();
        let view = runtime_state_to_port_forward(&rule, &state);
        assert_eq!(
            (view.active_connections, view.tx_total_bytes, view.rx_total_bytes),
            (2, 500, 300)
        );
        assert_eq!(view.target.unwrap().host, "10.1.1.2");
        assert_eq!(
            (view.local_port, view.bound_port, view.status),
            (0, Some(8080), ForwardStatus::Listening)
        );
        state.warmup_retrying = true;
        assert_eq!(status(&state).0, ForwardStatus::Starting);
        state.last_error = Some(crate::features::port_forward::types::PortForwardError::now(
            AppError::unavailable("port_forward.remote_unreachable"),
        ));
        assert_eq!(status(&state).0, ForwardStatus::Reconnecting);
        state.warmup_retrying = false;
        let listening = runtime_state_to_port_forward(&rule, &state);
        assert_eq!(listening.status, ForwardStatus::Listening);
        assert_eq!(
            listening.last_error.unwrap().error.code,
            "port_forward.remote_unreachable"
        );
        state.handle = None;
        state.last_error = Some(super::super::types::PortForwardError::now(AppError::unavailable(
            "port_forward.accept_failed",
        )));
        assert_eq!(status(&state).0, ForwardStatus::Failed);
    }
}
