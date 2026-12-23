use crate::{
    AppError, AppResult, AppState,
    docker::client::map_bollard_error,
    events::{ImagePullLayerProgress, ImagePullProgress, ImageTaskFrame},
    features::registries::{ImageReference, resolve_credentials_for_image},
    utils::formatting::format_bytes_u64,
};
use bollard::{models::CreateImageInfo, query_parameters::CreateImageOptionsBuilder};
use futures_util::StreamExt;
use std::collections::BTreeMap;
use tauri::ipc::Channel;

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

pub(super) async fn run(
    ctx: &AppState,
    docker: &bollard::Docker,
    image: &str,
    platform: Option<String>,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let mut tracker = PullProgressTracker::new(image.to_string());
    tracker.emit(output);
    let options = pull_options(image, platform.as_deref().unwrap_or_default());
    let credentials = resolve_credentials_for_image(ctx, image).await?;
    let mut stream = docker.create_image(Some(options.build()), None, credentials);
    while let Some(chunk) = stream.next().await {
        tracker.apply_event(chunk.map_err(map_bollard_error)?)?;
        tracker.emit(output);
    }
    tracker.finish_success();
    tracker.emit(output);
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

    fn apply_event(&mut self, event: CreateImageInfo) -> AppResult<()> {
        let error = event
            .error_detail
            .as_ref()
            .and_then(|detail| detail.message.as_deref())
            .filter(|message| !message.trim().is_empty())
            .map(str::to_string);
        if let Some(error) = error {
            return Err(AppError::unavailable("image.pull_failed").with_detail(error));
        }

        let status = event
            .status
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
                layer.current = detail.current.and_then(|v| v.try_into().ok());
                layer.total = detail.total.and_then(|v| v.try_into().ok());
            }
        } else if let Some(next_status) = status.clone() {
            self.summary_status = next_status;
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

    fn emit(&self, output: &Channel<ImageTaskFrame>) {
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
