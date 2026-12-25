use super::{metrics, rules, runtime, targets, types::*};
use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub fn list_local_addresses() -> AppResult<Vec<LocalAddress>> {
    metrics::list_local_addresses()
}

#[tauri::command]
pub async fn list_port_forwards_all(ctx: State<'_, Arc<AppState>>) -> AppResult<Vec<PortForward>> {
    rules::list_all_port_forwards(ctx.inner()).await
}

#[tauri::command]
pub async fn forward_targets(
    env_id: String,
    container_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<ForwardTargets> {
    runtime::ssh_environment(ctx.inner(), &env_id).await?;
    targets::lookup(ctx.inner(), &env_id, &container_id, "", None).await
}

#[tauri::command]
pub async fn save_port_forward(
    id: Option<String>,
    input: ForwardInput,
    start: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<PortForward> {
    rules::save(ctx.inner(), id, input, start).await
}

#[tauri::command]
pub async fn apply_port_forward_action(
    ids: Vec<String>,
    action: ForwardAction,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<ForwardOutcome>> {
    rules::apply(ctx.inner(), ids, action).await
}
