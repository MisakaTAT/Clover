use super::{catalog::AppstoreRepo, types::AppstoreSource};
use crate::{
    AppError, AppResult, AppState,
    events::{AppstoreSyncPhase as Phase, AppstoreSyncProgress as Progress},
    features::network_settings::{self, ProxyScope, SourceProxy},
};
use futures_util::{StreamExt, stream};
use git2::{AutotagOption, FetchOptions, ProxyOptions, Repository, ResetType};
use log::{info, warn};
use std::{fs, path::Path, time::Instant};
use tauri::ipc::Channel;

const SOURCE_SYNC_CONCURRENCY: usize = 2;

pub(super) async fn run(ctx: &AppState, output: &Channel<Progress>) -> AppResult<Vec<Progress>> {
    let _sync = ctx.runtime.appstore_sync.lock().await;
    let repo = AppstoreRepo::new(ctx);
    let sources = repo
        .load_settings()
        .await?
        .sources
        .into_iter()
        .filter(|s| s.enabled)
        .collect::<Vec<_>>();
    if sources.is_empty() {
        return Err(AppError::validation("appstore.no_enabled_source"));
    }
    let mut proxies = network_settings::git_proxy(ctx, ProxyScope::Appstore).await?;
    let mut jobs = Vec::with_capacity(sources.len());
    for source in sources {
        let proxy = proxies.for_source(&source.repo_url).await;
        let dir = repo.cache_dir_for_source(&source);
        jobs.push(async move {
            let mut status = Progress {
                source_id: source.id.clone(),
                source_name: source.name.clone(),
                phase: Phase::Checking,
                percent: None,
                error: None,
            };
            // Progress is best effort. A closed webview must not interrupt a cache update.
            let _ = output.send(status.clone());
            let job = ctx.clone();
            let snapshot = status.clone();
            let progress = output.clone();
            let result = tokio::task::spawn_blocking(move || {
                sync_source(&job, &source, &dir, proxy?.as_ref(), &snapshot, &progress)
            })
            .await
            .map_err(|e| AppError::internal("appstore.sync_join_failed").with_source(e))
            .and_then(|r| r);
            status.phase = match result {
                Ok(true) => Phase::Updated,
                Ok(false) => Phase::Unchanged,
                Err(error) => {
                    status.error = Some(error);
                    Phase::Failed
                }
            };
            let _ = output.send(status.clone());
            status
        });
    }
    let results = stream::iter(jobs)
        .buffer_unordered(SOURCE_SYNC_CONCURRENCY)
        .collect()
        .await;
    drop(proxies);
    Ok(results)
}

fn reusable(dir: &Path, url: &str) -> Option<Repository> {
    if !dir.join(".git").is_dir() {
        return None;
    }
    let repo = Repository::open(dir).ok()?;
    // remote.url() includes insteadOf rewrites. Only the stored URL identifies this cache.
    let config = repo.config().ok()?.open_level(git2::ConfigLevel::Local).ok()?;
    let stored = config.get_string(&format!("remote.{}.url", "origin")).ok()?;
    if stored.trim() != url.trim() || repo.head().and_then(|head| head.peel_to_commit()).is_err() {
        return None;
    }
    Some(repo)
}

fn sync_source(
    ctx: &AppState,
    source: &AppstoreSource,
    dir: &Path,
    route: Option<&SourceProxy>,
    status: &Progress,
    output: &Channel<Progress>,
) -> AppResult<bool> {
    let start = Instant::now();
    let proxy = route.map(|route| route.url.as_str());
    let err = |e| sync_error(e, proxy);
    let url = source.repo_url.trim();
    let mut staging = None;
    let repo = if let Some(existing) = reusable(dir, url) {
        existing
    } else {
        let parent = dir
            .parent()
            .ok_or_else(|| AppError::internal("appstore.cache_parent_missing"))?;
        fs::create_dir_all(parent)?;
        let tmp = tempfile::Builder::new().prefix(".sync-").tempdir_in(parent)?;
        let new = Repository::init(tmp.path()).map_err(err)?;
        new.remote_with_fetch("origin", url, "+HEAD:refs/remotes/origin/default")
            .map_err(err)?;
        staging = Some(tmp);
        new
    };
    let mut options = build_fetch_options(proxy, output, status)?;
    let mut remote = if let Some(endpoint) = route.and_then(|route| route.http_remote.as_deref()) {
        // Keep the loopback address out of origin and restrict proxy authentication to this bridge.
        options.follow_redirects(git2::RemoteRedirect::None);
        let remote = repo.remote_anonymous(endpoint).map_err(err)?;
        if remote.url().map_err(err)? != endpoint {
            return Err(AppError::validation("network_settings.git_proxy_unsupported"));
        }
        remote
    } else {
        repo.find_remote("origin").map_err(err)?
    };
    let local = remote
        .url()
        .is_ok_and(|url| url.starts_with("file://") || Path::new(url).is_absolute());
    if !local {
        options.depth(1);
    }
    remote.fetch(&["HEAD"], Some(&mut options), None).map_err(err)?;
    drop(remote);
    let target = repo
        .revparse_single("FETCH_HEAD")
        .map_err(err)?
        .peel_to_commit()
        .map_err(err)?;
    let fetch_ms = start.elapsed().as_millis();
    let old = repo.head().ok().and_then(|h| h.target());
    if old == Some(target.id()) && dir.join("apps").is_dir() {
        info!("templates source={} unchanged fetch_ms={}", source.id, fetch_ms);
        return Ok(false);
    }
    if !target
        .tree()
        .map_err(err)?
        .get_name("apps")
        .is_some_and(|entry| entry.kind() == Some(git2::ObjectType::Tree))
    {
        return Err(AppError::validation("appstore.apps_dir_read_failed"));
    }
    let _ = output.send(Progress {
        phase: Phase::Applying,
        ..status.clone()
    });
    let checkout = Instant::now();
    let guard = if staging.is_none() {
        Some(ctx.runtime.appstore_files.blocking_write())
    } else {
        None
    };
    if let Err(error) = repo.reset(target.as_object(), ResetType::Hard, None) {
        if let Some(previous) = old.and_then(|id| repo.find_commit(id).ok())
            && let Err(rollback) = repo.reset(previous.as_object(), ResetType::Hard, None)
        {
            warn!("template rollback failed: {}", rollback);
        }
        return Err(err(error));
    }
    drop(target);
    drop(repo);
    let _guard = guard.unwrap_or_else(|| ctx.runtime.appstore_files.blocking_write());
    if let Some(tmp) = staging {
        publish(tmp, dir)?;
    }
    ctx.runtime.invalidate_appstore_apps(Some(&source.id));
    info!(
        "templates source={} updated fetch_ms={} checkout_ms={}",
        source.id,
        fetch_ms,
        checkout.elapsed().as_millis()
    );
    Ok(true)
}

fn publish(tmp: tempfile::TempDir, dir: &Path) -> AppResult<()> {
    let backup = dir.with_file_name(format!(".old-{}", uuid::Uuid::new_v4()));
    let had_old = dir.try_exists()?;
    let rename_error = |e| AppError::internal("appstore.cache_recover_rename_failed").with_source(e);
    if had_old {
        fs::rename(dir, &backup).map_err(rename_error)?;
    }
    if let Err(error) = fs::rename(tmp.path(), dir) {
        if had_old {
            fs::rename(&backup, dir).map_err(rename_error)?;
        }
        return Err(rename_error(error));
    }
    if had_old {
        tokio::task::spawn_blocking(move || {
            if let Err(error) = fs::remove_dir_all(&backup) {
                warn!("template cache cleanup: {}", error);
            }
        });
    }
    Ok(())
}
fn sync_error(error: git2::Error, proxy: Option<&str>) -> AppError {
    let failure = AppError::unavailable("appstore.sync_failed");
    // libgit2 errors can include the proxy URL, including a loopback bridge token.
    if proxy.is_some_and(|url| url.contains('@')) {
        failure
    } else {
        failure.with_source(error)
    }
}

// libgit2 keeps reporting 100% received while it indexes the pack. Publish
// each transfer milestone only once so indexing cannot flood the webview.
#[derive(Default)]
struct TransferProgress {
    last_percent: usize,
}

impl TransferProgress {
    fn advance(&mut self, received: usize, total: usize) -> Option<usize> {
        let percent = received.saturating_mul(100).checked_div(total)?.min(100);
        if percent < (self.last_percent + 5).min(100) || self.last_percent == 100 {
            return None;
        }
        self.last_percent = percent;
        Some(percent)
    }
}

fn build_fetch_options<'a>(
    proxy: Option<&str>,
    output: &'a Channel<Progress>,
    status: &'a Progress,
) -> AppResult<FetchOptions<'a>> {
    let mut fetch_options = FetchOptions::new();
    let mut callbacks = git2::RemoteCallbacks::new();
    let mut progress = TransferProgress::default();
    callbacks.transfer_progress(move |stats| {
        if let Some(percent) = progress.advance(stats.received_objects(), stats.total_objects()) {
            let _ = output.send(Progress {
                phase: Phase::Downloading,
                percent: Some(percent as u32),
                ..status.clone()
            });
        }
        true
    });
    fetch_options.remote_callbacks(callbacks);
    if let Some(url) = proxy {
        let mut proxy_options = ProxyOptions::new();
        proxy_options.url(url).map_err(|e| sync_error(e, proxy))?;
        fetch_options.proxy_options(proxy_options);
    }
    fetch_options.download_tags(AutotagOption::None);

    Ok(fetch_options)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn git_fetch_authenticates_to_the_bridge_and_redacts_proxy_errors() -> AppResult<()> {
        use crate::features::network_settings::{NetworkSettings, ProxyMode, save};
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };
        let temp = tempfile::tempdir()?;
        let ctx = AppState::for_test(temp.path(), [7; 32]).await?;
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let settings = NetworkSettings {
            mode: ProxyMode::Manual,
            url: format!("socks5h://{}", listener.local_addr()?),
            ..Default::default()
        };
        save(&ctx, settings, Default::default()).await?;
        let repo = AppstoreRepo::new(&ctx);
        let mut sources = repo.load_settings().await?;
        sources.sources.truncate(2);
        for (source, scheme) in sources.sources.iter_mut().zip(["http", "https"]) {
            source.enabled = true;
            source.repo_url = format!("{scheme}://store.invalid/repo.git");
        }
        repo.save_settings(sources).await?;
        let output = Channel::new(|_| Ok(()));
        let upstream = async {
            let mut ports = Vec::new();
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().await?;
                let mut greeting = [0; 3];
                socket.read_exact(&mut greeting).await?;
                assert_eq!(greeting, [5, 1, 0]);
                socket.write_all(&[5, 0]).await?;
                let mut connect = [0; 18];
                socket.read_exact(&mut connect).await?;
                assert_eq!(&connect, b"\x05\x01\x00\x03\x0dstore.invalid");
                ports.push(socket.read_u16().await?);
                socket.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
            }
            ports.sort_unstable();
            assert_eq!(ports, [80, 443]);
            Ok::<_, AppError>(())
        };
        let (statuses, ()) = tokio::time::timeout(std::time::Duration::from_secs(6), async {
            tokio::try_join!(run(&ctx, &output), upstream)
        })
        .await
        .expect("both Git fetches reached the SOCKS proxy")?;
        assert_eq!(statuses.len(), 2);
        for status in statuses {
            let error = status.error.expect("upstream rejected CONNECT");
            assert_eq!(error.code, "appstore.sync_failed");
            assert!(error.detail.is_none());
        }
        Ok(())
    }

    #[test]
    fn indexing_does_not_repeat_transfer_completion() {
        let mut progress = TransferProgress::default();
        assert_eq!(progress.advance(0, 0), None);
        assert_eq!(progress.advance(98, 100), Some(98));
        assert_eq!(progress.advance(99, 100), None);
        assert_eq!(progress.advance(100, 100), Some(100));
        assert!((0..10_000).all(|_| progress.advance(100, 100).is_none()));
    }

    fn commit(repo: &Repository, value: &str) {
        let path = repo.workdir().unwrap().join("apps");
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("test"), value).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("apps/test")).unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let parent = repo.head().ok().map(|h| h.peel_to_commit().unwrap());
        let sig = git2::Signature::now("test", "test@example.org").unwrap();
        repo.commit(
            Some("HEAD"),
            &sig,
            &sig,
            value,
            &tree,
            &parent.iter().collect::<Vec<_>>(),
        )
        .unwrap();
    }
    #[tokio::test]
    async fn incremental_sync_preserves_cache_and_isolates_failures() -> AppResult<()> {
        let temp = tempfile::tempdir()?;
        let ctx = AppState::for_test(temp.path(), [7; 32]).await?;
        let origin = Repository::init(temp.path().join("origin")).unwrap();
        commit(&origin, "v1");
        let mut settings = AppstoreRepo::new(&ctx).load_settings().await?;
        let url = origin.workdir().unwrap().to_str().unwrap().to_string();
        settings.sources[0].repo_url = url.clone();
        settings.sources[1].repo_url = temp.path().join("missing").display().to_string();
        AppstoreRepo::new(&ctx).save_settings(settings.clone()).await?;
        let (tx, rx) = std::sync::mpsc::channel();
        let output = Channel::new(move |message| {
            tx.send(message.deserialize::<Progress>().unwrap()).unwrap();
            Ok(())
        });
        let results = run(&ctx, &output).await?;
        assert!(results.iter().any(|r| matches!(r.phase, Phase::Updated)), "{results:?}");
        assert!(results.iter().any(|r| matches!(r.phase, Phase::Failed)));
        let frames: Vec<_> = rx.try_iter().collect();
        for result in &results {
            let mut source = frames.iter().filter(|frame| frame.source_id == result.source_id);
            assert_eq!(source.next().unwrap().phase, Phase::Checking);
            assert_eq!(source.next_back().unwrap().phase, result.phase);
        }
        assert!(frames.iter().any(|frame| matches!(frame.phase, Phase::Applying)));
        let cache = AppstoreRepo::new(&ctx).cache_dir_for_source(&settings.sources[0]);
        let disconnected = Channel::new(|_| Err(tauri::Error::FailedToReceiveMessage));
        let cached = run(&ctx, &disconnected).await?;
        assert!(cached.iter().any(|r| r.phase == Phase::Unchanged));
        commit(&origin, "v2");
        let updated = run(&ctx, &disconnected).await?;
        assert!(updated.iter().any(|r| r.phase == Phase::Updated));
        assert!(rx.try_recv().is_err());
        assert_eq!(fs::read_to_string(cache.join("apps/test"))?, "v2");
        let repo = Repository::open(&cache).unwrap();
        let mut cfg = repo.config().unwrap();
        cfg.set_str("url.https://mirror.invalid/.insteadOf", &url).unwrap();
        assert_ne!(repo.find_remote("origin").unwrap().url().unwrap(), url.as_str());
        assert!(reusable(&cache, &url).is_some());
        let version = cache.join("apps/demo/1");
        fs::create_dir_all(&version)?;
        let repo = AppstoreRepo::new(&ctx);
        assert_eq!(repo.resolve_version_dir("1panel", "demo", "1").await?.1, version);
        settings.sources[0].repo_url = settings.sources[1].repo_url.clone();
        AppstoreRepo::new(&ctx).save_settings(settings).await?;
        assert!(repo.resolve_version_dir("1panel", "demo", "1").await.is_err());
        let failed = run(&ctx, &output).await?;
        assert!(repo.resolve_version_dir("1panel", "demo", "1").await.is_err());
        assert!(repo.get_app_icon("1panel", "demo").await.is_err());
        assert!(failed.iter().all(|r| r.phase == Phase::Failed));
        assert_eq!(fs::read_to_string(cache.join("apps/test"))?, "v2");
        Ok(())
    }
}
