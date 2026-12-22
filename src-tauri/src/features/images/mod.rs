pub(crate) mod commands;
mod pull;
mod transfer;
pub(crate) mod types;
pub(super) use pull::pull_options;
pub use pull::{cancel_image_pull, start_image_pull};
pub use transfer::{export_image, import_image};
mod updates;
use super::registries::{ImageReference, resolve_credentials_for_image};
use crate::AppState;
use crate::features::images::types::ImageTagInput;
use std::sync::Arc;
pub(super) use updates::forget_update;
pub use updates::{check_image_updates, get_cached_image_updates};

use bollard::models::{
    BuildPruneResponse, ContainerSummary, ImageHistoryResponseItem, ImageInspect, ImagePruneResponse, ImageSummary,
};
use bollard::query_parameters::{
    ListContainersOptionsBuilder, ListImagesOptions, PruneBuildOptionsBuilder, PruneImagesOptionsBuilder,
    PushImageOptionsBuilder, RemoveImageOptionsBuilder, TagImageOptionsBuilder,
};
use futures_util::StreamExt;
use log::{debug, info};

use crate::docker::client::{map_bollard_error, pretty_json};
use crate::docker::mapping::api_image_to_dto;
use crate::error::{AppError, AppResult};
use crate::features::cleanup::CleanupResult;
use crate::features::images::types::Image;
use crate::utils::formatting::{format_bytes_i64, format_bytes_u64, format_unix_seconds};
use crate::utils::sort::sort_by_created_desc_then_id;

pub async fn list_images(ctx: &Arc<AppState>, env_id: String) -> AppResult<Vec<Image>> {
    debug!(target: "clover_lib::features::images", "listing images; env_id={}", env_id);
    let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
    let containers: Vec<ContainerSummary> = docker
        .list_containers(Some(ListContainersOptionsBuilder::default().all(true).build()))
        .await
        .map_err(map_bollard_error)?;

    let mut used_by: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    for c in containers {
        let id = c.image_id.as_deref().unwrap_or_default().trim();
        if id.is_empty() {
            continue;
        }
        *used_by.entry(id.to_string()).or_insert(0) += 1;
    }

    let mut api: Vec<ImageSummary> = docker
        .list_images(None::<ListImagesOptions>)
        .await
        .map_err(map_bollard_error)?;
    sort_by_created_desc_then_id(&mut api, |x| x.created, |x| x.id.clone());
    let mut images = Vec::new();
    for img in api {
        let count = used_by.get(&img.id).copied().unwrap_or_default();
        if img.repo_tags.is_empty() {
            images.push(api_image_to_dto(&img, "<none>:<none>", count));
        }
        for reference in &img.repo_tags {
            images.push(api_image_to_dto(&img, reference, count));
        }
    }
    info!(target: "clover_lib::features::images", "listed images; env_id={} count={}", env_id, images.len());
    Ok(images)
}

pub async fn inspect_image(ctx: &Arc<AppState>, env_id: String, image_id: String) -> AppResult<String> {
    debug!(target: "clover_lib::features::images", "inspecting image; env_id={} image_id={}", env_id, image_id);
    let resp: ImageInspect = ctx
        .environment_context(&env_id)
        .await?
        .docker
        .docker()
        .await?
        .inspect_image(&image_id)
        .await
        .map_err(map_bollard_error)?;
    pretty_json(&resp)
}

pub async fn get_image_history(
    ctx: &Arc<AppState>,
    env_id: String,
    image_id: String,
) -> AppResult<Vec<crate::features::images::types::ImageLayer>> {
    debug!(target: "clover_lib::features::images", "fetching image history; env_id={} image_id={}", env_id, image_id);
    let api: Vec<ImageHistoryResponseItem> = ctx
        .environment_context(&env_id)
        .await?
        .docker
        .docker()
        .await?
        .image_history(&image_id)
        .await
        .map_err(map_bollard_error)?;
    let layers: Vec<crate::features::images::types::ImageLayer> = api
        .into_iter()
        .map(|l| crate::features::images::types::ImageLayer {
            id: l.id,
            created_at: format_unix_seconds(l.created),
            size: format_bytes_i64(l.size),
            command: l.created_by,
            comment: l.comment,
        })
        .collect();
    info!(target: "clover_lib::features::images", "fetched image history; env_id={} image_id={} layers={}", env_id, image_id, layers.len());
    Ok(layers)
}

pub async fn remove_image(ctx: &Arc<AppState>, env_id: String, image_id: String, force: bool) -> AppResult<()> {
    let result = async {
        info!(target: "clover_lib::features::images", "removing image; env_id={} image_id={} force={}", env_id, image_id, force);
        ctx.environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .remove_image(
                &image_id,
                Some(RemoveImageOptionsBuilder::default().force(force).build()),
                None,
            )
            .await
            .map_err(map_bollard_error)
            .map(|_| ())
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "image", Some(&image_id), "remove", &result).await;
    result
}

pub async fn prune_dangling_images(ctx: &Arc<AppState>, env_id: String) -> AppResult<CleanupResult> {
    prune_images(ctx, env_id, true).await
}

pub async fn prune_unused_images(ctx: &Arc<AppState>, env_id: String) -> AppResult<CleanupResult> {
    prune_images(ctx, env_id, false).await
}

pub async fn prune_builder_cache(ctx: &Arc<AppState>, env_id: String) -> AppResult<CleanupResult> {
    let result = async {
        info!(target: "clover_lib::features::images", "pruning builder cache; env_id={}", env_id);
        let response: BuildPruneResponse = ctx
            .environment_context(&env_id)
            .await?
            .docker
            .docker()
            .await?
            .prune_build(Some(PruneBuildOptionsBuilder::default().all(true).build()))
            .await
            .map_err(map_bollard_error)?;

        Ok(CleanupResult {
            deleted_count: response.caches_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
        })
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "image", None, "prune_builder_cache", &result).await;
    result
}

async fn prune_images(ctx: &Arc<AppState>, env_id: String, dangling_only: bool) -> AppResult<CleanupResult> {
    let result = async {
        let action = if dangling_only { "dangling" } else { "unused" };
        info!(target: "clover_lib::features::images", "pruning images; env_id={} action={}", env_id, action);
        let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
        let filters = if dangling_only {
            std::collections::HashMap::from([(String::from("dangling"), vec![String::from("true")])])
        } else {
            std::collections::HashMap::from([(String::from("dangling"), vec![String::from("false")])])
        };
        let response: ImagePruneResponse = docker
            .prune_images(Some(PruneImagesOptionsBuilder::default().filters(&filters).build()))
            .await
            .map_err(map_bollard_error)?;

        Ok(CleanupResult {
            deleted_count: response
                .images_deleted
                .unwrap_or_default()
                .iter()
                .filter(|item| item.deleted.is_some() || item.untagged.is_some())
                .count() as u32,
            reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
        })
    }
    .await;

    super::activity::audit(
        ctx,
        Some(&env_id),
        "image",
        None,
        if dangling_only {
            "prune_dangling"
        } else {
            "prune_unused"
        },
        &result,
    )
    .await;
    result
}

pub async fn tag_image(ctx: &AppState, env_id: String, input: ImageTagInput) -> AppResult<()> {
    let target = format!("{}:{}", input.repo, input.tag);
    let result = async {
        let parsed = ImageReference::parse(&target)?;
        if parsed.name != input.repo || parsed.tag != input.tag || target.contains('@') {
            return Err(AppError::validation("image.invalid_reference"));
        }
        ImageReference::parse(&input.source_image)?;
        let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
        let opts = TagImageOptionsBuilder::default()
            .repo(&input.repo)
            .tag(&input.tag)
            .build();
        let result = docker
            .tag_image(&input.source_image, Some(opts))
            .await
            .map_err(map_bollard_error);
        if result.is_ok() {
            forget_update(ctx, &env_id, &target).await;
        }

        result
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "image", Some(&target), "tag", &result).await;
    result
}

pub async fn push_image(ctx: &AppState, env_id: String, image: String) -> AppResult<()> {
    let result = async {
        let reference = ImageReference::parse(&image)?;
        if image.contains('@') {
            return Err(AppError::validation("image.invalid_reference"));
        }
        let credentials = resolve_credentials_for_image(ctx, &image).await?;
        let docker = super::support::streaming_client(ctx, &env_id).await?;
        let opts = PushImageOptionsBuilder::default().tag(&reference.tag).build();
        let mut stream = docker.push_image(&reference.name, Some(opts), credentials);
        let result = async {
            while let Some(event) = stream.next().await {
                if let Some(error) = event.map_err(map_bollard_error)?.error_detail {
                    return Err(
                        AppError::unavailable("image.push_failed").with_detail(error.message.unwrap_or_default())
                    );
                }
            }
            Ok(())
        }
        .await;
        if result.is_ok() {
            forget_update(ctx, &env_id, &image).await;
        }

        result
    }
    .await;

    super::activity::audit(ctx, Some(&env_id), "image", Some(&image), "push", &result).await;
    result
}
