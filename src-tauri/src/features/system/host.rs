use super::dashboard_types::{HostDiskUsage, HostMetrics};
use super::host_network::Interfaces;
use crate::{
    AppError, AppResult, AppState,
    transport::{HostExecutor, executor::HostKind},
    utils::metrics::MAX_SAMPLE_GAP_SECS,
};
use std::time::Duration;
use sysinfo::{Disks, MemoryRefreshKind, System};

// One SSH command per tick. Read only the aggregate CPU line, even on large hosts.
const SAMPLE: &str = r#"
export LC_ALL=C
[ -r /proc/stat ] && [ -r /proc/meminfo ] || exit 0
read -r cpu < /proc/stat || exit 1
read -r load < /proc/loadavg
read -r uptime < /proc/uptime
printf '%s\nload %s\nuptime %s\n' "$cpu" "$load" "$uptime"
grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo || exit 1
# Network telemetry is optional, including on minimal systems without iproute2.
awk 'NR > 2 {sub(/:/, " "); print "net", $1, $2, $10}' /proc/net/dev 2>/dev/null
awk '$2 == "00000000" && $8 == "00000000" {print "route4", $0}' /proc/net/route 2>/dev/null
awk '$1 ~ /^0+$/ && $2 == "00" {print "route6", $0}' /proc/net/ipv6_route 2>/dev/null
ip -o addr show 2>/dev/null | awk '$3 == "inet" || $3 == "inet6" {sub(/@.*/, "", $2); sub(/\/.*/, "", $4); print "addr", $2, $4}' 2>/dev/null
exit 0
"#;

#[derive(Default)]
pub(crate) struct HostSampler {
    system: Option<System>,
    previous_ticks: Option<CpuTicks>,
    sampled_at_ms: i64,
    latest: Option<HostMetrics>,
    last_error: Option<AppError>,
}

struct Reading {
    cpu_percent: Option<f64>,
    mem_used_bytes: u64,
    mem_total_bytes: u64,
    load_avg: Option<[f64; 3]>,
    uptime_secs: Option<u64>,
    interfaces: Interfaces,
}

pub async fn get_host_metrics(ctx: &AppState, env_id: String) -> AppResult<Option<HostMetrics>> {
    let history = ctx.runtime.metrics_for(&env_id);
    let env = ctx.environment_context(&env_id).await?;
    let Ok(mut sampler) = history.host.try_lock() else {
        // A manual refresh or remount can share a slow reading without queuing another SSH command.
        let sampler = history.host.lock().await;
        return match &sampler.last_error {
            Some(error) => Err(error.clone()),
            None => Ok(sampler.latest.clone()),
        };
    };
    let result = sampler.collect(env.executor.as_ref()).await;
    sampler.last_error = result.as_ref().err().cloned();
    result
}

impl HostSampler {
    async fn collect(&mut self, executor: &dyn HostExecutor) -> AppResult<Option<HostMetrics>> {
        let now = chrono::Utc::now().timestamp_millis();
        if (0..250).contains(&(now - self.sampled_at_ms)) && self.latest.is_some() {
            return Ok(self.latest.clone());
        }
        let reading = match executor.kind() {
            HostKind::Unsupported => None,
            HostKind::Local => {
                let system = self.system.take();
                let Some((system, reading)) =
                    tokio::task::spawn_blocking(move || system.or_else(|| System::new().ok()).map(local)).await?
                else {
                    self.latest = None;
                    return Ok(None);
                };
                self.system = Some(system);
                reading
            }
            HostKind::Remote => {
                let output = remote(executor, SAMPLE).await?;
                parse(&output, &mut self.previous_ticks)
            }
        };
        let Some(reading) = reading else {
            self.latest = None;
            return Ok(None);
        };
        self.record(chrono::Utc::now().timestamp_millis(), reading);
        Ok(self.latest.clone())
    }

    fn record(&mut self, now_ms: i64, reading: Reading) {
        // CPU usage needs two adjacent observations, even when the host has no network interfaces.
        let continuous =
            self.latest.is_some() && (1..=MAX_SAMPLE_GAP_SECS * 1000).contains(&(now_ms - self.sampled_at_ms));
        let interfaces = self.latest.take().map(|m| m.interfaces).unwrap_or_default();
        self.sampled_at_ms = now_ms;
        self.latest = Some(HostMetrics {
            awaiting_delta: !continuous,
            cpu_percent: if continuous { reading.cpu_percent } else { None },
            mem_percent: percent(reading.mem_used_bytes, reading.mem_total_bytes),
            mem_used_bytes: reading.mem_used_bytes,
            mem_total_bytes: reading.mem_total_bytes,
            load_avg: reading.load_avg,
            uptime_secs: reading.uptime_secs,
            interfaces: reading.interfaces.record(now_ms / 1000, interfaces),
        });
    }
}

async fn remote(executor: &dyn HostExecutor, script: &str) -> AppResult<String> {
    let output = tokio::time::timeout(Duration::from_secs(6), executor.exec(script))
        .await
        .map_err(|_| AppError::timeout("environment.metrics_timeout").retryable(true))??;
    output.checked()
}

fn percent(used: u64, total: u64) -> f64 {
    100. * used.min(total) as f64 / total as f64
}

fn local(mut system: System) -> (System, Option<Reading>) {
    system.refresh_cpu_usage();
    system.refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
    let mem_total_bytes = system.total_memory();
    let reading = (mem_total_bytes > 0).then(|| Reading {
        cpu_percent: Some(f64::from(system.global_cpu_usage()).clamp(0., 100.)),
        mem_total_bytes,
        mem_used_bytes: system.used_memory(),
        load_avg: System::load_average()
            .ok()
            .map(|load| [load.one, load.five, load.fifteen]),
        uptime_secs: System::uptime().ok(),
        interfaces: Interfaces::local(),
    });
    (system, reading)
}

struct CpuTicks {
    total: u64,
    idle: u64,
}

impl CpuTicks {
    fn parse(line: &str) -> Option<Self> {
        // Guest counters are already included in user and nice.
        let values = line
            .strip_prefix("cpu ")?
            .split_whitespace()
            .take(8)
            .map(str::parse::<u64>)
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        let total = values.iter().try_fold(0u64, |a, b| a.checked_add(*b))?;
        let idle = values.get(3)?.checked_add(*values.get(4).unwrap_or(&0))?;
        Some(Self { total, idle })
    }

    fn usage_since(&self, previous: &Self) -> Option<f64> {
        let elapsed = self.total.checked_sub(previous.total).filter(|v| *v > 0)?;
        let idle = self.idle.checked_sub(previous.idle)?;
        Some(percent(elapsed.checked_sub(idle)?, elapsed))
    }
}

fn parse(output: &str, previous: &mut Option<CpuTicks>) -> Option<Reading> {
    let field = |key: &str| output.lines().find_map(|line| line.strip_prefix(key)).map(str::trim);
    let kib = |key: &str| {
        field(key)?
            .split_whitespace()
            .next()?
            .parse::<u64>()
            .ok()?
            .checked_mul(1024)
    };
    let mem_total_bytes = kib("MemTotal:").filter(|v| *v > 0)?;
    let available = kib("MemAvailable:").or_else(|| {
        Some(
            kib("MemFree:")?
                .saturating_add(kib("Cached:").unwrap_or(0))
                .saturating_add(kib("Buffers:").unwrap_or(0)),
        )
    })?;
    let mem_used_bytes = mem_total_bytes.saturating_sub(available);
    let ticks = output.lines().find_map(CpuTicks::parse)?;
    let cpu_percent = previous.as_ref().and_then(|old| ticks.usage_since(old));
    *previous = Some(ticks);
    let number = |v: &str| v.parse::<f64>().ok().filter(|n| n.is_finite() && *n >= 0.);
    let load_avg = field("load ").and_then(|s| {
        let mut parts = s.split_whitespace();
        Some([number(parts.next()?)?, number(parts.next()?)?, number(parts.next()?)?])
    });
    let uptime = field("uptime ").and_then(|s| number(s.split_whitespace().next()?));
    let at_ms = uptime.map_or_else(|| chrono::Utc::now().timestamp_millis(), |v| (v * 1000.).round() as i64);
    Some(Reading {
        cpu_percent,
        mem_used_bytes,
        mem_total_bytes,
        load_avg,
        uptime_secs: uptime.map(|v| v as u64),
        interfaces: Interfaces::parse(output, at_ms),
    })
}

pub async fn get_host_disk_usage(ctx: &AppState, env_id: String) -> AppResult<Option<HostDiskUsage>> {
    let env = ctx.environment_context(&env_id).await?;
    let usage = match env.executor.kind() {
        HostKind::Unsupported => None,
        HostKind::Local => tokio::task::spawn_blocking(local_disk).await?,
        HostKind::Remote => parse_disk(&remote(env.executor.as_ref(), "LC_ALL=C df -kP /").await?),
    };
    Ok(usage)
}

fn disk_usage(used_bytes: u64, total_bytes: u64) -> Option<HostDiskUsage> {
    (total_bytes > 0).then(|| HostDiskUsage {
        used_bytes,
        total_bytes,
        percent: percent(used_bytes, total_bytes),
    })
}

fn local_disk() -> Option<HostDiskUsage> {
    let disks = Disks::new_with_refreshed_list().ok()?;
    let root = std::env::var_os("SystemDrive")
        .map(|mut d| {
            d.push("\\");
            std::path::PathBuf::from(d)
        })
        .unwrap_or_else(|| "/".into());
    let disk = disks.iter().find(|d| d.mount_point() == root)?;
    let total = disk.total_space();
    disk_usage(total.saturating_sub(disk.available_space()), total)
}

fn parse_disk(output: &str) -> Option<HostDiskUsage> {
    output.lines().find_map(|line| {
        let mut cols = line.split_whitespace().rev();
        if cols.next()? != "/" {
            return None;
        }
        let used = cols.nth(2)?.parse::<u64>().ok()?.checked_mul(1024)?;
        let total = cols.next()?.parse::<u64>().ok()?.checked_mul(1024)?;
        disk_usage(used, total)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn docker_only_connections_never_report_local_metrics() {
        let mut sampler = HostSampler::default();
        assert!(
            sampler
                .collect(&crate::transport::UnsupportedHostExecutor)
                .await
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn linux_cpu_uses_adjacent_readings_and_handles_counter_resets() {
        let mut previous = None;
        let mut read = |cpu: &str| {
            parse(
                &format!(
                    "cpu {cpu}\nMemTotal: 8000 kB\nMemAvailable: 3000 kB\nload 0.1 0.5 1.0 1/2 3\nuptime 900.9 23.2\n"
                ),
                &mut previous,
            )
            .unwrap()
        };
        assert_eq!(read("100 0 100 800 0 0 0 0 50 0").cpu_percent, None);
        let m = read("120 0 110 865 5 0 0 0 70 0");
        assert_eq!(m.cpu_percent, Some(30.));
        assert_eq!(m.mem_used_bytes, 5000 * 1024);
        assert_eq!(m.load_avg, Some([0.1, 0.5, 1.]));
        assert_eq!(m.uptime_secs, Some(900));
        assert_eq!(read("0 0 0 1").cpu_percent, None);
        assert_eq!(read("0 0 0 1").cpu_percent, None);
        assert_eq!(read("0 0 0 2").cpu_percent, Some(0.));
    }

    #[test]
    fn parses_memory_and_disk_independently() {
        let mut previous = None;
        assert!(parse("MemTotal: 0 kB", &mut previous).is_none());
        let m = parse(
            "cpu 0 0 0 1\nMemTotal: 10 kB\nMemFree: 4 kB\nload bad\nuptime NaN",
            &mut previous,
        )
        .unwrap();
        assert_eq!((m.mem_used_bytes, m.load_avg, m.uptime_secs), (6144, None, None));
        let d = parse_disk("Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda 2000 600 1400 30% /\n")
            .unwrap();
        assert_eq!((d.used_bytes, d.total_bytes, d.percent), (600 * 1024, 2000 * 1024, 30.));
        assert!(parse_disk("no disk").is_none());
    }

    #[test]
    fn fast_second_reading_uses_the_first_baseline_in_the_same_second() {
        let mut sampler = HostSampler::default();
        let reading = |at_ms, rx| Reading {
            cpu_percent: Some(42.),
            mem_used_bytes: 10,
            mem_total_bytes: 20,
            uptime_secs: None,
            interfaces: Interfaces::parse(&format!("net eth0 {rx} 10"), at_ms),
            load_avg: None,
        };
        sampler.record(10100, reading(10100, 100));
        sampler.record(10600, reading(10600, 200));
        let latest = sampler.latest.unwrap();
        assert_eq!(latest.cpu_percent, Some(42.));
        let history = &latest.interfaces[0].history;
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].rx_per_sec, Some(200.));
        assert_eq!(history[0].tx_per_sec, Some(0.));
    }

    #[test]
    fn cpu_needs_adjacent_samples_even_without_network_interfaces() {
        let mut sampler = HostSampler::default();
        let reading = || Reading {
            cpu_percent: Some(50.),
            mem_used_bytes: 10,
            mem_total_bytes: 20,
            uptime_secs: None,
            interfaces: Interfaces::default(),
            load_avg: None,
        };
        for (now, expected) in [(10, None), (12, Some(50.)), (23, None), (25, Some(50.)), (1, None)] {
            sampler.record(now * 1000, reading());
            let latest = sampler.latest.as_ref().unwrap();
            assert_eq!(latest.cpu_percent, expected);
            assert_eq!(latest.awaiting_delta, expected.is_none());
            assert_eq!(latest.mem_percent, 50.);
        }
    }
}
