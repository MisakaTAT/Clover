use crate::{
    AppResult, AppState, db,
    features::images::types::{ImageUpdateCheckResult, ImageUpdateStatus},
    features::registries::{ImageReference, RegistryClient},
    features::support::docker_client,
};
use futures_util::{StreamExt, stream};
use tokio::sync::broadcast::{self, error::TryRecvError};

#[derive(serde::Serialize)]
pub(crate) struct ImageCheckSummary {
    #[serde(skip)]
    pub status: &'static str,
    pub total: usize,
    pub current: usize,
    pub updates: usize,
    pub failed: usize,
    pub skipped: usize,
}

pub(crate) fn check_summary(rows: &[ImageUpdateCheckResult], total: usize) -> ImageCheckSummary {
    let (mut current, mut updates, mut failed) = (0, 0, 0);
    // Rows invalidated during the check and images without a comparable digest are both skipped.
    let mut skipped = total.saturating_sub(rows.len());
    for row in rows {
        match row.status {
            ImageUpdateStatus::UpToDate => current += 1,
            ImageUpdateStatus::UpdateAvailable => updates += 1,
            ImageUpdateStatus::Unknown => skipped += 1,
            ImageUpdateStatus::Error => failed += 1,
        }
    }
    ImageCheckSummary {
        status: crate::features::activity::batch_status(current + updates, failed, skipped),
        total,
        current,
        updates,
        failed,
        skipped,
    }
}

// Each check subscribes only for its duration. A changed tag must not regain a stale badge
// when another repository in the same batch takes longer to respond.
type Change = (String, Option<String>);
pub(crate) struct ImageChanges(broadcast::Sender<Change>);

impl Default for ImageChanges {
    fn default() -> Self {
        Self(broadcast::channel(256).0)
    }
}

fn same_target(row: &ImageUpdateCheckResult, target: &ImageReference) -> bool {
    ImageReference::parse(&row.image)
        .is_ok_and(|r| r.host == target.host && r.repo == target.repo && r.tag == target.tag)
}

fn discard_changed(env: &str, changes: &mut broadcast::Receiver<Change>, results: &mut Vec<ImageUpdateCheckResult>) {
    loop {
        match changes.try_recv() {
            Ok((id, _)) if id != env => continue,
            Ok((_, Some(image))) => {
                if let Ok(target) = ImageReference::parse(&image) {
                    results.retain(|row| !same_target(row, &target));
                }
            }
            // Imports may replace arbitrary tags. A missed change also invalidates the batch.
            Ok((_, None)) | Err(TryRecvError::Lagged(_)) => {
                results.clear();
                break;
            }
            Err(_) => break,
        }
    }
}

async fn check_one(
    ctx: &AppState,
    docker: &bollard::Docker,
    registry: &RegistryClient,
    local_digests: &std::collections::HashMap<String, Vec<String>>,
    image: String,
) -> ImageUpdateCheckResult {
    let mut result = ImageUpdateCheckResult {
        image,
        local_digest: None,
        remote_digest: None,
        status: ImageUpdateStatus::Unknown,
        checked_at: db::now(),
        error: None,
        error_detail: None,
    };
    let check: AppResult<()> = async {
        let target = ImageReference::parse(&result.image)?;
        let repo_digests = match local_digests.get(&cache_key(&result.image)) {
            Some(cached) => cached.clone(),
            None => docker
                .inspect_image(&result.image, None::<bollard::query_parameters::InspectImageOptions>)
                .await?
                .repo_digests
                .unwrap_or_default(),
        };
        // An image can be tagged in several registries. Never compare an unrelated repository's digest.
        let digests: Vec<_> = repo_digests
            .into_iter()
            .filter_map(|entry| {
                let (name, digest) = entry.split_once('@')?;
                let reference = ImageReference::parse(name).ok()?;
                (reference.host == target.host && reference.repo == target.repo && !digest.is_empty())
                    .then(|| digest.to_string())
            })
            .collect();
        result.local_digest = digests.first().cloned();
        if digests.is_empty() {
            return Ok(());
        }
        result.remote_digest = registry.digest(ctx, &target).await?;
        if let Some(remote) = &result.remote_digest {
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
        result.error_detail = error.detail;
    }
    result
}

fn cache_key(image: &str) -> String {
    match ImageReference::parse(image) {
        Ok(target) => format!("{}/{}:{}", target.host, target.repo, target.tag),
        Err(_) => image.to_owned(),
    }
}

fn merge_checks(
    cached: Vec<ImageUpdateCheckResult>,
    results: &[ImageUpdateCheckResult],
) -> Vec<ImageUpdateCheckResult> {
    let mut merged = std::collections::BTreeMap::new();
    for row in cached.into_iter().chain(results.iter().cloned()) {
        merged.insert(cache_key(&row.image), row);
    }
    merged.into_values().collect()
}

pub async fn check_image_updates(
    ctx: &AppState,
    env_id: &str,
    images: Vec<String>,
    mut progress: impl FnMut(u32),
) -> AppResult<Vec<ImageUpdateCheckResult>> {
    let docker = docker_client(ctx, env_id).await?;
    let registry = RegistryClient::new(ctx).await?;
    let mut changes = ctx.runtime.image_changes.0.subscribe();
    let mut local_digests = std::collections::HashMap::new();
    if images.len() > 1
        && let Ok(listed) = docker
            .list_images(None::<bollard::query_parameters::ListImagesOptions>)
            .await
    {
        for summary in listed {
            if summary.repo_digests.is_empty() {
                continue;
            }
            for tag in summary.repo_tags {
                local_digests.insert(cache_key(&tag), summary.repo_digests.clone());
            }
        }
    }
    let mut results = Vec::with_capacity(images.len());
    let mut checks = stream::iter(images)
        .map(|image| check_one(ctx, &docker, &registry, &local_digests, image))
        .buffer_unordered(6);
    while let Some(row) = checks.next().await {
        results.push(row);
        progress(results.len() as u32);
    }
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    discard_changed(env_id, &mut changes, &mut results);
    // A check can target a single container or stack. Merge under the same write lock as invalidation.
    let key = format!("image_updates:{env_id}");
    let cached = db::kv::get(&mut *tx, &key)
        .await?
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_default();
    let merged = merge_checks(cached, &results);
    db::kv::set(&mut *tx, &key, &serde_json::to_value(merged)?).await?;
    tx.commit().await?;
    Ok(results)
}

pub async fn get_cached_image_updates(ctx: &AppState, env_id: &str) -> AppResult<Vec<ImageUpdateCheckResult>> {
    let data = db::kv::get(&ctx.db, &format!("image_updates:{env_id}")).await?;
    Ok(data.map(serde_json::from_value).transpose()?.unwrap_or_default())
}

pub(crate) async fn forget_update(ctx: &AppState, env: &str, image: &str) {
    invalidate_updates(ctx, env, Some(image)).await;
}

pub(super) async fn invalidate_updates(ctx: &AppState, env: &str, image: Option<&str>) {
    let _ = ctx
        .runtime
        .image_changes
        .0
        .send((env.to_owned(), image.map(str::to_owned)));
    // A completed Docker action must stay successful even if the cache is unavailable.
    let result: AppResult<()> = async {
        let key = format!("image_updates:{env}");
        let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
        if let Some(data) = db::kv::get(&mut *tx, &key).await? {
            let mut cached: Vec<ImageUpdateCheckResult> = serde_json::from_value(data)?;
            if let Some(image) = image {
                let target = ImageReference::parse(image)?;
                cached.retain(|row| !same_target(row, &target));
            } else {
                cached.clear();
            }
            db::kv::set(&mut *tx, &key, &serde_json::to_value(cached)?).await?;
        }
        tx.commit().await?;
        Ok(())
    }
    .await;
    if let Err(err) = result {
        log::warn!(
            "Could not invalidate image update cache; env_id={env} image={image:?} code={}",
            err.code
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_summary_distinguishes_failures_from_skipped_images() {
        use ImageUpdateStatus::*;
        let rows = [Unknown, Error, UpdateAvailable, UpToDate].map(|status| ImageUpdateCheckResult {
            image: "web".into(),
            local_digest: None,
            remote_digest: None,
            status,
            checked_at: String::new(),
            error: None,
            error_detail: None,
        });
        assert_eq!(check_summary(&[], 0).status, "ok");
        assert_eq!(check_summary(&[], 1).status, "skipped");
        assert_eq!(check_summary(&rows[..1], 1).status, "skipped");
        assert_eq!(check_summary(&rows[..2], 2).status, "error");
        assert_eq!(check_summary(&rows[2..], 3).status, "ok");
        let summary = check_summary(&rows, 5);
        assert_eq!(summary.status, "partial");
        assert_eq!(
            (summary.current, summary.updates, summary.failed, summary.skipped),
            (1, 1, 1, 2)
        );
    }

    #[test]
    fn scoped_check_replaces_aliases_and_preserves_other_tags() {
        let row = |image: &str| ImageUpdateCheckResult {
            image: image.into(),
            local_digest: None,
            remote_digest: None,
            status: ImageUpdateStatus::Unknown,
            checked_at: String::new(),
            error: None,
            error_detail: None,
        };
        let merged = merge_checks(vec![row("web"), row("web:dev")], &[row("docker.io/library/web:latest")]);
        assert_eq!(merged.len(), 2);
        assert!(merged.iter().any(|r| r.image == "web:dev"));
        assert!(merged.iter().any(|r| r.image == "docker.io/library/web:latest"));
    }

    #[test]
    fn pending_check_ignores_changed_aliases_only_in_its_environment() {
        let changes = ImageChanges::default();
        let mut rx = changes.0.subscribe();
        let mut results: Vec<_> = ["nginx:latest", "nginx:stable"]
            .into_iter()
            .map(|image| ImageUpdateCheckResult {
                image: image.to_string(),
                local_digest: None,
                remote_digest: None,
                status: ImageUpdateStatus::Unknown,
                checked_at: String::new(),
                error: None,
                error_detail: None,
            })
            .collect();
        changes.0.send(("b".into(), None)).unwrap();
        changes
            .0
            .send(("a".into(), Some("docker.io/library/nginx".into())))
            .unwrap();
        discard_changed("a", &mut rx, &mut results);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].image, "nginx:stable");
        changes.0.send(("a".into(), None)).unwrap();
        discard_changed("a", &mut rx, &mut results);
        assert!(results.is_empty());
    }
}
