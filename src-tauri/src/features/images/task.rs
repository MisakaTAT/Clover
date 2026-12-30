use super::{
    build, check_summary, pull, transfer,
    types::{ImageOperation, ImageUpdateCheckResult, ImageUpdateStatus},
    updates::invalidate_updates,
};
use crate::{
    AppError, AppResult, AppState,
    events::ImageTaskFrame,
    features::{
        activity,
        registries::{ImageReference, resolve_credentials_for_image},
        support::{self, start_managed_stream},
    },
    utils::formatting::format_bytes_u64,
};
use bollard::{models::ProgressDetail, query_parameters::PushImageOptionsBuilder};
use futures_util::StreamExt;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::sync::watch;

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
            let error = match result {
                Ok(Some(check)) => finish_check(&state, &env, check, &output).await,
                result => {
                    if result.is_ok() && matches!(action, "build" | "push" | "import") {
                        invalidate_updates(&state, &env, name.as_deref()).await;
                    }
                    activity::audit(&state, Some(&env), "image", name.as_deref(), action, &result).await;
                    result.err()
                }
            };
            let _ = output.send(ImageTaskFrame::Done(error));
        };
        Ok(start_managed_stream(
            ctx,
            env_id.clone(),
            uuid::Uuid::new_v4().to_string(),
            stop,
            activity::with_actor(activity::actor(), task),
        ))
    }
    .await;
    if result.is_err() {
        activity::audit(ctx, Some(&env_id), "image", image.as_deref(), action, &result).await;
    }
    result
}

struct CheckedImages {
    total: usize,
    rows: Vec<ImageUpdateCheckResult>,
}

async fn finish_check(
    ctx: &AppState,
    env: &str,
    check: CheckedImages,
    output: &Channel<ImageTaskFrame>,
) -> Option<AppError> {
    let summary = check_summary(&check.rows, check.total);
    let first_error = check.rows.iter().find(|row| row.status == ImageUpdateStatus::Error);
    let mut detail = serde_json::json!(summary);
    if let Some(row) = first_error {
        detail["error"] = serde_json::json!(row.error);
    }
    let error = first_error.filter(|_| summary.status == "error").map(|row| {
        let mut error = AppError::unavailable(row.error.as_deref().unwrap_or("registry.request_failed"));
        error.detail.clone_from(&row.error_detail);
        error
    });
    let _ = output.send(ImageTaskFrame::Checked(check.rows));
    activity::record_status(
        ctx,
        Some(env),
        "image",
        None,
        "image_update_check",
        summary.status,
        Some(detail.to_string()),
    )
    .await;
    error
}

async fn run(
    ctx: &AppState,
    env_id: &str,
    operation: ImageOperation,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<Option<CheckedImages>> {
    let docker = || support::streaming_client(ctx, env_id);
    match operation {
        ImageOperation::Check { images } => {
            let total = images.len();
            let rows = super::check_image_updates(ctx, env_id, images, |count| {
                let _ = output.send(ImageTaskFrame::Checking(count));
            })
            .await?;
            return Ok(Some(CheckedImages { total, rows }));
        }
        ImageOperation::Pull { image, platform } => {
            pull::run(
                ctx,
                env_id,
                &docker().await?,
                &image,
                platform.as_deref().unwrap_or(""),
                Some(output),
            )
            .await
        }
        ImageOperation::Import { path } => transfer::import_image(&docker().await?, &path, output).await,
        ImageOperation::Export {
            image_id,
            directory,
            file_name,
            ..
        } => {
            let env = ctx.environment_context(env_id).await?;
            transfer::export_image(&env.docker, &image_id, &directory, &file_name, output).await
        }
        ImageOperation::Build { image, options } => {
            tagged_reference(&image)?;
            build::run(ctx, &docker().await?, &image, options, output).await
        }
        ImageOperation::Push { image } => push(ctx, &docker().await?, &image, output).await,
    }?;
    Ok(None)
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
        let event = event?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mixed_check_sends_all_rows_and_audits_partial_without_raw_errors() -> AppResult<()> {
        let dir = tempfile::tempdir().unwrap();
        let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
        let failure = ImageUpdateCheckResult {
            image: "db".into(),
            local_image_id: None,
            local_digest: None,
            remote_digest: None,
            status: ImageUpdateStatus::Error,
            checked_at: String::new(),
            error: Some("registry.request_failed".into()),
            error_detail: Some("private detail".into()),
        };
        let success = ImageUpdateCheckResult {
            image: "web".into(),
            status: ImageUpdateStatus::UpdateAvailable,
            error: None,
            error_detail: None,
            ..failure.clone()
        };
        let (tx, rx) = std::sync::mpsc::channel();
        let output = Channel::new(move |message| {
            tx.send(message.deserialize::<ImageTaskFrame>().unwrap()).unwrap();
            Ok(())
        });
        let check = CheckedImages {
            total: 3,
            rows: vec![failure.clone(), success],
        };
        assert!(finish_check(&ctx, "env", check, &output).await.is_none());
        assert!(matches!(rx.try_recv(), Ok(ImageTaskFrame::Checked(rows)) if rows.len() == 2));
        let logs = crate::db::activity::list(&ctx.db, Some("env"), 1).await?;
        assert_eq!(logs[0].status, "partial");
        let detail = logs[0].detail.as_deref().unwrap();
        assert!(!detail.contains("private detail"));
        let summary: serde_json::Value = serde_json::from_str(detail).unwrap();
        assert_eq!(summary["error"], "registry.request_failed");
        assert_eq!(summary["updates"], 1);
        assert_eq!(summary["failed"], 1);
        assert_eq!(summary["skipped"], 1);
        let failed = CheckedImages {
            total: 1,
            rows: vec![failure],
        };
        assert_eq!(
            finish_check(&ctx, "env", failed, &output).await.unwrap().code,
            "registry.request_failed"
        );
        Ok(())
    }
}
