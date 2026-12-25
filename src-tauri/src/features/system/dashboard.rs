use crate::{
    AppResult, AppState,
    features::{containers, system::dashboard_types::DashboardSummary},
};
use bollard::models::{
    ContainerSummary, ContainerSummaryHealthStatusEnum as Health, ContainerSummaryStateEnum as State,
};

pub async fn get_dashboard_summary(ctx: &AppState, env_id: &str) -> AppResult<DashboardSummary> {
    let (info, summaries, stack_count) = tokio::join!(
        super::get_docker_info(ctx, env_id),
        containers::container_summaries(ctx, env_id),
        crate::db::stacks::count(&ctx.db, env_id),
    );
    Ok(DashboardSummary {
        info: info?,
        problem_count: summaries?.iter().filter(|c| is_problem(c)).count() as u32,
        stack_count: stack_count? as u32,
    })
}

fn is_problem(container: &ContainerSummary) -> bool {
    let status = container.status.as_deref().unwrap_or_default();
    container.id.is_some()
        && (matches!(container.state, Some(State::DEAD | State::RESTARTING))
            || container.health.as_ref().and_then(|h| h.status) == Some(Health::UNHEALTHY)
            || status.contains("(unhealthy)")
            || (container.state == Some(State::EXITED) && !status.starts_with("Exited (0)")))
}
