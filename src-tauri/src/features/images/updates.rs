use crate::{
    AppResult, AppState, db,
    events::DockerEvent,
    features::images::types::{ImageUpdateCheckResult, ImageUpdateStatus},
    features::registries::{ImageReference, RegistryClient},
    features::support::docker_client,
};
use futures_util::{StreamExt, stream};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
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
#[derive(Default, Debug)]
struct ChangedImages {
    tags: HashSet<String>,
    ids: HashSet<String>,
}

fn image_id(id: &str) -> &str {
    id.strip_prefix("sha256:").unwrap_or(id)
}

impl ChangedImages {
    fn matches(&self, row: &ImageUpdateCheckResult) -> bool {
        self.tags.contains(&cache_key(&row.image))
            || row
                .local_image_id
                .as_deref()
                .is_some_and(|id| self.ids.contains(image_id(id)))
    }
}

type Change = (String, Option<Arc<ChangedImages>>);
pub(crate) struct ImageChanges {
    sender: broadcast::Sender<Change>,
    checks: crate::runtime::KeyedLocks,
}

impl Default for ImageChanges {
    fn default() -> Self {
        Self {
            sender: broadcast::channel(256).0,
            checks: Default::default(),
        }
    }
}

impl ImageChanges {
    // The environment transaction holds the write lock used by check_image_updates.
    pub(crate) async fn clear_environment(&self, db: &mut sqlx::SqliteConnection, env: &str) -> AppResult<()> {
        sqlx::query("DELETE FROM kv_settings WHERE key = ?")
            .bind(format!("image_updates:{env}"))
            .execute(db)
            .await?;
        let _ = self.sender.send((env.to_owned(), None));
        Ok(())
    }
}

fn discard_changed(env: &str, changes: &mut broadcast::Receiver<Change>, results: &mut Vec<ImageUpdateCheckResult>) {
    loop {
        match changes.try_recv() {
            Ok((id, _)) if id != env => continue,
            Ok((_, Some(changed))) => results.retain(|row| !changed.matches(row)),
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
    local_images: &HashMap<String, &bollard::models::ImageSummary>,
    image: String,
) -> ImageUpdateCheckResult {
    let mut result = ImageUpdateCheckResult {
        image,
        local_image_id: None,
        local_digest: None,
        remote_digest: None,
        status: ImageUpdateStatus::Unknown,
        checked_at: db::now(),
        error: None,
        error_detail: None,
    };
    let check: AppResult<()> = async {
        let target = ImageReference::parse(&result.image)?;
        let inspected;
        let repo_digests = if let Some(summary) = local_images.get(&cache_key(&result.image)) {
            result.local_image_id = Some(summary.id.clone());
            summary.repo_digests.as_slice()
        } else {
            inspected = docker
                .inspect_image(&result.image, None::<bollard::query_parameters::InspectImageOptions>)
                .await?;
            result.local_image_id = inspected.id;
            inspected.repo_digests.as_deref().unwrap_or_default()
        };
        // An image can be tagged in several registries. Never compare an unrelated repository's digest.
        let digests: Vec<_> = repo_digests
            .iter()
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

const IMAGE_CHECK_CONCURRENCY: usize = 6;

pub async fn check_image_updates(
    ctx: &AppState,
    env_id: &str,
    images: Vec<String>,
    mut progress: impl FnMut(u32),
) -> AppResult<Vec<ImageUpdateCheckResult>> {
    // Serialize manual and scheduled batches through commit. A queued batch
    // must not resolve its old image names against a replacement host.
    let revision = ctx.runtime.connection_revision(env_id);
    let _batch = ctx.runtime.image_changes.checks.acquire(env_id).await;
    let mut changes = {
        let _session = ctx.runtime.sessions.acquire(env_id).await;
        if ctx.runtime.connection_revision(env_id) != revision {
            return Ok(Vec::new());
        }
        ctx.runtime.image_changes.sender.subscribe()
    };
    let docker = docker_client(ctx, env_id).await?;
    let registry = RegistryClient::new(ctx).await?;
    let listed = if images.len() > 1 {
        docker
            .list_images(None::<bollard::query_parameters::ListImagesOptions>)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let mut local_images = HashMap::new();
    for summary in &listed {
        if summary.repo_digests.is_empty() {
            continue;
        }
        for tag in &summary.repo_tags {
            local_images.insert(cache_key(tag), summary);
        }
    }
    let mut results = Vec::with_capacity(images.len());
    let mut checks = stream::iter(images)
        .map(|image| check_one(ctx, &docker, &registry, &local_images, image))
        .buffer_unordered(IMAGE_CHECK_CONCURRENCY);
    while let Some(row) = checks.next().await {
        results.push(row);
        progress(results.len() as u32);
    }
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    discard_changed(env_id, &mut changes, &mut results);
    if results.is_empty() {
        return Ok(results);
    }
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
    notify_updates(ctx, env_id);
    Ok(results)
}

pub async fn get_cached_image_updates(ctx: &AppState, env_id: &str) -> AppResult<Vec<ImageUpdateCheckResult>> {
    let data = db::kv::get(&ctx.db, &format!("image_updates:{env_id}")).await?;
    Ok(data.map(serde_json::from_value).transpose()?.unwrap_or_default())
}

fn notify_updates(ctx: &AppState, env_id: &str) {
    ctx.events.emit(&crate::events::ImageUpdatesChanged {
        env_id: env_id.to_owned(),
    });
}

pub(super) async fn invalidate_updates(ctx: &AppState, env: &str, image: Option<&str>) {
    let changed = image.map(|name| ChangedImages {
        tags: HashSet::from([cache_key(name)]),
        ..Default::default()
    });
    forget_matching(ctx, env, changed).await;
}

pub(super) async fn forget_removed(
    ctx: &AppState,
    env: &str,
    removed: &[bollard::models::ImageDeleteResponseItem],
    requested: Option<&str>,
) {
    let mut changed = ChangedImages::default();
    for item in removed {
        if let Some(tag) = &item.untagged {
            changed.tags.insert(cache_key(tag));
        }
        if let Some(id) = &item.deleted {
            changed.ids.insert(image_id(id).to_owned());
        }
    }
    if let Some(name) = requested {
        changed.tags.insert(cache_key(name));
        changed.ids.insert(image_id(name).to_owned());
    }
    if !changed.tags.is_empty() || !changed.ids.is_empty() {
        forget_matching(ctx, env, Some(changed)).await;
    }
}

async fn forget_matching(ctx: &AppState, env: &str, changed: Option<ChangedImages>) {
    let changed = changed.map(Arc::new);
    let _ = ctx.runtime.image_changes.sender.send((env.to_owned(), changed.clone()));
    remove_cached(ctx, env, ctx.runtime.connection_revision(env), |row| {
        changed.as_ref().is_none_or(|images| images.matches(row))
    })
    .await;
}

// Docker emits one event per tag, including pulls from Compose and other clients.
// Cancel affected checks immediately, but write SQLite once per stream refresh.
#[derive(Default)]
pub(crate) struct ImageEventBatch {
    tags: HashMap<String, chrono::DateTime<chrono::Utc>>,
    ids: HashMap<String, chrono::DateTime<chrono::Utc>>,
}

impl ImageEventBatch {
    pub(crate) fn record(&mut self, ctx: &AppState, env: &str, event: &DockerEvent) {
        // A tag change must not invalidate every alias of the same image ID.
        // Pull events may put the reference in Actor.ID instead of Attributes.name.
        let is_id = |value: &str| {
            value.starts_with("sha256:") || (value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        };
        let actor = event.actor_id.trim();
        let name = [event.actor_name.trim(), event.actor_image.trim(), actor]
            .into_iter()
            .find(|name| !name.is_empty() && !is_id(name));
        let mut change = ChangedImages::default();
        let now = chrono::Utc::now();
        if let Some(name) = name.filter(|_| event.action != "delete" || !is_id(actor)) {
            let key = cache_key(name);
            self.tags.insert(key.clone(), now);
            change.tags.insert(key);
        } else if is_id(actor) {
            let id = image_id(actor).to_owned();
            self.ids.insert(id.clone(), now);
            change.ids.insert(id);
        } else {
            // The resource refresh still checks current local IDs for anonymous events.
            return;
        }
        let _ = ctx
            .runtime
            .image_changes
            .sender
            .send((env.to_owned(), Some(Arc::new(change))));
    }

    fn invalidates(&self, row: &ImageUpdateCheckResult) -> bool {
        let tag = self.tags.get(&cache_key(&row.image));
        let id = row.local_image_id.as_deref().and_then(|id| self.ids.get(image_id(id)));
        // Both timestamps are local. A new check can finish during the refresh window.
        tag.max(id).is_some_and(|observed| {
            chrono::DateTime::parse_from_rfc3339(&row.checked_at)
                .ok()
                .is_none_or(|checked| checked <= *observed)
        })
    }

    pub(crate) async fn flush(&mut self, ctx: &AppState, env: &str, revision: u32) {
        if self.tags.is_empty() && self.ids.is_empty() {
            return;
        }
        remove_cached(ctx, env, revision, |row| self.invalidates(row)).await;
        self.tags.clear();
        self.ids.clear();
    }
}

async fn remove_cached(ctx: &AppState, env: &str, revision: u32, remove: impl Fn(&ImageUpdateCheckResult) -> bool) {
    // A completed Docker action must stay successful even if the cache is unavailable.
    let result: AppResult<()> = async {
        let key = format!("image_updates:{env}");
        let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
        if ctx.runtime.connection_revision(env) != revision {
            return Ok(());
        }
        let Some(data) = db::kv::get(&mut *tx, &key).await? else {
            return Ok(());
        };
        let mut cached: Vec<ImageUpdateCheckResult> = serde_json::from_value(data)?;
        let count = cached.len();
        cached.retain(|row| !remove(row));
        if cached.len() == count {
            return Ok(());
        }
        db::kv::set(&mut *tx, &key, &serde_json::to_value(cached)?).await?;
        tx.commit().await?;
        notify_updates(ctx, env);
        Ok(())
    }
    .await;
    if let Err(err) = result {
        log::warn!(
            "Could not invalidate image update cache; env_id={env} code={}",
            err.code
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn switching_hosts_discards_cached_and_in_flight_checks() -> AppResult<()> {
        use crate::features::environments::{
            create_environment,
            types::{EnvironmentConnection, EnvironmentInput},
            update_environment,
        };
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
        let local = |path: &str| EnvironmentInput {
            name: "test".into(),
            group_name: None,
            tags: vec![],
            connection: EnvironmentConnection::Local {
                socket_path: Some(path.into()),
            },
        };
        let env = create_environment(&ctx, local("/old")).await?;
        let key = format!("image_updates:{}", env.id);
        let legacy = serde_json::json!([{"image":"web", "status":"up_to_date", "checked_at":"yesterday"}]);
        db::kv::set(&ctx.db, &key, &legacy).await?;
        let mut changes = ctx.runtime.image_changes.sender.subscribe();
        let mut renamed = local("/old");
        renamed.name = "renamed".into();
        update_environment(&ctx, &env.id, renamed).await?;
        let mut rows = get_cached_image_updates(&ctx, &env.id).await?;
        assert_eq!(rows.len(), 1);
        assert!(rows[0].local_image_id.is_none());
        assert!(matches!(changes.try_recv(), Err(TryRecvError::Empty)));
        update_environment(&ctx, &env.id, local("/new")).await?;
        assert!(db::kv::get(&ctx.db, &key).await?.is_none());
        discard_changed(&env.id, &mut changes, &mut rows);
        assert!(rows.is_empty());
        Ok(())
    }

    #[test]
    fn check_summary_distinguishes_failures_from_skipped_images() {
        use ImageUpdateStatus::*;
        let rows = [Unknown, Error, UpdateAvailable, UpToDate].map(|status| ImageUpdateCheckResult {
            image: "web".into(),
            local_image_id: None,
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

    #[tokio::test]
    async fn queued_batch_skips_replacement_host_before_resolving_docker() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
        let guard = ctx.runtime.image_changes.checks.acquire("dev").await;
        let check = check_image_updates(&ctx, "dev", vec!["web".into()], |_| {});
        tokio::pin!(check);
        assert!(futures_util::poll!(&mut check).is_pending());
        ctx.runtime.connection_changed("dev");
        drop(guard);
        assert!(check.await?.is_empty());
        Ok(())
    }

    #[tokio::test]
    async fn prune_keeps_unrelated_cached_checks() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
        let rows = serde_json::json!([
            {"image":"nginx", "status":"up_to_date", "checked_at":"now"},
            {"image":"web", "local_image_id":"sha256:abc", "status":"up_to_date", "checked_at":"now"},
            {"image":"db", "status":"up_to_date", "checked_at":"now"}
        ]);
        db::kv::set(&ctx.db, "image_updates:dev", &rows).await?;
        let removed = bollard::models::ImageDeleteResponseItem {
            untagged: Some("docker.io/library/nginx:latest".into()),
            deleted: Some("sha256:abc".into()),
        };
        let mut changes = ctx.runtime.image_changes.sender.subscribe();
        let mut in_flight = get_cached_image_updates(&ctx, "dev").await?;
        forget_removed(&ctx, "dev", &[removed], None).await;
        discard_changed("dev", &mut changes, &mut in_flight);
        assert_eq!(in_flight.len(), 1);
        assert_eq!(in_flight[0].image, "db");
        let cached = get_cached_image_updates(&ctx, "dev").await?;
        assert_eq!(cached.len(), 1);
        assert_eq!(cached[0].image, "db");
        Ok(())
    }

    #[test]
    fn scoped_check_replaces_aliases_and_preserves_other_tags() {
        let row = |image: &str| ImageUpdateCheckResult {
            image: image.into(),
            local_image_id: None,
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
        let mut rx = changes.sender.subscribe();
        let mut results: Vec<_> = ["nginx:latest", "nginx:stable"]
            .into_iter()
            .map(|image| ImageUpdateCheckResult {
                image: image.to_string(),
                local_image_id: None,
                local_digest: None,
                remote_digest: None,
                status: ImageUpdateStatus::Unknown,
                checked_at: String::new(),
                error: None,
                error_detail: None,
            })
            .collect();
        changes.sender.send(("b".into(), None)).unwrap();
        changes
            .sender
            .send((
                "a".into(),
                Some(Arc::new(ChangedImages {
                    tags: HashSet::from([cache_key("docker.io/library/nginx")]),
                    ..Default::default()
                })),
            ))
            .unwrap();
        discard_changed("a", &mut rx, &mut results);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].image, "nginx:stable");
        changes.sender.send(("a".into(), None)).unwrap();
        discard_changed("a", &mut rx, &mut results);
        assert!(results.is_empty());
    }
}
