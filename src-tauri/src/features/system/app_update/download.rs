use super::{Offer, UpdateProgress, install_failed};
use crate::AppResult;
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
use tauri_plugin_updater::Update;
use tokio::sync::watch;

const WINDOW: Duration = Duration::from_secs(30);
const MIN_BYTES: u64 = 1024 * 1024;
const RETRY_MIN_BYTES: u64 = 128 * 1024;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

async fn attempt(update: &Update, floor: u64, progress: &watch::Sender<Option<UpdateProgress>>) -> AppResult<Vec<u8>> {
    let received = AtomicU64::new(0);
    let mut last = None;
    progress.send_replace(Some(UpdateProgress::Downloading { bytes: 0, total: None }));
    let download = update.download(
        |size, total| {
            let bytes = received.fetch_add(size as u64, Ordering::Relaxed) + size as u64;
            if total == Some(bytes) || last.is_none_or(|time: Instant| time.elapsed() >= Duration::from_millis(100)) {
                progress.send_replace(Some(UpdateProgress::Downloading { bytes, total }));
                last = Some(Instant::now());
            }
        },
        || {},
    );
    tokio::pin!(download);
    let mut previous = 0;
    loop {
        tokio::select! {
            biased;
            result = &mut download => return result.map_err(install_failed),
            _ = tokio::time::sleep(WINDOW) => {
                let now = received.load(Ordering::Relaxed);
                if now - previous < floor {
                    return Err(install_failed(format!("Received only {} bytes in 30s", now - previous)));
                }
                previous = now;
            }
        }
    }
}

async fn retry<T, F>(routes: usize, mut attempt: impl FnMut(usize, u64) -> F) -> AppResult<T>
where
    F: Future<Output = AppResult<T>> + Send,
{
    // Allow slower connections on the second pass, but still reject stalled transfers.
    let mut last_error = install_failed("No update download routes");
    for floor in [MIN_BYTES, RETRY_MIN_BYTES] {
        for index in 0..routes {
            match attempt(index, floor).await {
                Ok(value) => return Ok(value),
                Err(error) => {
                    log::debug!("update download route failed; route_index={index} code={}", error.code);
                    last_error = error;
                }
            }
        }
    }
    Err(last_error)
}

pub(super) async fn fetch(offer: &Offer, progress: &watch::Sender<Option<UpdateProgress>>) -> AppResult<Vec<u8>> {
    let download = retry(offer.packages.len(), |index, floor| async move {
        let mut update = offer.update.clone();
        update.download_url = offer.packages[index].clone();
        attempt(&update, floor, progress).await
    });
    tokio::time::timeout(DOWNLOAD_TIMEOUT, download)
        .await
        .map_err(|_| install_failed("Update download timed out after 30 minutes"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn tries_all_routes_before_accepting_a_slow_connection() {
        let mut attempts = vec![];
        let result = retry(2, |index, floor| {
            attempts.push(index);
            std::future::ready(if index == 1 && floor <= 256 * 1024 {
                Ok(42)
            } else {
                Err(install_failed("slow"))
            })
        })
        .await;
        assert_eq!(result.unwrap(), 42);
        assert_eq!(attempts, [0, 1, 0, 1]);
    }

    #[tokio::test]
    async fn stops_after_two_passes_and_returns_the_last_error() {
        let mut count = 0;
        let result = retry::<(), _>(2, |_, floor| {
            assert!(floor > 1024);
            count += 1;
            std::future::ready(Err(install_failed(count)))
        })
        .await;
        assert_eq!(result.unwrap_err().detail.as_deref(), Some("4"));
    }
}
