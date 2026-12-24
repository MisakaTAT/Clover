use crate::{AppResult, AppState};
use std::{future::Future, sync::Arc};
use tokio::sync::watch;

pub(super) fn start_managed_stream(
    ctx: &AppState,
    env_id: String,
    stream_id: String,
    stop_tx: watch::Sender<bool>,
    task: impl Future<Output = ()> + Send + 'static,
    code: &'static str,
) -> AppResult<String> {
    let runtime = Arc::clone(&ctx.runtime);
    runtime.register_stream(stream_id.clone(), env_id, stop_tx, code)?;
    let id = stream_id.clone();
    tokio::spawn(async move {
        task.await;
        let _ = runtime.stop_stream(&id, code);
    });
    Ok(stream_id)
}

pub(super) fn stop_managed_stream(ctx: &AppState, stream_id: &str, code: &'static str) -> AppResult<bool> {
    ctx.runtime.stop_stream(stream_id, code)
}

pub(super) async fn docker_client(ctx: &AppState, id: &str) -> AppResult<bollard::Docker> {
    ctx.environment_context(id).await?.docker.docker().await
}

pub(super) async fn streaming_client(ctx: &AppState, id: &str) -> AppResult<bollard::Docker> {
    ctx.environment_context(id).await?.docker.docker_streaming().await
}
