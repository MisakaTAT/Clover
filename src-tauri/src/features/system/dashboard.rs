use crate::{
    AppResult, AppState,
    docker::mapping::container_name,
    features::containers,
    features::system::dashboard_types::{DashboardSummary, ProblemContainer},
};
use futures_util::{StreamExt, stream};
use std::sync::Arc;

pub async fn get_dashboard_summary(ctx: &Arc<AppState>, env_id: String) -> AppResult<DashboardSummary> {
    let (info, problem_containers, stack_count) = tokio::join!(
        super::get_docker_info(ctx, env_id.clone()),
        problems(ctx, &env_id),
        crate::db::stacks::count(&ctx.db, &env_id),
    );
    Ok(DashboardSummary {
        info: info?,
        problem_containers: problem_containers?,
        stack_count: stack_count? as u32,
    })
}

async fn problems(ctx: &AppState, id: &str) -> AppResult<Vec<ProblemContainer>> {
    let summaries = containers::container_summaries(ctx, id).await?;
    let docker = ctx.environment_context(id).await?.docker.docker().await?;
    // Inspect only candidates, with bounded concurrency. A container can disappear between calls.
    let candidates = summaries.into_iter().filter_map(|raw| {
        let health = raw.health.as_ref().and_then(|h| h.status).map(|s| s.to_string());
        let id = raw.id?;
        let state = raw.state.map(|v| v.to_string()).unwrap_or_default();
        let status = raw.status.unwrap_or_default();
        let unhealthy = health.as_deref() == Some("unhealthy") || status.contains("(unhealthy)");
        let inspect = unhealthy || matches!(state.as_str(), "dead" | "restarting");
        if !inspect {
            if state != "exited" {
                return None;
            }
            let code = status
                .strip_prefix("Exited (")?
                .split_once(')')?
                .0
                .parse::<i64>()
                .ok()?;
            if code == 0 {
                return None;
            }
        }
        let name = container_name(raw.names.as_deref());
        let docker = &docker;
        Some(async move {
            let detail = if inspect {
                docker.inspect_container(&id, None).await.ok()
            } else {
                None
            };
            let health_status = detail
                .as_ref()
                .and_then(|d| d.state.as_ref()?.health.as_ref()?.status)
                .map(|s| s.to_string())
                .or(health)
                .or_else(|| unhealthy.then(|| "unhealthy".into()));
            ProblemContainer {
                id,
                name,
                state,
                status,
                health_status,
                restart_count: detail.and_then(|d| d.restart_count).unwrap_or_default().max(0) as u32,
            }
        })
    });
    Ok(stream::iter(candidates).buffered(4).collect().await)
}
