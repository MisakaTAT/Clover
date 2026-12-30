use crate::{AppError, AppResult};
use std::collections::HashMap;
use std::sync::{
    Arc, Mutex, RwLock,
    atomic::{AtomicU64, Ordering},
};
use std::time::Duration;
use std::time::Instant;
use tokio_util::sync::CancellationToken;

use crate::events::EventStreamStatus;
use crate::features::appstore::types::AppListItem;
use crate::features::environments::types::HostOsInfo;
use crate::features::port_forward::types::PortForwardError;

use tokio::sync::{mpsc as tokio_mpsc, watch};

mod metrics;

const CONTAINER_SNAPSHOT_TTL: Duration = Duration::from_secs(2);
const RESTART_COUNT_TTL: Duration = Duration::from_secs(10);
const NOTIFICATION_DEDUP_WINDOW: Duration = Duration::from_secs(2);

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
    pub(crate) status: watch::Sender<EventStreamStatus>,
}

pub(crate) type ContainerSnapshot = Arc<Vec<bollard::models::ContainerSummary>>;
type ContainerSlot = tokio::sync::OnceCell<(Instant, AppResult<ContainerSnapshot>)>;
#[derive(Default)]
pub(crate) struct RestartCountCache(Mutex<HashMap<String, (Instant, u32)>>);

impl RestartCountCache {
    pub(crate) fn get(&self, id: &str) -> Option<u32> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .filter(|(at, _)| at.elapsed() < RESTART_COUNT_TTL)
            .map(|(_, count)| *count)
    }

    pub(crate) fn insert(&self, id: String, count: u32) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, (Instant::now(), count));
    }
}

#[derive(Default)]
pub(crate) struct HostOsCache {
    pub(crate) probed: bool,
    pub(crate) detected: Option<HostOsInfo>,
    pub(crate) persisted: Option<HostOsInfo>,
}

#[derive(Default)]
struct ConnectionState {
    revision: u32,
    host_os: Arc<tokio::sync::Mutex<HostOsCache>>,
}

#[derive(Default)]
pub struct RuntimeRegistry {
    connections: Mutex<HashMap<String, ConnectionState>>,
    access_checks: Mutex<HashMap<String, (u64, CancellationToken)>>,
    next_access_check_id: AtomicU64,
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
    container_restart_counts: Mutex<HashMap<String, Arc<RestartCountCache>>>,
    pub(crate) appstore_sync: tokio::sync::Mutex<()>,
    pub(crate) appstore_files: tokio::sync::RwLock<()>,
    appstore_apps: Mutex<HashMap<String, Arc<Vec<AppListItem>>>>,
    notification_client: tokio::sync::Mutex<Option<reqwest::Client>>,
    registry_client: tokio::sync::Mutex<Option<reqwest::Client>>,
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
                .is_some_and(|(at, rows)| rows.is_err() || at.elapsed() >= CONTAINER_SNAPSHOT_TTL)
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
        self.container_restart_counts
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(env_id);
    }

    // An inspect in flight can only populate its original cache after invalidation.
    pub(crate) fn restart_counts(&self, env_id: &str) -> Arc<RestartCountCache> {
        self.container_restart_counts
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(env_id.to_owned())
            .or_default()
            .clone()
    }

    pub(crate) fn cached_appstore_apps(&self, source_id: &str) -> Option<Arc<Vec<AppListItem>>> {
        let cache = self.appstore_apps.lock().unwrap_or_else(|e| e.into_inner());
        cache.get(source_id).cloned()
    }
    pub(crate) fn cache_appstore_apps(&self, source_id: &str, apps: Arc<Vec<AppListItem>>) {
        self.appstore_apps
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(source_id.to_owned(), apps);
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

    pub(crate) async fn notification_http_client(
        &self,
        build: impl Future<Output = AppResult<reqwest::Client>>,
    ) -> AppResult<reqwest::Client> {
        Self::http_client(&self.notification_client, build).await
    }

    pub(crate) async fn registry_http_client(
        &self,
        build: impl Future<Output = AppResult<reqwest::Client>>,
    ) -> AppResult<reqwest::Client> {
        Self::http_client(&self.registry_client, build).await
    }

    async fn http_client(
        cache: &tokio::sync::Mutex<Option<reqwest::Client>>,
        build: impl Future<Output = AppResult<reqwest::Client>>,
    ) -> AppResult<reqwest::Client> {
        let mut slot = cache.lock().await;
        if let Some(client) = slot.as_ref() {
            return Ok(client.clone());
        }
        let client = build.await?;
        *slot = Some(client.clone());
        Ok(client)
    }

    pub(crate) async fn invalidate_http_clients(&self) {
        *self.registry_client.lock().await = None;
        *self.notification_client.lock().await = None;
    }

    pub(crate) fn claim_notification<T>(
        &self,
        key: &str,
        admit: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<Option<T>> {
        let mut seen = self.notification_dedupe.lock().unwrap_or_else(|e| e.into_inner());
        seen.retain(|_, at| at.elapsed() < NOTIFICATION_DEDUP_WINDOW);
        if seen.contains_key(key) {
            return Ok(None);
        }
        // Admission is non-blocking. A full queue must not suppress a later retry.
        let slot = admit()?;
        seen.insert(key.to_owned(), Instant::now());
        Ok(Some(slot))
    }
}

pub(crate) struct PortForwardRuntimeHandle {
    pub(crate) stop_tx: watch::Sender<bool>,
    pub(crate) join: Option<tokio::task::JoinHandle<()>>,
    pub(crate) listener: Arc<tokio::net::TcpListener>,
    pub(crate) local_port: u16,
    pub(crate) target: Arc<RwLock<crate::features::port_forward::types::ForwardTarget>>,
    pub(crate) active_connections: Arc<std::sync::atomic::AtomicU32>,
    pub(crate) tx_bytes: Arc<AtomicU64>,
    pub(crate) rx_bytes: Arc<AtomicU64>,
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
    pub(crate) fn register_terminal(&self, id: String, env_id: String) -> tokio_mpsc::Receiver<TerminalMsg> {
        let (tx, rx) = tokio_mpsc::channel(128);
        self.terminals
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, TerminalHandle { env_id, tx });
        rx
    }

    pub(crate) async fn dispatch_terminal(&self, id: &str, msg: TerminalMsg) -> AppResult<()> {
        let missing = || AppError::not_found("terminal.session_missing");
        let tx = self
            .terminals
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .ok_or_else(missing)?
            .tx
            .clone();
        tx.send(msg).await.map_err(|_| missing())
    }

    pub(crate) fn close_terminal(&self, id: &str) {
        if let Some(h) = self.terminals.write().unwrap_or_else(|e| e.into_inner()).remove(id) {
            let _ = h.tx.try_send(TerminalMsg::Close);
        }
    }

    pub(crate) fn register_stream(&self, id: String, env_id: String, stop_tx: watch::Sender<bool>) {
        self.streams
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, StreamHandle { env_id, stop_tx });
    }

    pub(crate) fn stop_stream(&self, id: &str) -> bool {
        let handle = self.streams.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        if let Some(h) = handle {
            let _ = h.stop_tx.send(true);
            return true;
        }
        false
    }

    pub(crate) fn connection_revision(&self, id: &str) -> u32 {
        self.connections
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|connection| connection.revision)
            .unwrap_or_default()
    }

    pub(crate) fn begin_docker_access_check(&self, id: &str) -> (u64, CancellationToken) {
        let generation = self.next_access_check_id.fetch_add(1, Ordering::Relaxed);
        let token = CancellationToken::new();
        let previous = self
            .access_checks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.to_owned(), (generation, token.clone()));
        if let Some((_, previous)) = previous {
            previous.cancel();
        }
        (generation, token)
    }

    pub(crate) fn finish_docker_access_check(&self, id: &str, generation: u64) {
        let mut checks = self.access_checks.lock().unwrap_or_else(|e| e.into_inner());
        if checks.get(id).is_some_and(|(active, _)| *active == generation) {
            checks.remove(id);
        }
    }

    fn cancel_docker_access_check(&self, id: &str) {
        let current = self.access_checks.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        if let Some((_, token)) = current {
            token.cancel();
        }
    }

    pub(crate) fn host_os_cache(&self, id: &str) -> Arc<tokio::sync::Mutex<HostOsCache>> {
        self.connections
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(id.to_owned())
            .or_default()
            .host_os
            .clone()
    }

    pub(crate) fn owns_host_os_cache(&self, id: &str, cache: &Arc<tokio::sync::Mutex<HostOsCache>>) -> bool {
        self.connections
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .is_some_and(|state| Arc::ptr_eq(&state.host_os, cache))
    }

    pub(crate) fn connection_changed(&self, id: &str) {
        self.cancel_docker_access_check(id);
        {
            let mut connections = self.connections.lock().unwrap_or_else(|e| e.into_inner());
            let state = connections.entry(id.to_owned()).or_default();
            state.revision += 1;
            state.host_os = Arc::default();
        }
        self.close_sessions(id);
    }

    pub(crate) fn environment_deleted(&self, id: &str) {
        self.cancel_docker_access_check(id);
        self.connections.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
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
    pub(crate) fn contains(&self, key: &K) -> bool {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).contains(key)
    }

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

    #[test]
    fn late_inspect_does_not_repopulate_restart_counts() {
        let runtime = RuntimeRegistry::default();
        let old = runtime.restart_counts("dev");
        runtime.invalidate_container_summaries("dev");
        runtime.restart_counts("dev").insert("web".into(), 2);
        old.insert("web".into(), 1);
        assert_eq!(runtime.restart_counts("dev").get("web"), Some(2));
    }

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
        let mut first = runtime.register_terminal("1".into(), "a".into());
        let mut second = runtime.register_terminal("2".into(), "b".into());
        let (tx, stop) = watch::channel(false);
        runtime.register_stream("3".into(), "a".into(), tx);
        runtime.connection_changed("a");
        assert!(matches!(first.try_recv(), Ok(TerminalMsg::Close)));
        assert!(*stop.borrow());
        runtime.dispatch_terminal("2", TerminalMsg::Data(vec![42])).await?;
        assert!(matches!(second.try_recv(), Ok(TerminalMsg::Data(_))));
        assert_eq!(runtime.connection_revision("b"), 0);
        Ok(())
    }

    #[tokio::test]
    async fn replacing_or_changing_a_docker_access_check_cancels_the_active_check() {
        let runtime = RuntimeRegistry::default();
        let (old_generation, old_token) = runtime.begin_docker_access_check("a");
        let (new_generation, new_token) = runtime.begin_docker_access_check("a");
        assert!(old_token.is_cancelled());
        assert!(!new_token.is_cancelled());

        runtime.finish_docker_access_check("a", old_generation);
        runtime.connection_changed("a");
        assert!(new_token.is_cancelled());
        runtime.finish_docker_access_check("a", new_generation);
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
