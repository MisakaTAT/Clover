use russh::{Channel, client::Msg};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{OwnedMappedMutexGuard, OwnedMutexGuard},
    time::Instant,
};

use super::{KnownHosts, client, sftp::SshSftpSession};
use crate::{
    AppError, AppResult,
    features::environments::types::{Environment, EnvironmentConnection, SshProxy},
    transport::BoxedHijackIo,
};

const REAP_INTERVAL: Duration = Duration::from_secs(30);
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

#[async_trait::async_trait]
pub(crate) trait ProxyDialer: Send + Sync {
    async fn dial(&self, proxy: &SshProxy, host: &str, port: u16) -> AppResult<Option<BoxedHijackIo>>;
}

struct Connection {
    config: EnvironmentConnection,
    handle: Arc<client::Handle>,
    sftp: Option<Arc<SshSftpSession>>,
    last_used: Instant,
}

type Slot = Arc<tokio::sync::Mutex<Option<Connection>>>;

/// Multiplex SSH channels over one authenticated session per environment.
pub struct SshPool {
    pub known_hosts: Arc<KnownHosts>,
    pub(super) dialer: Arc<dyn ProxyDialer>,
    slots: Mutex<HashMap<String, Slot>>,
}

impl SshPool {
    pub(crate) fn new(known_hosts: Arc<KnownHosts>, dialer: Arc<dyn ProxyDialer>) -> Self {
        Self {
            known_hosts,
            dialer,
            slots: Mutex::default(),
        }
    }

    pub(crate) fn fresh(&self) -> Self {
        Self::new(self.known_hosts.clone(), self.dialer.clone())
    }

    pub fn spawn_idle_reaper(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(REAP_INTERVAL).await;
                let Some(pool) = weak.upgrade() else {
                    break;
                };
                pool.reap_idle();
            }
        });
    }

    fn reap_idle(&self) {
        self.slots.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, slot| {
            Arc::strong_count(slot) > 1
                || slot.try_lock().map_or(true, |entry| {
                    entry
                        .as_ref()
                        .is_some_and(|c| c.last_used.elapsed() < IDLE_TIMEOUT && !c.handle.is_closed())
                })
        });
    }

    pub fn invalidate_environment(&self, env_id: &str) {
        self.slots.lock().unwrap_or_else(|e| e.into_inner()).remove(env_id);
    }

    async fn connection(&self, env: &Environment) -> AppResult<OwnedMappedMutexGuard<Option<Connection>, Connection>> {
        let slot = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(env.id.clone())
            .or_default()
            .clone();
        let mut cached = slot.lock_owned().await;
        if !cached
            .as_ref()
            .is_some_and(|entry| entry.config == env.connection && !entry.handle.is_closed())
        {
            let handle = Arc::new(client::connect(&env.connection, self).await?);
            *cached = Some(Connection {
                config: env.connection.clone(),
                handle,
                sftp: None,
                last_used: Instant::now(),
            });
        }
        let mut entry = OwnedMutexGuard::map(cached, |slot| slot.as_mut().expect("initialized SSH connection"));
        entry.last_used = Instant::now();
        Ok(entry)
    }

    async fn handle(&self, env: &Environment) -> AppResult<Arc<client::Handle>> {
        Ok(self.connection(env).await?.handle.clone())
    }

    pub async fn invalidate_sftp(&self, env_id: &str, stale: &Arc<SshSftpSession>) {
        let slot = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(env_id)
            .cloned();
        let Some(slot) = slot else { return };
        let mut cached = slot.lock().await;
        if let Some(entry) = cached.as_mut()
            && entry.sftp.as_ref().is_some_and(|cur| Arc::ptr_eq(cur, stale))
        {
            entry.sftp = None;
        }
    }

    pub async fn open_direct_streamlocal(&self, env: &Environment, path: &str) -> AppResult<Channel<Msg>> {
        self.handle(env)
            .await?
            .channel_open_direct_streamlocal(path)
            .await
            .map_err(|e| {
                AppError::unavailable("docker.socket_open_failed")
                    .with_source(e)
                    .retryable(true)
            })
    }

    pub async fn open_direct_tcpip(&self, env: &Environment, host: &str, port: u16) -> AppResult<Channel<Msg>> {
        let handle = self.handle(env).await?;
        handle
            .channel_open_direct_tcpip(host, u32::from(port), "127.0.0.1", 0)
            .await
            .map_err(|e| {
                let code = if handle.is_closed() {
                    "ssh.disconnected"
                } else {
                    "docker.tcp_open_failed"
                };
                AppError::unavailable(code).with_source(e).retryable(true)
            })
    }

    /// The caller can request its PTY dimensions before sending request_shell.
    pub async fn open_shell_channel(&self, env: &Environment) -> AppResult<Channel<Msg>> {
        self.handle(env)
            .await?
            .channel_open_session()
            .await
            .map_err(|e| AppError::unavailable("ssh.channel_open_failed").with_source(e))
    }

    pub async fn warm_up(&self, env: &Environment) -> AppResult<()> {
        self.handle(env).await.map(|_| ())
    }

    /// Return a shared, multiplexed SFTP session pooled alongside the SSH connection.
    pub async fn open_sftp(&self, env: &Environment) -> AppResult<Arc<SshSftpSession>> {
        let mut entry = self.connection(env).await?;
        if let Some(sftp) = &entry.sftp {
            return Ok(sftp.clone());
        }
        let channel = entry
            .handle
            .channel_open_session()
            .await
            .map_err(|e| AppError::unavailable("ssh.channel_open_failed").with_source(e))?;
        let sftp = Arc::new(SshSftpSession::open(channel).await?);
        entry.sftp = Some(sftp.clone());
        entry.last_used = Instant::now();
        Ok(sftp)
    }
}
