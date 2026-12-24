use super::{build, pull, transfer, types::ImageOperation, updates::invalidate_updates};
use crate::{
    AppError, AppResult, AppState,
    docker::client::map_bollard_error,
    events::ImageTaskFrame,
    features::{
        activity,
        registries::{ImageReference, resolve_credentials_for_image},
        support::{self, start_managed_stream, stop_managed_stream},
    },
    utils::{formatting::format_bytes_u64, id::generate_id},
};
use bollard::{models::ProgressDetail, query_parameters::PushImageOptionsBuilder};
use futures_util::StreamExt;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::sync::watch;

const STREAM_ERROR: &str = "image.task_streams_lock_failed";

pub(super) async fn start(
    ctx: &Arc<AppState>,
    env_id: String,
    operation: ImageOperation,
    output: Channel<ImageTaskFrame>,
) -> AppResult<String> {
    let (action, image) = match &operation {
        ImageOperation::Check { .. } => ("image_update_check", None),
        ImageOperation::Pull { image, .. } => ("pull", Some(image.clone())),
        ImageOperation::Push { image } => ("push", Some(image.clone())),
        ImageOperation::Build { image, .. } => ("build", Some(image.clone())),
        ImageOperation::Import { .. } => ("import", None),
        ImageOperation::Export { image, .. } => ("export", Some(image.clone())),
    };
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    let result = async {
        ctx.environment_context(&env_id).await?;
        let (stop, mut stopped) = watch::channel(false);
        let state = Arc::clone(ctx);
        let env = env_id.clone();
        let name = image.clone();
        let task = async move {
            let result = tokio::select! {
                biased;
                _ = stopped.changed() => Err(AppError::conflict("image.task_cancelled")),
                result = run(&state, &env, operation, &output) => result,
            };
            if result.is_ok() && !matches!(action, "export" | "image_update_check") {
                invalidate_updates(&state, &env, name.as_deref()).await;
            }
            activity::audit(&state, Some(&env), "image", name.as_deref(), action, &result).await;
            let _ = output.send(ImageTaskFrame::Done(result.err()));
        };
        start_managed_stream(
            ctx,
            env_id.clone(),
            generate_id(),
            stop,
            activity::with_actor(activity::actor(), task),
            STREAM_ERROR,
        )
    }
    .await;
    if result.is_err() {
        activity::audit(ctx, Some(&env_id), "image", image.as_deref(), action, &result).await;
    }
    result
}

pub(super) fn cancel(ctx: &AppState, id: &str) -> AppResult<()> {
    stop_managed_stream(ctx, id, STREAM_ERROR).map(|_| ())
}

async fn run(
    ctx: &AppState,
    env_id: &str,
    operation: ImageOperation,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let docker = || support::streaming_client(ctx, env_id);
    match operation {
        ImageOperation::Check { images } => {
            let rows = super::check_image_updates(ctx, env_id, images, |count| {
                let _ = output.send(ImageTaskFrame::Checking(count));
            })
            .await?;
            let error = rows.iter().find_map(|row| {
                let mut error = AppError::unavailable(row.error.as_ref()?);
                error.detail.clone_from(&row.error_detail);
                Some(error)
            });
            let _ = output.send(ImageTaskFrame::Checked(rows));
            error.map_or(Ok(()), Err)
        }
        ImageOperation::Pull { image, platform } => pull::run(ctx, &docker().await?, &image, platform, output).await,
        ImageOperation::Import { path } => transfer::import_image(&docker().await?, &path, output).await,
        ImageOperation::Export {
            image_id,
            directory,
            file_name,
            ..
        } => transfer::export_image(&docker().await?, &image_id, &directory, &file_name, output).await,
        ImageOperation::Build { image, options } => {
            tagged_reference(&image)?;
            build::run(&docker().await?, &image, options, output).await
        }
        ImageOperation::Push { image } => push(ctx, &docker().await?, &image, output).await,
    }
}

fn tagged_reference(image: &str) -> AppResult<ImageReference> {
    if image.contains('@') {
        return Err(AppError::validation("image.invalid_reference"));
    }
    ImageReference::parse(image)
}

async fn push(
    ctx: &AppState,
    docker: &bollard::Docker,
    image: &str,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let reference = tagged_reference(image)?;
    let credentials = resolve_credentials_for_image(ctx, image).await?;
    let opts = PushImageOptionsBuilder::default().tag(&reference.tag).build();
    let mut stream = docker.push_image(&reference.name, Some(opts), credentials);
    while let Some(event) = stream.next().await {
        let event = event.map_err(map_bollard_error)?;
        if let Some(error) = event.error_detail {
            return Err(AppError::unavailable("image.push_failed").with_detail(error.message.unwrap_or_default()));
        }
        status(output, None, event.status, event.progress_detail);
    }
    Ok(())
}

pub(super) fn status(
    output: &Channel<ImageTaskFrame>,
    id: Option<String>,
    status: Option<String>,
    detail: Option<ProgressDetail>,
) {
    let Some(mut text) = status else { return };
    if let Some(id) = id {
        text = format!("{id}: {text}");
    }
    if let Some(ProgressDetail {
        current: Some(current),
        total: Some(total),
    }) = detail
        && total > 0
    {
        text.push_str(&format!(
            " {} / {}",
            format_bytes_u64(current.max(0) as u64),
            format_bytes_u64(total as u64)
        ));
    }
    let _ = output.send(ImageTaskFrame::Output(format!("{text}\n")));
}
