use super::*;

pub async fn get_container_stats_history(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
) -> AppResult<Vec<ContainerStatsPoint>> {
    let history = ctx.runtime.metrics_for(env_id);
    let env = ctx.environment_context(env_id).await?;
    let point = env.docker.container_stats_point(container_id).await?;
    Ok(history.record_container(container_id, point))
}

pub async fn list_containers_inline_stats(
    ctx: &AppState,
    env_id: &str,
    container_ids: Vec<String>,
) -> AppResult<Vec<ContainerInlineStats>> {
    let env = ctx.environment_context(env_id).await?;
    let mut requests = futures_util::stream::iter(container_ids)
        .map(|id| async {
            let result = env.docker.container_inline_stats(id.clone()).await;
            (id, result)
        })
        .buffer_unordered(super::VISIBLE_ROW_BATCH_CONCURRENCY);
    let mut stats = Vec::new();
    let mut first_error = None;
    while let Some(result) = requests.next().await {
        match result {
            (_, Ok(point)) => stats.push(point),
            (container_id, Err(error)) => {
                log::debug!(
                    "container stats unavailable; env_id={env_id} container_id={container_id} code={}",
                    error.code
                );
                // Containers may stop or disappear between listing and sampling.
                if !matches!(
                    error.kind,
                    crate::AppErrorKind::NotFound | crate::AppErrorKind::Conflict
                ) && error.code != "container.stats_empty"
                {
                    first_error.get_or_insert(error);
                }
            }
        }
    }
    if stats.is_empty()
        && let Some(error) = first_error
    {
        return Err(error);
    }
    Ok(stats)
}
