use crate::{AppError, AppResult};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock, atomic::AtomicU64};
use std::sync::{MutexGuard, RwLockReadGuard, RwLockWriteGuard};
use std::time::Duration;
use std::time::Instant;

use crate::events::EventStreamStatus;
use crate::features::appstore::types::AppListItem;
use crate::features::port_forward::types::PortForwardError;

use tokio::sync::{mpsc as tokio_mpsc, watch};

mod metrics;

pub(crate) enum TerminalMsg {
    Data(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

struct TerminalHandle {
    pub(crate) env_id: String,
    pub(crate) tx: tokio_mpsc::Sender<TerminalMsg>,
}

struct StreamHandle {
    pub(crate) env_id: String,
    pub(crate) stop_tx: watch::Sender<bool>,
}

pub(crate) struct EventStreamHandle {
    pub(crate) watcher: bool,
    pub(crate) subscribers: std::collections::HashSet<String>,
    pub(crate) stream_id: String,
    pub(crate) stop_tx: watch::Sender<bool>,
    pub(crate) status: Arc<RwLock<EventStreamStatus>>,
}

pub(crate) type ContainerSnapshot = Arc<Vec<bollard::models::ContainerSummary>>;
type ContainerSlot = tokio::sync::OnceCell<(Instant, AppResult<ContainerSnapshot>)>;

#[derive(Default)]
pub struct RuntimeRegistry {
    revisions: Mutex<HashMap<String, u32>>,
    pub(crate) updates: crate::features::system::app_update::Updates,
    pub(crate) image_changes: crate::features::images::ImageChanges,
    pub(crate) active_jobs: ActiveOperations<String>,
    pub(crate) scheduler_environments: KeyedLocks,
    pub(crate) git_caches: KeyedLocks,
    pub(crate) deployments: KeyedLocks,
    pub(crate) sessions: KeyedLocks,
    pub(crate) container_pruning: KeyedLocks<tokio::sync::RwLock<()>>,
    pub(crate) recreating: ActiveOperations<(String, String)>,
    terminals: RwLock<HashMap<String, TerminalHandle>>,
    streams: Mutex<HashMap<String, StreamHandle>>,
    pub(crate) event_streams: RwLock<HashMap<String, EventStreamHandle>>,
    container_summaries: Mutex<HashMap<String, Arc<ContainerSlot>>>,
    pub(crate) appstore_sync: tokio::sync::Mutex<()>,
    pub(crate) appstore_files: tokio::sync::RwLock<()>,
    appstore_apps: Mutex<HashMap<String, Arc<Vec<AppListItem>>>>,
    notification_dedupe: Mutex<HashMap<String, Instant>>,
    metrics: Mutex<Option<(String, Arc<metrics::MetricHistory>)>>,
    pub(crate) port_forwards: RwLock<HashMap<String, PortForwardRuntimeState>>,
    pub(crate) forward_changes: tokio::sync::Mutex<()>,
}

impl RuntimeRegistry {
    pub(crate) async fn container_snapshot(
        &self,
        env_id: &str,
        load: impl Future<Output = AppResult<Vec<bollard::models::ContainerSummary>>>,
    ) -> AppResult<ContainerSnapshot> {
        let slot = {
            let mut cache = self.container_summaries.lock().unwrap_or_else(|e| e.into_inner());
            let slot = cache.entry(env_id.to_owned()).or_default();
            if slot
                .get()
                .is_some_and(|(at, rows)| rows.is_err() || at.elapsed() >= Duration::from_secs(2))
            {
                *slot = Arc::default();
            }
            slot.clone()
        };
        // Invalidating removes the entire slot. A late response can only fill its own detached slot.
        let (_, rows) = slot
            .get_or_init(|| async {
                let result = load.await.map(Arc::new);
                (Instant::now(), result)
            })
            .await;
        rows.clone()
    }

    pub(crate) fn invalidate_container_summaries(&self, env_id: &str) {
        self.container_summaries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(env_id);
    }

    pub(crate) fn cached_appstore_apps(&self, source_id: &str) -> Option<Vec<AppListItem>> {
        let cache = self.appstore_apps.lock().unwrap_or_else(|e| e.into_inner());
        cache.get(source_id).map(|apps| apps.as_ref().clone())
    }
    pub(crate) fn cache_appstore_apps(&self, source_id: &str, apps: Vec<AppListItem>) {
        self.appstore_apps
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(source_id.to_owned(), Arc::new(apps));
    }
    pub(crate) fn invalidate_appstore_apps(&self, source: Option<&str>) {
        let mut cache = self.appstore_apps.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(id) = source {
            cache.remove(id);
            cache.remove("*");
        } else {
            cache.clear();
        }
    }

    pub(crate) fn claim_notification(&self, key: &str) -> bool {
        let mut seen = self.notification_dedupe.lock().unwrap_or_else(|e| e.into_inner());
        seen.retain(|_, at| at.elapsed() < Duration::from_secs(2));
        if seen.contains_key(key) {
            return false;
        }
        seen.insert(key.to_owned(), Instant::now());
        true
    }
}

pub(crate) struct PortForwardRuntimeHandle {
    pub(crate) stop_tx: watch::Sender<bool>,
    pub(crate) join: Option<tokio::task::JoinHandle<()>>,
    pub(crate) listener: Arc<tokio::net::TcpListener>,
    pub(crate) local_port: u16,
    pub(crate) target: crate::features::port_forward::types::ForwardTarget,
    pub(crate) tx_bytes: Arc<AtomicU64>,
    pub(crate) rx_bytes: Arc<AtomicU64>,
    pub(crate) last_error: Arc<Mutex<Option<PortForwardError>>>,
}

#[derive(Default)]
pub(crate) struct PortForwardRuntimeState {
    pub(crate) pending: Option<Arc<()>>,
    pub(crate) handle: Option<PortForwardRuntimeHandle>,
    pub(crate) last_error: Option<PortForwardError>,
    pub(crate) last_sample_at: Option<Instant>,
    pub(crate) last_tx_bytes: u64,
    pub(crate) last_rx_bytes: u64,
    pub(crate) tx_speed_bps: f64,
    pub(crate) rx_speed_bps: f64,
    pub(crate) warmup_retrying: bool,
}

pub(crate) fn lock_mutex<'a, T>(mutex: &'a Mutex<T>, code: &'static str) -> AppResult<MutexGuard<'a, T>> {
    mutex
        .lock()
        .map_err(|e| AppError::internal(code).with_detail(e.to_string()))
}

pub(crate) fn lock_read<'a, T>(lock: &'a RwLock<T>, code: &'static str) -> AppResult<RwLockReadGuard<'a, T>> {
    lock.read()
        .map_err(|e| AppError::internal(code).with_detail(e.to_string()))
}

pub(crate) fn lock_write<'a, T>(lock: &'a RwLock<T>, code: &'static str) -> AppResult<RwLockWriteGuard<'a, T>> {
    lock.write()
        .map_err(|e| AppError::internal(code).with_detail(e.to_string()))
}

/// Waiters and owners keep the same lock alive even when the transport is replaced.
#[derive(Default)]
pub(crate) struct KeyedLocks<T = tokio::sync::Mutex<()>>(Mutex<HashMap<String, std::sync::Weak<T>>>);

impl<T: Default> KeyedLocks<T> {
    pub(crate) fn get(&self, id: &str) -> Arc<T> {
        let mut locks = self.0.lock().unwrap_or_else(|e| e.into_inner());
        locks.retain(|_, lock| lock.strong_count() > 0);
        let entry = locks.entry(id.to_owned()).or_default();
        entry.upgrade().unwrap_or_else(|| {
            let lock = Arc::default();
            *entry = Arc::downgrade(&lock);
            lock
        })
    }
}

impl KeyedLocks {
    pub(crate) async fn acquire(&self, id: &str) -> tokio::sync::OwnedMutexGuard<()> {
        self.get(id).lock_owned().await
    }
}

impl RuntimeRegistry {
    pub(crate) fn register_terminal(&self, id: String, env_id: String) -> AppResult<tokio_mpsc::Receiver<TerminalMsg>> {
        let (tx, rx) = tokio_mpsc::channel(128);
        lock_write(&self.terminals, "terminal.sessions_lock_failed")?.insert(id, TerminalHandle { env_id, tx });
        Ok(rx)
    }

    pub(crate) async fn dispatch_terminal(&self, id: &str, msg: TerminalMsg) -> AppResult<()> {
        let missing = || AppError::not_found("terminal.session_missing");
        let tx = lock_read(&self.terminals, "terminal.sessions_lock_failed")?
            .get(id)
            .ok_or_else(missing)?
            .tx
            .clone();
        tx.send(msg).await.map_err(|_| missing())
    }

    pub(crate) fn close_terminal(&self, id: &str) -> AppResult<()> {
        if let Some(h) = lock_write(&self.terminals, "terminal.sessions_lock_failed")?.remove(id) {
            let _ = h.tx.try_send(TerminalMsg::Close);
        }
        Ok(())
    }

    pub(crate) fn register_stream(
        &self,
        id: String,
        env_id: String,
        stop_tx: watch::Sender<bool>,
        code: &'static str,
    ) -> AppResult<()> {
        lock_mutex(&self.streams, code)?.insert(id, StreamHandle { env_id, stop_tx });
        Ok(())
    }

    pub(crate) fn stop_stream(&self, id: &str, code: &'static str) -> AppResult<bool> {
        let handle = lock_mutex(&self.streams, code)?.remove(id);
        if let Some(h) = handle {
            let _ = h.stop_tx.send(true);
            return Ok(true);
        }
        Ok(false)
    }

    pub(crate) fn connection_revision(&self, id: &str) -> u32 {
        self.revisions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .copied()
            .unwrap_or_default()
    }

    pub(crate) fn connection_changed(&self, id: &str) {
        *self
            .revisions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(id.to_owned())
            .or_default() += 1;
        self.close_sessions(id);
    }

    pub(crate) fn environment_deleted(&self, id: &str) {
        self.revisions.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.close_sessions(id);
    }

    fn close_sessions(&self, env_id: &str) {
        self.invalidate_container_summaries(env_id);
        self.clear_metric_history(env_id);
        self.terminals
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|_, h| {
                if h.env_id != env_id {
                    return true;
                }
                let _ = h.tx.try_send(TerminalMsg::Close);
                false
            });
        self.streams.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, h| {
            if h.env_id != env_id {
                return true;
            }
            let _ = h.stop_tx.send(true);
            false
        });
    }
}

#[derive(Default)]
pub(crate) struct ActiveOperations<K>(Mutex<std::collections::HashSet<K>>);

pub(crate) struct OperationGuard<'a, K: Eq + std::hash::Hash> {
    active: &'a ActiveOperations<K>,
    key: K,
}

impl<K: Eq + std::hash::Hash + Clone> ActiveOperations<K> {
    pub(crate) fn begin(&self, key: K) -> Option<OperationGuard<'_, K>> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key.clone())
            .then(|| OperationGuard { active: self, key })
    }
}

impl<K: Eq + std::hash::Hash> Drop for OperationGuard<'_, K> {
    fn drop(&mut self) {
        self.active
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn snapshots_share_inflight_work_and_do_not_repopulate_after_invalidation() -> AppResult<()> {
        let runtime = RuntimeRegistry::default();
        let release = tokio::sync::Notify::new();
        let first = runtime.container_snapshot("a", async {
            release.notified().await;
            Ok(vec![Default::default()])
        });
        let second = runtime.container_snapshot("a", async { panic!("duplicate Docker query") });
        tokio::pin!(first, second);
        assert!(futures_util::poll!(&mut first).is_pending());
        assert!(futures_util::poll!(&mut second).is_pending());
        runtime.invalidate_container_summaries("a");
        let current = runtime.container_snapshot("a", async { Ok(vec![]) }).await?;
        release.notify_one();
        let old = first.await?;
        assert!(Arc::ptr_eq(&old, &second.await?));
        let cached = runtime.container_snapshot("a", async { panic!("cache miss") }).await?;
        assert!(Arc::ptr_eq(&current, &cached));
        runtime.environment_deleted("a");
        let error = runtime
            .container_snapshot("a", async { Err(AppError::internal("test")) })
            .await;
        assert!(error.is_err());
        let retry = runtime.container_snapshot("a", async { Ok(vec![]) }).await?;
        assert!(!Arc::ptr_eq(&current, &retry));
        Ok(())
    }

    #[tokio::test]
    async fn changing_one_environment_only_closes_its_sessions() -> AppResult<()> {
        let runtime = RuntimeRegistry::default();
        let mut first = runtime.register_terminal("1".into(), "a".into())?;
        let mut second = runtime.register_terminal("2".into(), "b".into())?;
        let (tx, stop) = watch::channel(false);
        runtime.register_stream("3".into(), "a".into(), tx, "log_stream.start_lock_failed")?;
        runtime.connection_changed("a");
        assert!(matches!(first.try_recv(), Ok(TerminalMsg::Close)));
        assert!(*stop.borrow());
        runtime.dispatch_terminal("2", TerminalMsg::Data(vec![42])).await?;
        assert!(matches!(second.try_recv(), Ok(TerminalMsg::Data(_))));
        assert_eq!(runtime.connection_revision("b"), 0);
        Ok(())
    }

    #[tokio::test]
    async fn locks_are_independent_and_guards_release_on_drop() {
        let runtime = RuntimeRegistry::default();
        let guard = runtime.deployments.acquire("a").await;
        let other = runtime.deployments.acquire("b").await;
        runtime.connection_changed("a");
        let waiting = runtime.deployments.acquire("a");
        tokio::pin!(waiting);
        assert!(futures_util::poll!(&mut waiting).is_pending());
        drop(guard);
        let _next = waiting.await;
        drop(other);
        let job = runtime.active_jobs.begin("job".into()).unwrap();
        assert!(runtime.active_jobs.begin("job".into()).is_none());
        drop(job);
        assert!(runtime.active_jobs.begin("job".into()).is_some());
    }
}
