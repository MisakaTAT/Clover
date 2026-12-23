use super::*;

pub async fn get_container_stats_history(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
) -> AppResult<Vec<ContainerStatsPoint>> {
    let history = ctx.runtime.metrics_for(&env_id);
    let env = ctx.environment_context(&env_id).await?;
    let point = env.docker.container_stats_point(&container_id).await?;
    Ok(history.record_container(&container_id, point))
}

pub async fn list_containers_inline_stats(
    ctx: &Arc<AppState>,
    env_id: String,
    container_ids: Vec<String>,
) -> AppResult<Vec<ContainerInlineStats>> {
    let env = ctx.environment_context(&env_id).await?;
    Ok(futures_util::stream::iter(container_ids)
        .map(|container_id| env.docker.container_inline_stats(container_id))
        .buffer_unordered(4)
        .filter_map(|result| std::future::ready(result.ok()))
        .collect()
        .await)
}
