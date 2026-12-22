use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use bollard::models::{ContainerCpuStats, ContainerStatsResponse};
use bollard::query_parameters::StatsOptions;
use futures_util::StreamExt;
use tokio::time::timeout;

use super::client::{DockerClient, map_bollard_error};
use crate::{AppError, AppResult};

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct ContainerStats {
    pub cpu_percent: f64,
    pub mem_percent: f64,
    pub mem_usage: String,
    pub mem_limit: String,
    pub mem: String,
    pub net_rx: String,
    pub net_tx: String,
    pub net: String,
    pub blk_read: String,
    pub blk_write: String,
    pub blk: String,
}

#[derive(Default)]
pub(super) struct Samples(Mutex<HashMap<String, (Instant, ContainerCpuStats)>>);

impl Samples {
    fn swap(&self, id: &str, frame: &ContainerStatsResponse) -> Option<ContainerCpuStats> {
        let current = frame.cpu_stats.as_ref()?;
        let mut samples = self.0.lock().unwrap_or_else(|e| e.into_inner());
        samples.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
        samples
            .insert(id.to_owned(), (Instant::now(), current.clone()))
            .map(|(_, stats)| stats)
    }
}

fn cpu_delta(current: &ContainerCpuStats, previous: &ContainerCpuStats) -> Option<f64> {
    let base = previous.system_cpu_usage?;
    let elapsed = current.system_cpu_usage?.checked_sub(base)?;
    if base == 0 || elapsed == 0 {
        return None;
    }
    let usage = current.cpu_usage.as_ref()?;
    let delta = usage
        .total_usage?
        .checked_sub(previous.cpu_usage.as_ref()?.total_usage?)?;
    let cpus = current
        .online_cpus
        .filter(|n| *n > 0)
        .unwrap_or_else(|| usage.percpu_usage.as_ref().map_or(1, |v| v.len().max(1) as u32));
    Some((delta as f64 / elapsed as f64 * cpus as f64 * 1000.0).round() / 10.0)
}

/// None means no usable interval. A genuine idle interval yields Some(0.0).
pub fn cpu_percent(frame: &ContainerStatsResponse, previous: Option<&ContainerCpuStats>) -> Option<f64> {
    let current = frame.cpu_stats.as_ref()?;
    frame
        .precpu_stats
        .as_ref()
        .and_then(|prev| cpu_delta(current, prev))
        .or_else(|| cpu_delta(current, previous?))
}

impl DockerClient {
    pub async fn container_stats(&self, id: &str, sample_two_frames: bool) -> AppResult<ContainerStats> {
        let (frame, cpu) = self.stats_frame(id, sample_two_frames).await?;
        Ok(compute_stats(frame, cpu))
    }

    pub(crate) async fn metric_sample(&self, env_id: &str, id: &str) -> AppResult<crate::db::metrics::MetricSample> {
        let (frame, cpu_percent) = self.stats_frame(id, true).await?;
        let (usage, limit, _) = memory(&frame);
        let (rx, tx) = net_totals(&frame);
        let (read, write) = blk_totals(&frame);
        Ok(crate::db::metrics::MetricSample {
            id: 0,
            environment_id: env_id.to_owned(),
            container_id: Some(id.to_owned()),
            cpu_percent,
            mem_used_bytes: usage as i64,
            mem_limit_bytes: limit as i64,
            net_rx_bytes: rx as i64,
            net_tx_bytes: tx as i64,
            blk_read_bytes: read as i64,
            blk_write_bytes: write as i64,
            sampled_at: chrono::Utc::now().timestamp(),
        })
    }

    async fn stats_frame(&self, id: &str, sample_two_frames: bool) -> AppResult<(ContainerStatsResponse, f64)> {
        let docker = self.docker_streaming().await?;
        let one_shot = StatsOptions {
            stream: false,
            one_shot: true,
        };
        let frame = timeout(Duration::from_secs(5), docker.stats(id, Some(one_shot)).next())
            .await
            .map_err(|_| AppError::timeout("docker.request_timeout").retryable(true))?
            .ok_or_else(|| AppError::unavailable("container.stats_empty"))?
            .map_err(map_bollard_error)?;
        let previous = self.samples.swap(id, &frame);
        let cpu = cpu_percent(&frame, previous.as_ref());
        if cpu.is_none() && sample_two_frames {
            let sample = async {
                let mut stream = docker.stats(
                    id,
                    Some(StatsOptions {
                        stream: true,
                        one_shot: false,
                    }),
                );
                let first = stream.next().await?.ok()?;
                let second = stream.next().await?.ok()?;
                let cpu = cpu_percent(&second, first.cpu_stats.as_ref())?;
                Some((second, cpu))
            };
            if let Ok(Some((second, percent))) = timeout(Duration::from_secs(3), sample).await {
                self.samples.swap(id, &second);
                return Ok((second, percent));
            }
        }
        Ok((frame, cpu.unwrap_or_default()))
    }
}

fn format_bytes_u64(bytes: u64) -> String {
    let mut value = bytes as f64;
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    for unit in ["KiB", "MiB", "GiB", "TiB"] {
        value /= 1024.0;
        if value < 1024.0 || unit == "TiB" {
            return format!("{value:.2} {unit}");
        }
    }
    unreachable!()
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
        .map(|nets| {
            nets.values().fold((0u64, 0u64), |(rx, tx), n| {
                (rx + n.rx_bytes.unwrap_or(0), tx + n.tx_bytes.unwrap_or(0))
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
                    (r + value, w)
                } else if op.eq_ignore_ascii_case("write") {
                    (r, w + value)
                } else {
                    (r, w)
                }
            })
        })
        .unwrap_or((0, 0))
}

fn compute_stats(raw: ContainerStatsResponse, cpu_percent: f64) -> ContainerStats {
    let (mem_usage, mem_limit, mem_percent) = memory(&raw);
    let (net_rx, net_tx) = net_totals(&raw);
    let (blk_read, blk_write) = blk_totals(&raw);

    ContainerStats {
        cpu_percent,
        mem_percent,
        mem_usage: format_bytes_u64(mem_usage),
        mem_limit: format_bytes_u64(mem_limit),
        mem: format!("{} / {}", format_bytes_u64(mem_usage), format_bytes_u64(mem_limit)),
        net_rx: format_bytes_u64(net_rx),
        net_tx: format_bytes_u64(net_tx),
        net: format!("{} / {}", format_bytes_u64(net_rx), format_bytes_u64(net_tx)),
        blk_read: format_bytes_u64(blk_read),
        blk_write: format_bytes_u64(blk_write),
        blk: format!("{} / {}", format_bytes_u64(blk_read), format_bytes_u64(blk_write)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn frame(total: u64, system: u64) -> ContainerStatsResponse {
        serde_json::from_value(
            json!({"cpu_stats":{"cpu_usage":{"total_usage":total},"system_cpu_usage":system,"online_cpus":4}}),
        )
        .unwrap()
    }

    #[test]
    fn two_frames_handle_missing_equal_and_reset_counters() {
        let first = frame(100, 1000);
        let previous = first.cpu_stats.as_ref();
        let mut second = frame(200, 1800);
        assert_eq!(cpu_percent(&second, None), None);
        assert_eq!(cpu_percent(&second, previous), Some(50.0));
        second.precpu_stats = second.cpu_stats.clone();
        assert_eq!(cpu_percent(&second, None), None);
        assert_eq!(cpu_percent(&second, previous), Some(50.0));
        second.precpu_stats = previous.cloned();
        assert_eq!(cpu_percent(&second, None), Some(50.0));
        assert_eq!(cpu_percent(&frame(100, 1800), previous), Some(0.0));
        assert_eq!(cpu_percent(&frame(20, 1800), previous), None);
    }
}
