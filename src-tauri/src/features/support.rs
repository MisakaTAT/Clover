use crate::{AppResult, AppState};
use std::{future::Future, sync::Arc};
use tokio::sync::watch;

pub(super) fn start_managed_stream(
    ctx: &AppState,
    env_id: String,
    stream_id: String,
    stop_tx: watch::Sender<bool>,
    task: impl Future<Output = ()> + Send + 'static,
) -> String {
    let runtime = Arc::clone(&ctx.runtime);
    runtime.register_stream(stream_id.clone(), env_id, stop_tx);
    let id = stream_id.clone();
    tokio::spawn(async move {
        task.await;
        runtime.stop_stream(&id);
    });
    stream_id
}

pub(super) async fn docker_client(ctx: &AppState, id: &str) -> AppResult<bollard::Docker> {
    ctx.environment_context(id).await?.docker.docker().await
}

pub(super) async fn streaming_client(ctx: &AppState, id: &str) -> AppResult<bollard::Docker> {
    ctx.environment_context(id).await?.docker.docker_streaming().await
}
