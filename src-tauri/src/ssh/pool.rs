use russh::{Channel, client::Msg};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::time::Instant;

use super::{KnownHosts, client, exec, sftp::SshSftpSession};
use crate::{
    AppError, AppResult,
    features::environments::types::{Environment, EnvironmentConnection},
    transport::executor::{ChunkCallback, ExecOutput},
};

const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

struct Connection {
    config: EnvironmentConnection,
    handle: Arc<client::Handle>,
    last_used: Instant,
}

type Slot = Arc<tokio::sync::Mutex<Option<Connection>>>;

/// Multiplex SSH channels over one authenticated session per environment.
pub struct SshPool {
    pub known_hosts: Arc<KnownHosts>,
    slots: Mutex<HashMap<String, Slot>>,
}

impl SshPool {
    pub fn new(known_hosts: Arc<KnownHosts>) -> Self {
        Self {
            known_hosts,
            slots: Mutex::default(),
        }
    }

    pub fn spawn_idle_reaper(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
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

    async fn handle(&self, env: &Environment) -> AppResult<Arc<client::Handle>> {
        let slot = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(env.id.clone())
            .or_default()
            .clone();
        let mut cached = slot.lock().await;
        // Compare all authentication fields including the secret and jump chain.
        // Avoid serializing secrets into map keys or log messages.
        if let Some(entry) = &mut *cached
            && entry.config == env.connection
            && !entry.handle.is_closed()
        {
            entry.last_used = Instant::now();
            return Ok(entry.handle.clone());
        }
        let handle = Arc::new(client::connect(&env.connection, self.known_hosts.clone()).await?);
        *cached = Some(Connection {
            config: env.connection.clone(),
            handle: handle.clone(),
            last_used: Instant::now(),
        });
        Ok(handle)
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
        self.handle(env)
            .await?
            .channel_open_direct_tcpip(host, u32::from(port), "127.0.0.1", 0)
            .await
            .map_err(|e| {
                AppError::unavailable("docker.tcp_open_failed")
                    .with_source(e)
                    .retryable(true)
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

    pub async fn exec(&self, env: &Environment, cmd: &str) -> AppResult<ExecOutput> {
        exec::run(self.open_shell_channel(env).await?, cmd, &[], None, None).await
    }

    pub async fn exec_streaming(
        &self,
        env: &Environment,
        cmd: &str,
        on_chunk: ChunkCallback<'_>,
    ) -> AppResult<ExecOutput> {
        exec::run(self.open_shell_channel(env).await?, cmd, &[], Some(on_chunk), None).await
    }

    pub async fn exec_with_stdin(&self, env: &Environment, cmd: &str, stdin: &[u8]) -> AppResult<ExecOutput> {
        exec::run(self.open_shell_channel(env).await?, cmd, stdin, None, None).await
    }
    pub async fn warm_up(&self, env: &Environment) -> AppResult<()> {
        self.handle(env).await.map(|_| ())
    }
    pub async fn open_sftp(&self, env: &Environment) -> AppResult<SshSftpSession> {
        SshSftpSession::open(self.open_shell_channel(env).await?).await
    }
}
