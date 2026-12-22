use crate::{
    AppState, db::environments, features::environments::types::EnvironmentConnection,
    features::system::dashboard_types::HostMetrics,
};
use sysinfo::{Disks, System};

// Two readings in a single session measure current CPU utilization, not the average since boot.
const SAMPLE: &str = r#"
export LC_ALL=C
head -n 1 /proc/stat
grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo
df -kP /
echo "load $(cat /proc/loadavg)"
echo "uptime $(cat /proc/uptime)"
sleep 0.25 || sleep 1
head -n 1 /proc/stat
"#;

pub(super) async fn collect(ctx: &AppState, env_id: &str) -> Option<HostMetrics> {
    let row = environments::get(&ctx.db, env_id).await.ok()??;
    match row.decode(None).ok()?.connection {
        EnvironmentConnection::TcpTls { .. } => None,
        EnvironmentConnection::Local { .. } => tokio::task::spawn_blocking(local).await.ok().flatten(),
        EnvironmentConnection::Ssh { .. } => {
            let env = ctx.environment_context(env_id).await.ok()?;
            let output = tokio::time::timeout(std::time::Duration::from_secs(6), env.executor.exec(SAMPLE))
                .await
                .ok()?
                .ok()?;
            parse(&output.stdout)
        }
    }
}

pub(super) fn percent(used: u64, total: u64) -> f64 {
    if total == 0 {
        0.
    } else {
        100. * used.min(total) as f64 / total as f64
    }
}

fn local() -> Option<HostMetrics> {
    let mut system = System::new();
    system.refresh_cpu_usage();
    let disks = Disks::new_with_refreshed_list();
    let root = std::env::var_os("SystemDrive")
        .map(|mut d| {
            d.push("\\");
            std::path::PathBuf::from(d)
        })
        .unwrap_or_else(|| "/".into());
    let disk = disks.iter().find(|d| d.mount_point() == root);
    let disk_total_bytes = disk.map_or(0, |d| d.total_space());
    let disk_used_bytes = disk_total_bytes.saturating_sub(disk.map_or(0, |d| d.available_space()));
    std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
    system.refresh_cpu_usage();
    system.refresh_memory();
    let mem_total_bytes = system.total_memory();
    let mem_used_bytes = system.used_memory();
    let load = System::load_average();
    (mem_total_bytes > 0).then_some(HostMetrics {
        cpu_percent: f64::from(system.global_cpu_usage()).clamp(0., 100.),
        mem_total_bytes,
        mem_used_bytes,
        mem_percent: percent(mem_used_bytes, mem_total_bytes),
        disk_total_bytes,
        disk_used_bytes,
        disk_percent: percent(disk_used_bytes, disk_total_bytes),
        load_avg: Some([load.one, load.five, load.fifteen]),
        uptime_secs: Some(System::uptime()),
    })
}

fn ticks(line: &str) -> Option<(u64, u64)> {
    let mut columns = line.split_whitespace();
    if columns.next()? != "cpu" {
        return None;
    }
    // Guest counters are already included in user/nice.
    let values = columns
        .take(8)
        .map(str::parse::<u64>)
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let total = values.iter().try_fold(0u64, |a, b| a.checked_add(*b))?;
    let idle = values.get(3)?.checked_add(*values.get(4).unwrap_or(&0))?;
    Some((total, idle))
}

fn parse(output: &str) -> Option<HostMetrics> {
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
    let mut readings = output.lines().filter_map(ticks);
    let (start, idle) = readings.next()?;
    let (end, last_idle) = readings.next()?;
    let elapsed = end.checked_sub(start).filter(|v| *v > 0)?;
    let cpu_percent = percent(elapsed.saturating_sub(last_idle.checked_sub(idle)?), elapsed);
    let (disk_used_bytes, disk_total_bytes) = output
        .lines()
        .find_map(|line| {
            let mut cols = line.split_whitespace().rev();
            if cols.next()? != "/" {
                return None;
            }
            cols.next()?;
            cols.next()?;
            Some((
                cols.next()?.parse::<u64>().ok()?.checked_mul(1024)?,
                cols.next()?.parse::<u64>().ok()?.checked_mul(1024)?,
            ))
        })
        .unwrap_or_default();
    let number = |v: &str| v.parse::<f64>().ok().filter(|n| n.is_finite() && *n >= 0.);
    let load_avg = field("load ").and_then(|s| {
        let mut parts = s.split_whitespace();
        Some([number(parts.next()?)?, number(parts.next()?)?, number(parts.next()?)?])
    });
    let uptime_secs = field("uptime ")
        .and_then(|s| number(s.split_whitespace().next()?))
        .map(|v| v as u64);
    Some(HostMetrics {
        cpu_percent,
        mem_used_bytes,
        mem_total_bytes,
        mem_percent: percent(mem_used_bytes, mem_total_bytes),
        disk_used_bytes,
        disk_total_bytes,
        disk_percent: percent(disk_used_bytes, disk_total_bytes),
        load_avg,
        uptime_secs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn linux_sample() {
        let m=parse("cpu 100 0 100 800 0 0 0 0 50 0\nMemTotal: 8000 kB\nMemAvailable: 3000 kB\nFilesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda 2000 600 1400 30% /\nload 0.1 0.5 1.0 1/2 3\nuptime 900.9 23.2\ncpu 120 0 110 865 5 0 0 0 70 0").unwrap();
        assert_eq!((m.cpu_percent, m.mem_percent, m.disk_percent), (30., 62.5, 30.));
        assert_eq!(m.disk_used_bytes, 600 * 1024);
        assert_eq!(m.load_avg, Some([0.1, 0.5, 1.]));
        assert_eq!(m.uptime_secs, Some(900));
    }
    #[test]
    fn partial_linux_sample() {
        assert!(parse("MemTotal: 0 kB").is_none());
        let m = parse("cpu 0 0 0 1\nMemTotal: 10 kB\nMemFree: 4 kB\nload bad\nuptime NaN\ncpu 1 0 0 2").unwrap();
        assert_eq!(
            (m.mem_percent, m.disk_total_bytes, m.load_avg, m.uptime_secs),
            (60., 0, None, None)
        );
    }
}
