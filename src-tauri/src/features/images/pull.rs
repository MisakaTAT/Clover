use super::forget_update;
use crate::{
    AppError, AppResult, AppState,
    docker::client::map_bollard_error,
    events::{ImagePullDone, ImagePullLayerProgress, ImagePullProgress, PullFrame},
    features::{
        registries::{ImageReference, resolve_credentials_for_image},
        support::{start_managed_stream, stop_managed_stream},
    },
    utils::{formatting::format_bytes_u64, id::generate_id},
};
use bollard::query_parameters::CreateImageOptionsBuilder;
use futures_util::StreamExt;
use log::{error, info, warn};
use serde::Deserialize;
use std::{collections::BTreeMap, sync::Arc};
use tauri::ipc::Channel;
use tokio::sync::watch;

pub(crate) fn pull_options(image: &str, platform: &str) -> CreateImageOptionsBuilder {
    let image = image.trim();
    let mut options = CreateImageOptionsBuilder::default();
    if !platform.is_empty() {
        options = options.platform(platform);
    }
    if image.contains('@') {
        return options.from_image(image);
    }
    let (name, tag) = ImageReference::split_tag(image);
    options.from_image(name).tag(tag)
}

async fn run_pull_task(
    env_id: String,
    pull_id: String,
    image: String,
    mut stop_rx: watch::Receiver<bool>,
    ctx: Arc<AppState>,
    output: Channel<PullFrame>,
    platform: Option<String>,
) {
    let done_stream_id = pull_id.clone();

    info!(target: "clover_lib::features::images", "image pull task started; pull_id={} env_id={} image={}", pull_id, env_id, image);
    let mut tracker = PullProgressTracker::new(image.clone());
    tracker.emit(&output);
    let result = async {
        let docker = crate::features::support::streaming_client(&ctx,&env_id).await.map_err(|e| {
            error!(
                target: "clover_lib::features::images",
                "image pull stream open failed; pull_id={} env_id={} image={} code={} message={} detail={:?}",
                pull_id,
                env_id,
                image,
                e.code,
                e,
                e.detail
            );
            tracker.summary_status = "image_pull.docker_connect_failed".to_string();
            tracker.summary_detail = Some(e.to_string());
            tracker.emit(&output);
            e
        })?;
        let options = pull_options(&image, platform.as_deref().unwrap_or_default());
        let credentials = resolve_credentials_for_image(&ctx, &image).await?;
        let mut stream = docker.create_image(Some(options.build()), None, credentials);

        loop {
            tokio::select! {
                changed = stop_rx.changed() => {
                    if changed.is_ok() && *stop_rx.borrow() {
                        tracker.summary_status = "image_pull.cancelled".to_string();
                        tracker.summary_detail = Some("image_pull.cancelled_detail".to_string());
                        tracker.emit(&output);
                        warn!(target: "clover_lib::features::images", "image pull cancelled; pull_id={} env_id={} image={}", pull_id, env_id, image);
                        return Err(AppError::conflict("image.pull_cancelled"));
                    }
                }
                item = stream.next() => {
                    match item {
                        Some(Ok(chunk)) => {
                            let event: ImagePullEvent = serde_json::from_value(serde_json::to_value(chunk)?)
                                .map_err(|e| AppError::internal("image.pull_event_parse_failed").with_source(e))?;
                            tracker.apply_event(event)?;
                            tracker.emit(&output);
                        }
                        Some(Err(e)) => {
                            let e = map_bollard_error(e);
                            tracker.summary_status = "image_pull.failed".to_string();
                            tracker.summary_detail = Some(e.to_string());
                            tracker.emit(&output);
                            error!(
                                target: "clover_lib::features::images",
                                "image pull stream read failed; pull_id={} env_id={} image={} code={} message={} detail={:?}",
                                pull_id,
                                env_id,
                                image,
                                e.code,
                                e,
                                e.detail
                            );
                            return Err(e);
                        }
                        None => {
                            forget_update(&ctx, &env_id, &image).await;
                            tracker.finish_success();
                            tracker.emit(&output);
                            info!(target: "clover_lib::features::images", "image pull stream completed; pull_id={} env_id={} image={}", pull_id, env_id, image);
                            return Ok(());
                        }
                    }
                }
            }
        }
    }
    .await;

    match &result {
        Ok(_) => {
            info!(target: "clover_lib::features::images", "image pull succeeded; pull_id={} env_id={} image={}", done_stream_id, env_id, image)
        }
        Err(error) => warn!(
            target: "clover_lib::features::images",
            "image pull finished with error; pull_id={} env_id={} image={} code={} message={} detail={:?}",
            done_stream_id,
            env_id,
            image,
            error.code,
            error,
            error.detail
        ),
    }

    let final_status = match &result {
        Ok(_) => Some("image_pull.done".to_string()),
        Err(error) => Some(error.to_string()),
    };

    crate::features::activity::audit(&ctx, Some(&env_id), "image", Some(&image), "pull", &result).await;
    let _ = output.send(PullFrame::Done(ImagePullDone {
        success: result.is_ok(),
        error: result.err(),
        final_status,
    }));
}

#[derive(Deserialize)]
struct ImagePullEvent {
    status: Option<String>,
    progress: Option<String>,
    id: Option<String>,
    #[serde(rename = "progressDetail")]
    progress_detail: Option<ImagePullProgressDetail>,
    error: Option<String>,
    #[serde(rename = "errorDetail")]
    error_detail: Option<ImagePullErrorDetail>,
}

#[derive(Deserialize)]
struct ImagePullProgressDetail {
    current: Option<u64>,
    total: Option<u64>,
}

#[derive(Deserialize)]
struct ImagePullErrorDetail {
    message: Option<String>,
}

#[derive(Clone)]
struct PullLayerState {
    status: String,
    current: Option<u64>,
    total: Option<u64>,
}

struct PullProgressTracker {
    image: String,
    summary_status: String,
    summary_detail: Option<String>,
    layers: BTreeMap<String, PullLayerState>,
}

impl PullProgressTracker {
    fn new(image: String) -> Self {
        Self {
            image,
            summary_status: "image_pull.preparing".to_string(),
            summary_detail: None,
            layers: BTreeMap::new(),
        }
    }

    fn apply_event(&mut self, event: ImagePullEvent) -> AppResult<()> {
        let error = event
            .error_detail
            .as_ref()
            .and_then(|detail| detail.message.as_deref())
            .or(event.error.as_deref())
            .filter(|message| !message.trim().is_empty())
            .map(str::to_string);
        if let Some(error) = error {
            return Err(AppError::unavailable("image.pull_failed").with_detail(error));
        }

        let status = event
            .status
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let progress_text = event
            .progress
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());

        if let Some(layer_id) = event
            .id
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
        {
            let layer = self.layers.entry(layer_id).or_insert(PullLayerState {
                status: String::new(),
                current: None,
                total: None,
            });

            if let Some(next_status) = status.clone() {
                layer.status = next_status;
            }

            if let Some(detail) = event.progress_detail {
                layer.current = detail.current;
                layer.total = detail.total;
            }
        } else if let Some(next_status) = status.clone() {
            self.summary_status = next_status;
        }

        if let Some(detail) = progress_text {
            self.summary_detail = Some(detail);
        } else if let Some(next_status) = status {
            self.summary_detail = Some(next_status);
        }

        Ok(())
    }

    fn finish_success(&mut self) {
        self.summary_status = "image_pull.done".to_string();
        self.summary_detail = Some("image_pull.done_detail".to_string());
        for layer in self.layers.values_mut() {
            if !matches!(layer.status.as_str(), "Pull complete" | "Already exists") {
                layer.status = "Pull complete".to_string();
            }
        }
    }

    fn emit(&self, output: &Channel<PullFrame>) {
        let layers: Vec<ImagePullLayerProgress> = self
            .layers
            .iter()
            .map(|(id, state)| ImagePullLayerProgress {
                id: id.clone(),
                status: state.status.clone(),
                current: state.current.map(format_bytes_u64),
                total: state.total.map(format_bytes_u64),
                percent: match (state.current, state.total) {
                    (_, Some(0)) => Some(0.0),
                    (Some(current), Some(total)) if total > 0 => {
                        Some(((current as f64 / total as f64) * 100.0).clamp(0.0, 100.0))
                    }
                    _ if matches!(
                        state.status.as_str(),
                        "Pull complete" | "Already exists" | "Download complete"
                    ) =>
                    {
                        Some(100.0)
                    }
                    _ => None,
                },
            })
            .collect();

        let completed_layers = layers
            .iter()
            .filter(|layer| matches!(layer.status.as_str(), "Pull complete" | "Already exists"))
            .count() as u32;
        let total_layers = layers.len() as u32;

        let _ = output.send(PullFrame::Progress(ImagePullProgress {
            image: self.image.clone(),
            status: self.summary_status.clone(),
            detail: self.summary_detail.clone(),
            layers,
            completed_layers,
            total_layers,
        }));
    }
}

pub async fn start_image_pull(
    ctx: &Arc<AppState>,
    env_id: String,
    image: String,
    output: Channel<PullFrame>,
    platform: Option<String>,
) -> AppResult<String> {
    let result = start_image_pull_inner(ctx, env_id.clone(), image.clone(), output, platform).await;

    if result.is_err() {
        crate::features::activity::audit(ctx, Some(&env_id), "image", Some(&image), "pull", &result).await;
    }
    result
}

async fn start_image_pull_inner(
    ctx: &Arc<AppState>,
    env_id: String,
    image: String,
    output: Channel<PullFrame>,
    platform: Option<String>,
) -> AppResult<String> {
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    ctx.environment_context(&env_id).await?;
    let pull_id = generate_id();
    let (stop_tx, stop_rx) = watch::channel(false);
    info!(target: "clover_lib::features::images", "starting image pull; pull_id={} env_id={} image={}", pull_id, env_id, image);

    start_managed_stream(
        ctx,
        env_id.clone(),
        pull_id.clone(),
        stop_tx,
        crate::features::activity::with_actor(
            crate::features::activity::actor(),
            run_pull_task(env_id, pull_id, image, stop_rx, ctx.clone(), output, platform),
        ),
        "image.pull_streams_lock_failed",
    )
}

pub async fn cancel_image_pull(ctx: &Arc<AppState>, stream_id: String) -> AppResult<()> {
    if stop_managed_stream(ctx, &stream_id, "image.pull_streams_lock_failed")? {
        info!(target: "clover_lib::features::images", "cancelling image pull; pull_id={}", stream_id);
    } else {
        warn!(target: "clover_lib::features::images", "cancel requested for missing image pull; pull_id={}", stream_id);
    }
    Ok(())
}
