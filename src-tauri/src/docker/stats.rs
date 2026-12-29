use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use bollard::models::{ContainerCpuStats, ContainerStatsResponse};
use bollard::query_parameters::StatsOptions;
use futures_util::StreamExt;
use tokio::time::timeout;

use super::client::DockerClient;
use crate::utils::{
    formatting::format_bytes_u64,
    metrics::{MAX_SAMPLE_GAP_SECS, NetworkCounters},
};
use crate::{AppError, AppResult};

#[derive(Debug, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct ContainerInlineStats {
    pub container_id: String,
    pub awaiting_delta: bool,
    pub cpu_percent: Option<f64>,
    pub mem_percent: f64,
    #[specta(type = specta_typescript::Number)]
    pub mem_used_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub mem_limit_bytes: u64,
    pub mem_usage: String,
    pub mem_limit: String,
    #[specta(type = specta_typescript::Number)]
    pub net_rx_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub net_tx_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub blk_read_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub blk_write_bytes: u64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct ContainerStatsPoint {
    #[specta(type = specta_typescript::Number)]
    pub sampled_at: i64,
    pub awaiting_delta: bool,
    pub cpu_percent: Option<f64>,
    #[specta(type = specta_typescript::Number)]
    pub mem_used_bytes: u64,
    pub mem_percent: f64,
    pub rx_per_sec: Option<f64>,
    pub tx_per_sec: Option<f64>,
    #[specta(type = specta_typescript::Number)]
    pub blk_read_bytes: u64,
    #[specta(type = specta_typescript::Number)]
    pub blk_write_bytes: u64,
}

type Network = HashMap<String, NetworkCounters>;

// Keep only the last counters on this connection, including frames read for visible list rows.
struct Baseline {
    captured: Instant,
    at_ms: i64,
    cpu: Option<CpuCounters>,
    network: Network,
}

struct Rates {
    awaiting_delta: bool,
    cpu: Option<f64>,
    network: Option<(f64, f64)>,
}

#[derive(Default)]
pub(super) struct Samples(Mutex<HashMap<String, Baseline>>);

impl Samples {
    fn record(&self, id: &str, frame: &mut ContainerStatsResponse, include_network_rates: bool) -> Rates {
        let at_ms = frame
            .read
            .as_deref()
            .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
            .map_or_else(|| chrono::Utc::now().timestamp_millis(), |time| time.timestamp_millis());
        let network: Network = frame
            .networks
            .take()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|(name, net)| {
                Some((
                    name,
                    NetworkCounters {
                        at_ms,
                        rx: net.rx_bytes?,
                        tx: net.tx_bytes?,
                    },
                ))
            })
            .collect();
        let mut samples = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let captured = Instant::now();
        samples.retain(|_, sample| {
            captured.duration_since(sample.captured) <= Duration::from_secs(MAX_SAMPLE_GAP_SECS as u64)
        });
        // The list requests short IDs while details use full IDs. Docker returns the full ID.
        let key = frame.id.as_deref().filter(|id| !id.is_empty()).unwrap_or(id);
        let previous = samples.get(key);
        // A slow list request can finish after a newer detail request.
        if previous.is_some_and(|old| at_ms <= old.at_ms) {
            return Rates {
                awaiting_delta: false,
                cpu: cpu_percent(frame, None),
                network: None,
            };
        }
        let cpu = cpu_percent(frame, previous.and_then(|old| old.cpu));
        let counters = frame.cpu_stats.as_ref().and_then(CpuCounters::read);
        let needs_delta = if include_network_rates {
            cpu.is_none() || !network.is_empty()
        } else {
            cpu.is_none() && counters.is_some_and(|c| c.system > 0)
        };
        let rates = Rates {
            awaiting_delta: previous.is_none() && needs_delta,
            cpu,
            network: if include_network_rates {
                previous.and_then(|old| network_rates(&network, &old.network))
            } else {
                None
            },
        };
        samples.insert(
            key.to_owned(),
            Baseline {
                captured,
                at_ms,
                cpu: counters,
                network,
            },
        );
        rates
    }
}

fn network_rates(current: &Network, previous: &Network) -> Option<(f64, f64)> {
    // Do not compare totals across a network attach, detach or counter reset.
    if current.is_empty() || current.len() != previous.len() {
        return None;
    }
    current.iter().try_fold((0., 0.), |(rx, tx), (name, counters)| {
        let (down, up) = counters.rates_since(*previous.get(name)?)?;
        Some((rx + down, tx + up))
    })
}

#[derive(Clone, Copy)]
struct CpuCounters {
    system: u64,
    total: u64,
}

impl CpuCounters {
    fn read(stats: &ContainerCpuStats) -> Option<Self> {
        Some(Self {
            system: stats.system_cpu_usage?,
            total: stats.cpu_usage.as_ref()?.total_usage?,
        })
    }
}

fn cpu_delta(current: &ContainerCpuStats, previous: CpuCounters) -> Option<f64> {
    let elapsed = current.system_cpu_usage?.checked_sub(previous.system)?;
    if previous.system == 0 || elapsed == 0 {
        return None;
    }
    let usage = current.cpu_usage.as_ref()?;
    let delta = usage.total_usage?.checked_sub(previous.total)?;
    let cpus = current
        .online_cpus
        .filter(|n| *n > 0)
        .unwrap_or_else(|| usage.percpu_usage.as_ref().map_or(1, |v| v.len().max(1) as u32));
    Some((delta as f64 / elapsed as f64 * cpus as f64 * 1000.0).round() / 10.0)
}

/// None means no usable interval. A genuine idle interval yields Some(0.0).
fn cpu_percent(frame: &ContainerStatsResponse, previous: Option<CpuCounters>) -> Option<f64> {
    let current = frame.cpu_stats.as_ref()?;
    frame
        .precpu_stats
        .as_ref()
        .and_then(CpuCounters::read)
        .and_then(|prev| cpu_delta(current, prev))
        .or_else(|| cpu_delta(current, previous?))
}

impl DockerClient {
    pub(crate) async fn container_inline_stats(&self, container_id: String) -> AppResult<ContainerInlineStats> {
        let mut frame = self.stats_frame(&container_id).await?;
        let (net_rx_bytes, net_tx_bytes) = net_totals(&frame);
        let (blk_read_bytes, blk_write_bytes) = blk_totals(&frame);
        let rates = self.samples.record(&container_id, &mut frame, false);
        let (used, limit, mem_percent) = memory(&frame);
        Ok(ContainerInlineStats {
            container_id,
            awaiting_delta: rates.awaiting_delta,
            cpu_percent: rates.cpu,
            mem_percent,
            mem_used_bytes: used,
            mem_limit_bytes: limit,
            mem_usage: format_bytes_u64(used),
            mem_limit: format_bytes_u64(limit),
            net_rx_bytes,
            net_tx_bytes,
            blk_read_bytes,
            blk_write_bytes,
        })
    }

    pub(crate) async fn container_stats_point(&self, id: &str) -> AppResult<ContainerStatsPoint> {
        let mut frame = self.stats_frame(id).await?;
        let rates = self.samples.record(id, &mut frame, true);
        let (mem_used_bytes, _, mem_percent) = memory(&frame);
        let (rx_per_sec, tx_per_sec) = rates.network.unzip();
        let (blk_read_bytes, blk_write_bytes) = blk_totals(&frame);
        Ok(ContainerStatsPoint {
            sampled_at: chrono::Utc::now().timestamp(),
            awaiting_delta: rates.awaiting_delta,
            cpu_percent: rates.cpu,
            mem_used_bytes,
            mem_percent,
            rx_per_sec,
            tx_per_sec,
            blk_read_bytes,
            blk_write_bytes,
        })
    }

    async fn stats_frame(&self, id: &str) -> AppResult<ContainerStatsResponse> {
        let docker = self.docker().await?;
        let one_shot = StatsOptions {
            stream: false,
            one_shot: true,
        };
        Ok(timeout(Duration::from_secs(5), docker.stats(id, Some(one_shot)).next())
            .await
            .map_err(|_| AppError::timeout("docker.request_timeout").retryable(true))?
            .ok_or_else(|| AppError::unavailable("container.stats_empty"))??)
    }
}

fn memory(raw: &ContainerStatsResponse) -> (u64, u64, f64) {
    let usage = raw.memory_stats.as_ref().and_then(|stats| stats.usage).unwrap_or(0);
    let cache = raw
        .memory_stats
        .as_ref()
        .and_then(|stats| stats.stats.as_ref())
        .and_then(|s| s.get("cache").or(s.get("inactive_file")).copied())
        .unwrap_or(0);
    let mem_usage = usage.saturating_sub(cache);
    let mem_limit = raw.memory_stats.as_ref().and_then(|stats| stats.limit).unwrap_or(0);
    let mem_percent = if mem_limit == 0 {
        0.0
    } else {
        (mem_usage as f64 / mem_limit as f64 * 1000.0).round() / 10.0
    };
    (mem_usage, mem_limit, mem_percent)
}

fn net_totals(raw: &ContainerStatsResponse) -> (u64, u64) {
    raw.networks
        .as_ref()
        .map(|networks| {
            networks.values().fold((0u64, 0u64), |(rx, tx), net| {
                (
                    rx.saturating_add(net.rx_bytes.unwrap_or(0)),
                    tx.saturating_add(net.tx_bytes.unwrap_or(0)),
                )
            })
        })
        .unwrap_or((0, 0))
}

fn blk_totals(raw: &ContainerStatsResponse) -> (u64, u64) {
    raw.blkio_stats
        .as_ref()
        .and_then(|stats| stats.io_service_bytes_recursive.as_ref())
        .map(|entries: &Vec<_>| {
            entries.iter().fold((0u64, 0u64), |(r, w), e| {
                let op = e.op.as_deref().unwrap_or_default();
                let value = e.value.unwrap_or(0);
                if op.eq_ignore_ascii_case("read") {
                    (r.saturating_add(value), w)
                } else if op.eq_ignore_ascii_case("write") {
                    (r, w.saturating_add(value))
                } else {
                    (r, w)
                }
            })
        })
        .unwrap_or((0, 0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn container_rates_sum_interfaces_only_over_matching_intervals() {
        let mut previous = Network::new();
        let mut record = |at_ms, names: &[&str], rx| {
            let current = names
                .iter()
                .map(|name| ((*name).to_string(), NetworkCounters { at_ms, rx, tx: 20 }))
                .collect();
            let result = network_rates(&current, &previous).unzip();
            previous = current;
            result
        };
        let both = &["eth0", "eth1"];
        assert_eq!(record(1100, both, 100), (None, None));
        assert_eq!(record(3600, both, 350), (Some(200.), Some(0.)));
        assert_eq!(record(3600, both, 350), (None, None));
        assert_eq!(record(4600, &["eth1"], 550), (None, None));
        assert_eq!(record(6600, &["eth2"], 850), (None, None));
        assert_eq!(record(8600, &["eth2"], 5), (None, None));
        assert_eq!(record(19000, &["eth2"], 5000), (None, None));
        assert_eq!(record(21000, &[], 0), (None, None));
    }

    fn frame(total: u64, system: u64) -> ContainerStatsResponse {
        serde_json::from_value(
            json!({"cpu_stats":{"cpu_usage":{"total_usage":total},"system_cpu_usage":system,"online_cpus":4}}),
        )
        .unwrap()
    }

    #[test]
    fn inline_stats_only_request_a_second_frame_for_a_usable_cpu_baseline() {
        let samples = Samples::default();
        let mut first = frame(100, 1000);
        first.read = Some("2026-01-01T00:00:00Z".into());
        assert!(samples.record("cold", &mut first, false).awaiting_delta);
        let next = samples.record("cold", &mut frame(100, 1800), false);
        assert_eq!(next.cpu, Some(0.0));
        assert!(!next.awaiting_delta);

        let mut ready = frame(200, 1800);
        ready.precpu_stats = first.cpu_stats;
        ready.networks = serde_json::from_value(json!({"eth0": {"rx_bytes": 20, "tx_bytes": 10}})).unwrap();
        let rates = samples.record("ready", &mut ready, false);
        assert_eq!(rates.cpu, Some(50.0));
        assert!(!rates.awaiting_delta);
        assert!(!samples.record("missing", &mut frame(0, 0), false).awaiting_delta);
    }

    #[test]
    fn late_or_duplicate_frames_do_not_replace_the_latest_counters() {
        let samples = Samples::default();
        let record = |second, total, system| {
            let mut value = frame(total, system);
            value.read = Some(format!("2026-01-01T00:00:0{second}Z"));
            samples.record("api", &mut value, true)
        };
        assert!(record(2, 100, 1000).awaiting_delta);
        assert_eq!(record(1, 10, 500).cpu, None);
        assert_eq!(record(2, 20, 700).cpu, None);
        let next = record(3, 200, 1800);
        assert!(!next.awaiting_delta);
        assert_eq!(next.cpu, Some(50.));
        assert!(!record(4, 200, 1800).awaiting_delta);
    }

    #[test]
    fn two_frames_handle_missing_equal_and_reset_counters() {
        let first = frame(100, 1000);
        let previous = first.cpu_stats.as_ref().and_then(CpuCounters::read);
        let mut second = frame(200, 1800);
        assert_eq!(cpu_percent(&second, None), None);
        assert_eq!(cpu_percent(&second, previous), Some(50.0));
        second.precpu_stats = second.cpu_stats.clone();
        assert_eq!(cpu_percent(&second, None), None);
        assert_eq!(cpu_percent(&second, previous), Some(50.0));
        second.precpu_stats = first.cpu_stats;
        assert_eq!(cpu_percent(&second, None), Some(50.0));
        assert_eq!(cpu_percent(&frame(100, 1800), previous), Some(0.0));
        assert_eq!(cpu_percent(&frame(20, 1800), previous), None);
    }

    #[test]
    fn net_and_blk_totals_sum_all_matching_entries() {
        let stats: ContainerStatsResponse = serde_json::from_value(json!({
            "networks": {
                "eth0": {"rx_bytes": 100, "tx_bytes": 40},
                "eth1": {"rx_bytes": 250, "tx_bytes": 60}
            },
            "blkio_stats": {
                "io_service_bytes_recursive": [
                    {"op": "read", "value": 1024},
                    {"op": "Read", "value": 512},
                    {"op": "Write", "value": 2048},
                    {"op": "Total", "value": 3584}
                ]
            }
        }))
        .unwrap();
        assert_eq!(net_totals(&stats), (350, 100));
        assert_eq!(blk_totals(&stats), (1536, 2048));

        let empty: ContainerStatsResponse = serde_json::from_value(json!({})).unwrap();
        assert_eq!(net_totals(&empty), (0, 0));
        assert_eq!(blk_totals(&empty), (0, 0));
    }
}
