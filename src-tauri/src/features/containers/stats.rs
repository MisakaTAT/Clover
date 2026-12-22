use super::*;
use crate::db::metrics;

const HISTORY_CAPACITY: u32 = 150;

pub async fn sample_container_stats_history(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
    limit: u32,
) -> AppResult<Vec<ContainerStatsPoint>> {
    let env = ctx.environment_context(&env_id).await?;
    let row = env.docker.metric_sample(&env_id, &container_id).await?;
    let mut tx = ctx.db.begin().await?;
    metrics::insert(&mut *tx, &row).await?;
    metrics::trim_container(&mut *tx, &env_id, &container_id, HISTORY_CAPACITY).await?;
    let rows = metrics::list(&mut *tx, &env_id, Some(&container_id), limit.min(HISTORY_CAPACITY)).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .rev()
        .map(|r| ContainerStatsPoint {
            sampled_at: r.sampled_at,
            cpu_percent: r.cpu_percent,
            mem_used_bytes: r.mem_used_bytes,
            mem_limit_bytes: r.mem_limit_bytes,
            mem_percent: if r.mem_limit_bytes > 0 {
                (r.mem_used_bytes as f64 * 1000. / r.mem_limit_bytes as f64).round() / 10.
            } else {
                0.
            },
            net_rx_bytes: r.net_rx_bytes,
            net_tx_bytes: r.net_tx_bytes,
            blk_read_bytes: r.blk_read_bytes,
            blk_write_bytes: r.blk_write_bytes,
        })
        .collect())
}

pub async fn list_containers_inline_stats(
    ctx: &Arc<AppState>,
    env_id: String,
    container_ids: Vec<String>,
) -> AppResult<Vec<ContainerInlineStats>> {
    let env = ctx.environment_context(&env_id).await?;
    Ok(futures_util::stream::iter(container_ids)
        .map(|container_id| {
            let env = env.clone();
            async move {
                let s = env.docker.container_stats(&container_id, false).await.ok()?;
                Some(ContainerInlineStats {
                    container_id,
                    cpu_percent: s.cpu_percent,
                    mem_percent: s.mem_percent,
                    mem_usage: s.mem_usage,
                    mem_limit: s.mem_limit,
                })
            }
        })
        .buffer_unordered(4)
        .filter_map(std::future::ready)
        .collect()
        .await)
}
