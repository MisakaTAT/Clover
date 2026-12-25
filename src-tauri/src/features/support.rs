use crate::{AppResult, AppState, runtime::RuntimeRegistry};
use std::{future::Future, sync::Arc};
use tokio::sync::watch;

struct StreamGuard {
    runtime: Arc<RuntimeRegistry>,
    id: String,
}

impl Drop for StreamGuard {
    fn drop(&mut self) {
        self.runtime.stop_stream(&self.id);
    }
}

pub(super) fn start_managed_stream(
    ctx: &AppState,
    env_id: String,
    stream_id: String,
    stop_tx: watch::Sender<bool>,
    task: impl Future<Output = ()> + Send + 'static,
) -> String {
    let guard = StreamGuard {
        runtime: Arc::clone(&ctx.runtime),
        id: stream_id.clone(),
    };
    ctx.runtime.register_stream(stream_id.clone(), env_id, stop_tx);
    tokio::spawn(async move {
        let _guard = guard;
        task.await;
    });
    stream_id
}

pub(super) async fn docker_client(ctx: &AppState, id: &str) -> AppResult<bollard::Docker> {
    ctx.environment_context(id).await?.docker.docker().await
}

pub(super) async fn streaming_client(ctx: &AppState, id: &str) -> AppResult<bollard::Docker> {
    ctx.environment_context(id).await?.docker.docker_streaming().await
}

#[cfg(test)]
#[tokio::test]
async fn panicking_stream_releases_its_registration() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [5; 32]).await?;
    let (tx, mut stop) = watch::channel(false);
    let id = start_managed_stream(&ctx, "dev".into(), "test".into(), tx, async {
        panic!("stream task failed");
    });
    tokio::time::timeout(std::time::Duration::from_secs(1), stop.changed())
        .await
        .unwrap()
        .unwrap();
    assert!(*stop.borrow());
    assert!(!ctx.runtime.stop_stream(&id));
    Ok(())
}
