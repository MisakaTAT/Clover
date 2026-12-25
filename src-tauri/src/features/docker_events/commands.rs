use crate::AppState;
use std::sync::Arc;
use tauri::State;

use crate::AppResult;

#[tauri::command]
pub async fn start_event_stream(
    env_id: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<crate::events::EventSubscription> {
    super::start_event_stream(ctx.inner(), env_id).await
}

#[tauri::command]
pub fn stop_event_stream(env_id: String, subscription_id: String, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::release(ctx.inner(), &env_id, super::Consumer::Subscription(&subscription_id));
    Ok(())
}
