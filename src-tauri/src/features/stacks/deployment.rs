use super::{
    compose::{self, Action},
    types::DeploymentRequest,
};
use crate::{
    AppError, AppResult, AppState,
    events::{DeploymentFrame as Frame, DeploymentStep},
    features::{activity, appstore},
};
use tauri::ipc::Channel;
use tokio::sync::watch;

// Only the deployment future receives progress and cancellation, never logs or Git sync.
tokio::task_local! { static JOB: Job; }
struct Job {
    stop: watch::Receiver<bool>,
    send: Box<dyn Fn(Frame) + Send + Sync>,
}
pub(crate) fn emit(frame: Frame) {
    let _ = JOB.try_with(|job| (job.send)(frame));
}
pub(crate) fn step(name: &str) {
    emit(Frame::Step(DeploymentStep {
        step: name.into(),
        status: "running".into(),
        message_code: String::new(),
        params: Default::default(),
    }));
}
pub(crate) fn cancelled() -> AppError {
    AppError::conflict("stack.cancelled")
}
pub(crate) fn check() -> AppResult<()> {
    if JOB.try_with(|job| *job.stop.borrow()).unwrap_or(false) {
        Err(cancelled())
    } else {
        Ok(())
    }
}
pub(crate) fn stop_receiver() -> Option<watch::Receiver<bool>> {
    JOB.try_with(|job| job.stop.clone()).ok()
}
pub(crate) async fn interruptible<T>(work: impl Future<Output = AppResult<T>>) -> AppResult<T> {
    let Some(mut rx) = stop_receiver() else {
        return work.await;
    };
    tokio::select! { biased; _=rx.wait_for(|stop| *stop)=>Err(cancelled()), result=work=>result }
}
const LOCK: &str = "stack.task_failed";
pub(super) fn cancel(ctx: &AppState, id: &str) -> AppResult<()> {
    ctx.runtime.stop_stream(&format!("deployment:{id}"), LOCK).map(|_| ())
}
pub(super) fn start(
    ctx: &AppState,
    env: String,
    request: DeploymentRequest,
    channel: Channel<Frame>,
) -> AppResult<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let (tx, stop) = watch::channel(false);
    ctx.runtime
        .register_stream(format!("deployment:{id}"), env.clone(), tx, LOCK)?;
    let ctx = ctx.clone();
    let task_id = id.clone();
    let job = Job {
        stop,
        send: Box::new(move |event| {
            let _ = channel.send(event);
        }),
    };
    tokio::spawn(activity::with_actor(
        activity::actor(),
        JOB.scope(job, async move {
            let result = run(&ctx, &env, request).await;
            ctx.runtime.invalidate_container_summaries(&env);
            let _ = cancel(&ctx, &task_id);
            emit(Frame::Done(result.err()));
        }),
    ));
    Ok(id)
}
async fn run(ctx: &AppState, env: &str, request: DeploymentRequest) -> AppResult<()> {
    use DeploymentRequest::*;
    step("waiting");
    let _guard = interruptible(async { Ok(ctx.runtime.deployments.acquire(env).await) }).await?;
    check()?;
    step("prepare");
    let (id, action, config) = match request {
        Install { input } => return appstore::install_app(ctx, env, &input).await.map(|_| ()),
        Create { input } => {
            step("create");
            let result = super::create_locked(ctx, env, input).await;
            activity::audit(
                ctx,
                Some(env),
                "stack",
                result.as_ref().ok().map(|s| s.id.as_str()),
                "create",
                &result,
            )
            .await;
            let id = result?.id;
            emit(Frame::Registered(id.clone()));
            (id, Action::Up, None)
        }
        Up { stack_id, config } => (stack_id, Action::Up, config),
        Down {
            stack_id,
            remove_volumes,
        } => (stack_id, Action::Down(remove_volumes), None),
        Restart { stack_id } => (stack_id, Action::Restart, None),
        Pull { stack_id } => (stack_id, Action::PullRedeploy, None),
    };
    compose::deploy(ctx, env, &id, action, config).await
}
#[cfg(test)]
pub(super) async fn capture<T>(work: impl Future<Output = T>) -> (T, Vec<Frame>) {
    let (_tx, stop) = watch::channel(false);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let job = Job {
        stop,
        send: Box::new(move |frame| tx.send(frame).unwrap()),
    };
    let result = JOB.scope(job, work).await;
    (result, std::iter::from_fn(|| rx.try_recv().ok()).collect())
}
#[cfg(test)]
#[tokio::test]
async fn cancellation_while_waiting_never_starts_compose() {
    let dir = tempfile::tempdir().unwrap();
    let ctx = AppState::for_test(dir.path(), [7; 32]).await.unwrap();
    let _guard = ctx.runtime.deployments.acquire("dev").await;
    let (tx, stop) = watch::channel(false);
    let task = JOB.scope(
        Job {
            stop,
            send: Box::new(|_| {}),
        },
        run(
            &ctx,
            "dev",
            DeploymentRequest::Restart {
                stack_id: "test".into(),
            },
        ),
    );
    let cancel = async {
        tokio::task::yield_now().await;
        tx.send(true).unwrap()
    };
    let (result, ()) = tokio::join!(task, cancel);
    assert_eq!(result.unwrap_err().code, "stack.cancelled");
}
