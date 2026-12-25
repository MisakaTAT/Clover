mod build;
pub(crate) mod commands;
pub(super) mod pull;
mod task;
mod transfer;
pub(crate) mod types;
mod updates;
use super::{registries::ImageReference, support::docker_client};
use crate::AppState;
use crate::features::images::types::ImageTagInput;
pub(crate) use updates::{ImageChanges, forget_update};
pub use updates::{check_image_updates, get_cached_image_updates};

use bollard::models::{BuildPruneResponse, ImageHistoryResponseItem, ImageInspect, ImagePruneResponse};
use bollard::query_parameters::{
    ListImagesOptions, PruneBuildOptionsBuilder, PruneImagesOptionsBuilder, RemoveImageOptionsBuilder,
    TagImageOptionsBuilder,
};
use log::{debug, info};

use crate::docker::client::pretty_json;
use crate::docker::mapping::api_image_to_dto;
use crate::error::{AppError, AppResult};
use crate::features::cleanup::CleanupResult;
use crate::features::containers;
use crate::features::images::types::Image;
use crate::utils::formatting::{format_bytes_i64, format_bytes_u64, format_unix_seconds};
use crate::utils::sort::sort_by_created_desc_then_id;

pub async fn list_images(ctx: &AppState, env_id: &str) -> AppResult<Vec<Image>> {
    debug!(target: "clover_lib::features::images", "listing images; env_id={}", env_id);
    let docker = docker_client(ctx, env_id).await?;
    let (api_result, containers_result) = tokio::join!(
        docker.list_images(None::<ListImagesOptions>),
        containers::container_summaries(ctx, env_id)
    );
    let mut api = api_result?;
    let containers = containers_result?;

    let mut used_by: std::collections::HashMap<&str, u32> = std::collections::HashMap::new();
    for c in containers.iter() {
        let id = c.image_id.as_deref().unwrap_or_default().trim();
        if id.is_empty() {
            continue;
        }
        *used_by.entry(id).or_insert(0) += 1;
    }

    sort_by_created_desc_then_id(&mut api, |x| x.created, |x| x.id.clone());
    let mut images = Vec::new();
    for img in api {
        let count = used_by.get(img.id.as_str()).copied().unwrap_or_default();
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

pub async fn inspect_image(ctx: &AppState, env_id: &str, image_id: &str) -> AppResult<String> {
    debug!(target: "clover_lib::features::images", "inspecting image; env_id={} image_id={}", env_id, image_id);
    let resp: ImageInspect = docker_client(ctx, env_id)
        .await?
        .inspect_image(image_id, None::<bollard::query_parameters::InspectImageOptions>)
        .await?;
    pretty_json(&resp)
}

pub async fn get_image_history(
    ctx: &AppState,
    env_id: &str,
    image_id: &str,
) -> AppResult<Vec<crate::features::images::types::ImageLayer>> {
    debug!(target: "clover_lib::features::images", "fetching image history; env_id={} image_id={}", env_id, image_id);
    let api: Vec<ImageHistoryResponseItem> = docker_client(ctx, env_id).await?.image_history(image_id).await?;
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

pub async fn remove_image(ctx: &AppState, env_id: &str, image_id: &str, force: bool) -> AppResult<()> {
    super::activity::audited(ctx, Some(env_id), "image", Some(image_id), "remove", async {
        info!(target: "clover_lib::features::images", "removing image; env_id={} image_id={} force={}", env_id, image_id, force);
        docker_client(ctx, env_id).await?
            .remove_image(
                image_id,
                Some(RemoveImageOptionsBuilder::default().force(force).build()),
                None,
            )
            .await?;
        forget_update(ctx, env_id, image_id).await;
        Ok(())
    }).await
}

pub async fn prune_dangling_images(ctx: &AppState, env_id: &str) -> AppResult<CleanupResult> {
    prune_images(ctx, env_id, true).await
}

pub async fn prune_unused_images(ctx: &AppState, env_id: &str) -> AppResult<CleanupResult> {
    prune_images(ctx, env_id, false).await
}

pub async fn prune_builder_cache(ctx: &AppState, env_id: &str) -> AppResult<CleanupResult> {
    super::activity::audited(ctx, Some(env_id), "image", None, "prune_builder_cache", async {
        info!(target: "clover_lib::features::images", "pruning builder cache; env_id={}", env_id);
        let response: BuildPruneResponse = docker_client(ctx, env_id)
            .await?
            .prune_build(Some(PruneBuildOptionsBuilder::default().all(true).build()))
            .await?;

        Ok(CleanupResult {
            deleted_count: response.caches_deleted.unwrap_or_default().len() as u32,
            reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
        })
    })
    .await
}

async fn prune_images(ctx: &AppState, env_id: &str, dangling_only: bool) -> AppResult<CleanupResult> {
    super::activity::audited(
        ctx,
        Some(env_id),
        "image",
        None,
        if dangling_only {
            "prune_dangling"
        } else {
            "prune_unused"
        },
        async {
            let action = if dangling_only { "dangling" } else { "unused" };
            info!(target: "clover_lib::features::images", "pruning images; env_id={} action={}", env_id, action);
            let docker = docker_client(ctx, env_id).await?;
            let filters = if dangling_only {
                std::collections::HashMap::from([(String::from("dangling"), vec![String::from("true")])])
            } else {
                std::collections::HashMap::from([(String::from("dangling"), vec![String::from("false")])])
            };
            let response: ImagePruneResponse = docker
                .prune_images(Some(PruneImagesOptionsBuilder::default().filters(&filters).build()))
                .await?;

            Ok(CleanupResult {
                deleted_count: response
                    .images_deleted
                    .unwrap_or_default()
                    .iter()
                    .filter(|item| item.deleted.is_some() || item.untagged.is_some())
                    .count() as u32,
                reclaimed: format_bytes_u64(response.space_reclaimed.unwrap_or(0) as u64),
            })
        },
    )
    .await
}

pub async fn tag_image(ctx: &AppState, env_id: &str, input: ImageTagInput) -> AppResult<()> {
    let target = format!("{}:{}", input.repo, input.tag);
    super::activity::audited(ctx, Some(env_id), "image", Some(&target), "tag", async {
        let parsed = ImageReference::parse(&target)?;
        if parsed.name != input.repo || parsed.tag != input.tag || target.contains('@') {
            return Err(AppError::validation("image.invalid_reference"));
        }
        ImageReference::parse(&input.source_image)?;
        let docker = docker_client(ctx, env_id).await?;
        let opts = TagImageOptionsBuilder::default()
            .repo(&input.repo)
            .tag(&input.tag)
            .build();
        docker.tag_image(&input.source_image, Some(opts)).await?;
        forget_update(ctx, env_id, &target).await;
        Ok(())
    })
    .await
}
