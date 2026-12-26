mod cache;
mod download;

use crate::{
    AppError, AppResult, AppState,
    features::network_settings::{self, ProxyScope},
};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Url};
use tauri_plugin_updater::{Config, Error, Update, UpdaterExt};
use tokio::sync::{Mutex as AsyncMutex, watch};
use tokio_util::sync::CancellationToken;

const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    Stable,
    Preview,
}

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdate {
    version: String,
    date: Option<String>,
    body: Option<String>,
}

fn failed(error: impl std::fmt::Display) -> AppError {
    AppError::unavailable("app.update_check_failed").with_source(error)
}

fn channel_feeds(mut endpoints: Vec<Url>, channel: UpdateChannel) -> AppResult<Vec<Url>> {
    if endpoints.is_empty() {
        return Err(failed(Error::EmptyEndpoints));
    }
    if matches!(channel, UpdateChannel::Preview) {
        for endpoint in &mut endpoints {
            *endpoint = endpoint.join("preview.json").map_err(failed)?;
        }
    }
    Ok(endpoints)
}

// The first endpoint is the canonical GitHub feed used by the release workflow.
fn package_urls(feeds: &[Url], preferred: usize, asset: &Url) -> AppResult<Vec<Url>> {
    let releases = feeds[0].join("../").map_err(failed)?;
    let path = asset
        .as_str()
        .strip_prefix(releases.as_str())
        .ok_or_else(|| failed("Unexpected update package URL"))?;
    let mut packages = feeds
        .iter()
        .map(|feed| feed.join(&format!("../{path}")).map_err(failed))
        .collect::<AppResult<Vec<_>>>()?;
    packages[..=preferred].rotate_right(1);
    Ok(packages)
}

struct Offer {
    update: Update,
    packages: Vec<Url>,
}

impl Offer {
    fn metadata(&self) -> AppUpdate {
        AppUpdate {
            version: self.update.version.clone(),
            body: self.update.body.clone(),
            date: self.update.raw_json["pub_date"].as_str().map(str::to_owned),
        }
    }
}

async fn lookup(app: &AppHandle, ctx: &AppState, channel: UpdateChannel) -> AppResult<Option<Offer>> {
    let config = app
        .config()
        .plugins
        .0
        .get("updater")
        .ok_or_else(|| failed(Error::EmptyEndpoints))?;
    let feeds = channel_feeds(Config::deserialize(config).map_err(failed)?.endpoints, channel)?;
    let mut last_error = failed(Error::ReleaseNotFound);
    // Check separately so malformed responses from one endpoint cannot block fallback.
    for (index, _) in feeds.iter().enumerate() {
        match check_feed(app, ctx, &feeds, index).await {
            Ok(offer) => return Ok(offer),
            Err(error) => {
                log::debug!("update feed check failed; feed_index={index} code={}", error.code);
                last_error = error;
            }
        }
    }
    Err(last_error)
}

async fn check_feed(app: &AppHandle, ctx: &AppState, feeds: &[Url], index: usize) -> AppResult<Option<Offer>> {
    let configure = network_settings::http_config(ctx, ProxyScope::AppUpdate).await?;
    let updater = app
        .updater_builder()
        .endpoints(vec![feeds[index].clone()])
        .map_err(failed)?
        .timeout(TIMEOUT)
        .configure_client(move |client| configure(client.connect_timeout(TIMEOUT)))
        .build()
        .map_err(failed)?;
    let Some(update) = updater.check().await.map_err(failed)? else {
        return Ok(None);
    };
    let packages = package_urls(feeds, index, &update.download_url)?;
    Ok(Some(Offer { update, packages }))
}

#[derive(Serialize, Type, Clone)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateProgress {
    Downloading {
        #[specta(type = specta_typescript::Number)]
        bytes: u64,
        #[specta(type = Option<specta_typescript::Number>)]
        total: Option<u64>,
    },
    Installing,
}

#[derive(Serialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum InstallOutcome {
    Installed,
    Cancelled,
    Changed { release: Option<AppUpdate> },
}

fn install_failed(error: impl std::fmt::Display) -> AppError {
    AppError::unavailable("app.update_install_failed").with_source(error)
}

pub(crate) struct Updates {
    install_lock: Arc<AsyncMutex<()>>,
    transfer: AsyncMutex<()>,
    progress: watch::Sender<Option<UpdateProgress>>,
    manual: Mutex<Option<CancellationToken>>,
    background: Mutex<CancellationToken>,
}

impl Default for Updates {
    fn default() -> Self {
        Self {
            install_lock: Arc::new(AsyncMutex::new(())),
            transfer: AsyncMutex::new(()),
            progress: watch::channel(None).0,
            manual: Mutex::new(None),
            background: Mutex::new(CancellationToken::new()),
        }
    }
}

pub async fn check(
    app: &AppHandle,
    ctx: &AppState,
    channel: UpdateChannel,
    auto_download: bool,
) -> AppResult<Option<AppUpdate>> {
    let runtime = ctx.runtime.clone();
    let token = runtime
        .updates
        .background
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .child_token();
    let offer = lookup(app, ctx, channel).await?;
    let release = offer.as_ref().map(Offer::metadata);
    if auto_download && let Ok(path) = cache::path(app) {
        tokio::spawn(async move {
            let updates = &runtime.updates;
            let _guard = updates.transfer.lock().await;
            if token.is_cancelled() || updates.install_lock.try_lock().is_err() {
                return;
            }
            let Some(offer) = offer else {
                cache::clear(&path).await;
                return;
            };
            match cache::read(&path, &offer.update).await {
                Ok(Some(_)) => return,
                Ok(None) => (),
                Err(error) => {
                    log::warn!("unable to read cached update package; error_kind={}", error.kind());
                    return;
                }
            }
            let result = tokio::select! {
                biased;
                _ = token.cancelled() => { updates.progress.send_replace(None); return; },
                result = download::fetch(&offer, &updates.progress) => result,
            };
            updates.progress.send_replace(None);
            match result {
                Ok(bytes) => {
                    if let Err(error) = cache::write(path, bytes).await {
                        log::warn!("unable to cache downloaded update package; error_kind={}", error.kind());
                    }
                }
                Err(error) => {
                    log::debug!("background update prefetch failed; code={}", error.code)
                }
            }
        });
    }
    Ok(release)
}

impl Updates {
    fn stop_background(&self) {
        let mut token = self.background.lock().unwrap_or_else(|e| e.into_inner());
        token.cancel();
        *token = CancellationToken::new();
    }

    pub async fn cancel(&self, app: &AppHandle, background: bool) -> AppResult<()> {
        if background {
            self.stop_background();
            let _guard = self.transfer.lock().await;
            if let Ok(path) = cache::path(app) {
                cache::clear(&path).await;
            }
        } else if let Some(token) = self.manual.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            token.cancel();
            self.stop_background();
        }
        Ok(())
    }

    pub async fn install(
        &self,
        app: &AppHandle,
        ctx: &AppState,
        channel: UpdateChannel,
        version: &str,
        progress: Channel<UpdateProgress>,
    ) -> AppResult<InstallOutcome> {
        let guard = self
            .install_lock
            .clone()
            .try_lock_owned()
            .map_err(|_| AppError::conflict("app.update_busy"))?;
        let path = match cache::path(app) {
            Ok(path) => Some(path),
            Err(error) => {
                log::warn!("unable to resolve update cache path: {error}");
                None
            }
        };
        let token = CancellationToken::new();
        *self.manual.lock().unwrap_or_else(|e| e.into_inner()) = Some(token.clone());
        let prepare = async {
            let Some(offer) = lookup(app, ctx, channel).await? else {
                return Ok(Err(None));
            };
            if offer.update.version != version {
                return Ok(Err(Some(offer.metadata())));
            }
            let _guard = self.transfer.lock().await;
            self.progress.send_replace(None);
            let cached = match &path {
                Some(path) => cache::read(path, &offer.update).await.unwrap_or_else(|error| {
                    log::warn!("unable to read cached update package; error_kind={}", error.kind());
                    None
                }),
                None => None,
            };
            let bytes = match cached {
                Some(bytes) => bytes,
                None => download::fetch(&offer, &self.progress).await?,
            };
            Ok::<_, AppError>(Ok((offer.update, bytes)))
        };
        // A manual installation can join a prefetch already in progress.
        let mut events = self.progress.subscribe();
        events.mark_changed();
        tokio::pin!(prepare);
        let result = loop {
            tokio::select! {
                biased;
                _ = token.cancelled() => break None,
                prepared = &mut prepare => break Some(prepared),
                Ok(()) = events.changed() => {
                    if let Some(event) = events.borrow_and_update().clone() {
                        let _ = progress.send(event);
                    }
                }
            }
        };
        self.progress.send_replace(None);
        self.manual.lock().unwrap_or_else(|e| e.into_inner()).take();
        let Some(prepared) = result.filter(|_| !token.is_cancelled()) else {
            return Ok(InstallOutcome::Cancelled);
        };
        let (update, bytes) = match prepared? {
            Ok(data) => data,
            Err(release) => return Ok(InstallOutcome::Changed { release }),
        };
        let _ = progress.send(UpdateProgress::Installing);
        if let Some(path) = &path {
            cache::clear(path).await;
        }
        tokio::task::spawn_blocking(move || {
            let _guard = guard;
            update.install(bytes)
        })
        .await
        .map_err(install_failed)?
        .map_err(install_failed)?;
        Ok(InstallOutcome::Installed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn configured_endpoints() -> Vec<Url> {
        let config: serde_json::Value = serde_json::from_str(include_str!("../../../../tauri.conf.json")).unwrap();
        Config::deserialize(&config["plugins"]["updater"]).unwrap().endpoints
    }

    #[test]
    fn both_channels_keep_signed_package_paths_on_all_routes() {
        for (channel, file) in [
            (UpdateChannel::Stable, "stable.json"),
            (UpdateChannel::Preview, "preview.json"),
        ] {
            let feeds = channel_feeds(configured_endpoints(), channel).unwrap();
            let base = "https://github.com/MisakaTAT/Clover/releases/download/";
            let asset = Url::parse(&format!("{base}v1.0.0-rc.2/Clover%20aarch64.app.tar.gz")).unwrap();
            let packages = package_urls(&feeds, 0, &asset).unwrap();
            let fallback = package_urls(&feeds, 1, &asset).unwrap();
            assert_eq!(fallback, [packages[1].clone(), asset.clone()]);
            let prefixes = ["", "https://ghproxy.mikuac.com/"];
            assert_eq!(packages.len(), prefixes.len());
            for ((feed, package), prefix) in feeds.iter().zip(packages).zip(prefixes) {
                assert_eq!(feed.as_str(), format!("{prefix}{base}updater/{file}"));
                assert_eq!(package.as_str(), format!("{prefix}{asset}"));
            }
        }
    }

    #[test]
    fn rejects_packages_outside_the_canonical_release_directory() {
        let feeds = configured_endpoints();
        let other = Url::parse("https://github.com/MisakaTAT/Other/releases/download/v1/app.exe").unwrap();
        assert!(package_urls(&feeds, 0, &other).is_err());
        assert!(package_urls(&feeds, 0, &feeds[1]).is_err());
    }
}
