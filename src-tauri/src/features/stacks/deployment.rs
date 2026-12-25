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

// Upgrades keep the backup until both Compose and the database update succeed.
pub(crate) async fn stage_upgrade(
    ctx: &AppState,
    host: &dyn crate::transport::HostExecutor,
    row: &mut crate::db::stacks::Stack,
    vars: &[super::types::StackEnvVar],
) -> AppResult<super::ConfigBackup> {
    super::config::validate_name(&row.name)?;
    super::config::validate_file(&row.compose_file)?;
    super::config::services(&row.compose_yaml)?;
    row.env_enc = Some(super::config::encode(ctx, vars)?);
    check()?;
    super::write_config(host, row, vars, false).await
}

pub(super) fn start(ctx: &AppState, env: String, request: DeploymentRequest, channel: Channel<Frame>) -> String {
    let id = uuid::Uuid::new_v4().to_string();
    let (tx, stop) = watch::channel(false);
    let state = ctx.clone();
    let job = Job {
        stop,
        send: Box::new(move |event| {
            let _ = channel.send(event);
        }),
    };
    crate::features::support::start_managed_stream(
        ctx,
        env.clone(),
        format!("deployment:{id}"),
        tx,
        activity::with_actor(
            activity::actor(),
            JOB.scope(job, async move {
                let result = run(&state, &env, request).await;
                state.runtime.invalidate_container_summaries(&env);
                emit(Frame::Done(result.err()));
            }),
        ),
    );
    id
}
async fn run(ctx: &AppState, env: &str, request: DeploymentRequest) -> AppResult<()> {
    use DeploymentRequest::*;
    step("waiting");
    let _guard = interruptible(async { Ok(ctx.runtime.deployments.acquire(env).await) }).await?;
    check()?;
    step("prepare");
    let (id, action, config, service) = match request {
        Install { input } => return appstore::install_app(ctx, env, &input).await.map(|_| ()),
        UpgradeApp { input } => return appstore::upgrade_app(ctx, env, &input).await,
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
            return compose::deploy(ctx, env, &id, Action::Up, None).await;
        }
        Up {
            stack_id,
            config,
            service,
            build,
        } => (
            stack_id,
            if build { Action::BuildUp } else { Action::Up },
            config,
            service,
        ),
        ForceUp { stack_id, service } => (stack_id, Action::ForceUp, None, service),
        Down {
            stack_id,
            remove_volumes,
        } => (stack_id, Action::Down(remove_volumes), None, None),
        Restart { stack_id, service } => (stack_id, Action::Restart, None, service),
        Pull { stack_id, service } => (stack_id, Action::PullRedeploy, None, service),
        Build {
            stack_id,
            service,
            no_cache,
        } => (stack_id, Action::Build { no_cache }, None, service),
        Scale {
            stack_id,
            service,
            replicas,
        } => (stack_id, Action::Scale { replicas }, None, Some(service)),
    };
    compose::deploy_to(ctx, env, &id, action, config, service.as_deref()).await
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
                service: None,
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
