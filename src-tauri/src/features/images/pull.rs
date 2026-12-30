use crate::{
    AppError, AppResult, AppState,
    events::{ImagePullLayerProgress, ImagePullProgress, ImageTaskFrame},
    features::registries::{ImageReference, resolve_credentials_for_image},
    utils::formatting::format_bytes_u64,
};
use bollard::{models::CreateImageInfo, query_parameters::CreateImageOptionsBuilder};
use futures_util::StreamExt;
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};
use tauri::ipc::Channel;

const PULL_PROGRESS_INTERVAL: Duration = Duration::from_millis(80);

fn pull_options(image: &str, platform: &str) -> CreateImageOptionsBuilder {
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

pub(crate) async fn run(
    ctx: &AppState,
    env_id: &str,
    docker: &bollard::Docker,
    image: &str,
    platform: &str,
    output: Option<&Channel<ImageTaskFrame>>,
) -> AppResult<()> {
    let mut progress = output.map(|channel| {
        let mut tracker = PullProgressTracker::new(image.to_string());
        tracker.emit(channel);
        (channel, tracker)
    });
    let options = pull_options(image, platform);
    let credentials = resolve_credentials_for_image(ctx, image).await?;
    let mut stream = docker.create_image(Some(options.build()), None, credentials);
    while let Some(chunk) = stream.next().await {
        let event = chunk?;
        if let Some(detail) = event.error_detail {
            let mut error = AppError::unavailable("image.pull_failed");
            error.detail = detail.message;
            return Err(error);
        }
        if let Some((channel, tracker)) = &mut progress {
            let state_changed = tracker.apply_event(event);
            if state_changed || tracker.last_emit.elapsed() >= PULL_PROGRESS_INTERVAL {
                tracker.emit(channel);
            }
        }
    }
    super::updates::invalidate_updates(ctx, env_id, Some(image)).await;
    if let Some((channel, mut tracker)) = progress {
        tracker.finish_success();
        tracker.emit(channel);
    }
    Ok(())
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
    last_emit: Instant,
}

impl PullProgressTracker {
    fn new(image: String) -> Self {
        Self {
            image,
            summary_status: "image_pull.preparing".to_string(),
            summary_detail: None,
            layers: BTreeMap::new(),
            last_emit: Instant::now() - PULL_PROGRESS_INTERVAL,
        }
    }

    fn apply_event(&mut self, event: CreateImageInfo) -> bool {
        let mut state_changed = false;
        let status = event
            .status
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        if let Some(layer_id) = event
            .id
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
        {
            let is_new = !self.layers.contains_key(&layer_id);
            let layer = self.layers.entry(layer_id).or_insert(PullLayerState {
                status: String::new(),
                current: None,
                total: None,
            });
            if is_new {
                state_changed = true;
            }

            if let Some(next_status) = status
                && layer.status != next_status
            {
                layer.status = next_status;
                state_changed = true;
            }

            if let Some(detail) = event.progress_detail {
                layer.current = detail.current.and_then(|v| v.try_into().ok());
                layer.total = detail.total.and_then(|v| v.try_into().ok());
            }
        } else if let Some(next_status) = status
            && self.summary_status != next_status
        {
            self.summary_status = next_status;
            state_changed = true;
        }
        state_changed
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

    fn emit(&mut self, output: &Channel<ImageTaskFrame>) {
        self.last_emit = Instant::now();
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

        let _ = output.send(ImageTaskFrame::Progress(ImagePullProgress {
            image: self.image.clone(),
            status: self.summary_status.clone(),
            detail: self.summary_detail.clone(),
            layers,
            completed_layers,
            total_layers,
        }));
    }
}
