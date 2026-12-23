use super::{disk_usage, host};
use crate::{
    AppResult, AppState,
    db::metrics::{self, MetricSample},
    docker::mapping::api_container_to_dto,
    features::containers,
    features::system::dashboard_types::*,
};
use futures_util::{StreamExt, stream};
use std::sync::Arc;

pub async fn get_dashboard_summary(ctx: &Arc<AppState>, env_id: String) -> AppResult<DashboardSummary> {
    let env = ctx.environment_context(&env_id).await?;
    let count = crate::db::stacks::count(&ctx.db, &env_id);
    let (info, disk_usage, problem_containers, stack_count, host_metrics) = tokio::join!(
        super::get_docker_info(ctx, env_id.clone()),
        disk_usage::collect(&env),
        problems(ctx, &env_id),
        count,
        host::collect(ctx, &env_id)
    );
    let metrics_history = history(ctx, &env_id, host_metrics.as_ref()).await?;
    Ok(DashboardSummary {
        info: info?,
        disk_usage: disk_usage?,
        problem_containers: problem_containers?,
        stack_count: stack_count? as u32,
        host_metrics,
        metrics_history,
    })
}

async fn history(ctx: &AppState, env_id: &str, metrics: Option<&HostMetrics>) -> AppResult<Vec<HostMetricSample>> {
    let mut tx = ctx.db.begin().await?;
    if let Some(m) = metrics {
        metrics::insert(
            &mut *tx,
            &MetricSample {
                id: 0,
                environment_id: env_id.into(),
                container_id: None,
                cpu_percent: m.cpu_percent,
                mem_used_bytes: m.mem_used_bytes as i64,
                mem_limit_bytes: m.mem_total_bytes as i64,
                net_rx_bytes: 0,
                net_tx_bytes: 0,
                blk_read_bytes: 0,
                blk_write_bytes: 0,
                sampled_at: chrono::Utc::now().timestamp(),
            },
        )
        .await?;
        metrics::trim(&mut *tx, env_id, None, 60).await?;
    }
    let rows = metrics::list(&mut *tx, env_id, None, 30).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .rev()
        .map(|r| {
            let mem_used_bytes = r.mem_used_bytes.max(0) as u64;
            let mem_total_bytes = r.mem_limit_bytes.max(0) as u64;
            HostMetricSample {
                sampled_at: r.sampled_at,
                cpu_percent: r.cpu_percent,
                mem_used_bytes,
                mem_total_bytes,
                mem_percent: host::percent(mem_used_bytes, mem_total_bytes),
            }
        })
        .collect())
}

async fn problems(ctx: &AppState, id: &str) -> AppResult<Vec<ProblemContainer>> {
    let summaries = containers::container_summaries(ctx, id).await?;
    let docker = ctx.environment_context(id).await?.docker.docker().await?;
    // Inspect only candidates, with bounded concurrency. A container can disappear between calls.
    let candidates = summaries.into_iter().filter_map(|raw| {
        let health = raw.health.as_ref().and_then(|h| h.status).map(|s| s.to_string());
        let id = raw.id.clone()?;
        let c = api_container_to_dto(raw);
        let unhealthy = health.as_deref() == Some("unhealthy") || c.status.contains("(unhealthy)");
        let code = c
            .status
            .strip_prefix("Exited (")
            .and_then(|v| v.split_once(')'))
            .and_then(|(v, _)| v.parse::<i64>().ok());
        if !unhealthy && !matches!(c.state.as_str(), "dead" | "restarting") && (c.state != "exited" || code == Some(0))
        {
            return None;
        }
        let inspect = unhealthy || matches!(c.state.as_str(), "dead" | "restarting");
        let docker = &docker;
        Some(async move {
            let detail = if inspect {
                docker.inspect_container(&id, None).await.ok()
            } else {
                None
            };
            let state = detail.as_ref().and_then(|d| d.state.as_ref());
            let exit_code = state.and_then(|s| s.exit_code).or(code);
            if !unhealthy && c.state == "exited" && exit_code.unwrap_or_default() == 0 {
                return None;
            }
            let health_status = state
                .and_then(|s| s.health.as_ref()?.status)
                .map(|s| s.to_string())
                .or(health)
                .or_else(|| unhealthy.then(|| "unhealthy".into()));
            Some(ProblemContainer {
                id,
                name: c.name,
                image: c.image,
                stack: c.stack,
                state: c.state,
                status: c.status,
                health_status,
                restart_count: detail.and_then(|d| d.restart_count).unwrap_or_default().max(0) as u32,
            })
        })
    });
    Ok(stream::iter(candidates)
        .buffered(4)
        .filter_map(std::future::ready)
        .collect()
        .await)
}
