use crate::{
    AppResult, AppState, db,
    docker::client::map_bollard_error,
    features::images::types::{ImageUpdateCheckResult, ImageUpdateStatus},
    features::registries::{ImageReference, RegistryClient},
};
use futures_util::{StreamExt, stream};

async fn check_one(
    ctx: &AppState,
    docker: &bollard::Docker,
    registry: &RegistryClient,
    image: String,
) -> ImageUpdateCheckResult {
    let mut result = ImageUpdateCheckResult {
        image,
        local_digest: None,
        remote_digest: None,
        status: ImageUpdateStatus::Unknown,
        checked_at: db::now(),
        error: None,
    };
    let check: AppResult<()> = async {
        let target = ImageReference::parse(&result.image)?;
        let local = docker.inspect_image(&result.image).await.map_err(map_bollard_error)?;
        // An image can be tagged in several registries. Never compare an unrelated repository's digest.
        let digests: Vec<_> = local
            .repo_digests
            .unwrap_or_default()
            .into_iter()
            .filter_map(|entry| {
                let (name, digest) = entry.split_once('@')?;
                let reference = ImageReference::parse(name).ok()?;
                (reference.host == target.host && reference.repo == target.repo && !digest.is_empty())
                    .then(|| digest.to_string())
            })
            .collect();
        result.local_digest = digests.first().cloned();
        result.remote_digest = registry.digest(ctx, &target).await?;
        if let (Some(_), Some(remote)) = (&result.local_digest, &result.remote_digest) {
            result.status = if digests.contains(remote) {
                result.local_digest = Some(remote.clone());
                ImageUpdateStatus::UpToDate
            } else {
                ImageUpdateStatus::UpdateAvailable
            };
        }
        Ok(())
    }
    .await;
    if let Err(error) = check {
        result.status = ImageUpdateStatus::Error;
        result.error = Some(error.code);
    }
    result
}

pub async fn check_image_updates(
    ctx: &AppState,
    env_id: String,
    images: Vec<String>,
) -> AppResult<Vec<ImageUpdateCheckResult>> {
    let docker = ctx.environment_context(&env_id).await?.docker.docker().await?;
    let registry = RegistryClient::new()?;
    let results: Vec<_> = stream::iter(images)
        .map(|image| check_one(ctx, &docker, &registry, image))
        .buffered(6)
        .collect()
        .await;
    db::kv::set(
        &ctx.db,
        &format!("image_updates:{env_id}"),
        &serde_json::to_value(&results)?,
    )
    .await?;
    Ok(results)
}

pub async fn get_cached_image_updates(ctx: &AppState, env_id: String) -> AppResult<Vec<ImageUpdateCheckResult>> {
    let data = db::kv::get(&ctx.db, &format!("image_updates:{env_id}")).await?;
    Ok(data.map(serde_json::from_value).transpose()?.unwrap_or_default())
}

pub(crate) async fn forget_update(ctx: &AppState, env: &str, image: &str) {
    // A completed Docker action must stay successful even if the cache is unavailable.
    let result: AppResult<()> = async {
        let key = format!("image_updates:{env}");
        let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
        if let Some(data) = db::kv::get(&mut *tx, &key).await? {
            let mut cached: Vec<ImageUpdateCheckResult> = serde_json::from_value(data)?;
            let target = ImageReference::parse(image)?;
            cached.retain(|row| {
                !ImageReference::parse(&row.image)
                    .is_ok_and(|r| r.host == target.host && r.repo == target.repo && r.tag == target.tag)
            });
            db::kv::set(&mut *tx, &key, &serde_json::to_value(cached)?).await?;
        }
        tx.commit().await?;
        Ok(())
    }
    .await;
    if let Err(err) = result {
        log::warn!("Could not invalidate image update cache: {err}");
    }
}
