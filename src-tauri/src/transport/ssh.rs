mod sudo;

use std::sync::Arc;

use async_trait::async_trait;
use serde::Deserialize;
use tokio::sync::OnceCell;

use super::{
    BoxedHijackIo, DockerConnector, DockerEndpoint, EnvironmentContext, HostExecutor, HttpTransport,
    SshTransportFactory,
    executor::{ChunkCallback, DirectoryScan, ExecOutput, HostKind},
    parse_docker_host,
};
use crate::{
    AppError, AppResult,
    features::environments::types::{Environment, EnvironmentConnection, SshElevationMode},
    ssh::SshPool,
};

use crate::scripts::DOCKER_READ_DAEMON_CONFIG_SH as READ_DAEMON;
const DEFAULT_HOST: &str = "unix:///var/run/docker.sock";

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RemoteEndpoint {
    Unix { path: String },
    Tcp { host: String, port: u16 },
}

pub(crate) fn remote_endpoint(raw: &str) -> AppResult<RemoteEndpoint> {
    match parse_docker_host(raw)? {
        DockerEndpoint::Unix { path } => Ok(RemoteEndpoint::Unix { path }),
        DockerEndpoint::Tcp { host, port, tls: false } => Ok(RemoteEndpoint::Tcp { host, port }),
        // Direct SSH forwarding carries plaintext HTTP. Never downgrade a TLS override.
        DockerEndpoint::Tcp { tls: true, .. } | DockerEndpoint::NamedPipe { .. } => {
            Err(AppError::validation("docker.host_unsupported").param("raw", raw))
        }
    }
}

pub(crate) fn daemon_endpoint(content: &str) -> AppResult<RemoteEndpoint> {
    #[derive(Deserialize, Default)]
    struct Daemon {
        hosts: Vec<String>,
    }
    let daemon = serde_json::from_str::<Daemon>(content).unwrap_or_default();
    let host = daemon
        .hosts
        .iter()
        .find(|s| !s.trim().is_empty())
        .map_or(DEFAULT_HOST, String::as_str);
    remote_endpoint(host)
}

pub struct SshConnector {
    host: Arc<SshHostExecutor>,
    endpoint: OnceCell<RemoteEndpoint>,
}

pub type SshDockerTransport = HttpTransport<SshConnector>;

const SUDO_MAX_CONNECTIONS: usize = 6;
const SUDO_MAX_IDLE_CONNECTIONS: usize = 3;

fn ssh_pool_limits(sudo: bool, endpoint: Option<&RemoteEndpoint>) -> (usize, usize) {
    // OpenSSH defaults to 10 sessions. Leave room for events, SFTP, a terminal and exec.
    // Auto-detected endpoints are unresolved when the pool is built.
    if sudo && !matches!(endpoint, Some(RemoteEndpoint::Tcp { .. })) {
        (SUDO_MAX_CONNECTIONS, SUDO_MAX_IDLE_CONNECTIONS)
    } else {
        (super::http::MAX_POOLED_CONNECTIONS, super::http::MAX_POOLED_CONNECTIONS)
    }
}

#[async_trait]
impl DockerConnector for SshConnector {
    fn pool_limits(&self) -> (usize, usize) {
        ssh_pool_limits(self.host.uses_sudo(), self.endpoint.get())
    }

    async fn connect(&self) -> AppResult<BoxedHijackIo> {
        let endpoint = self
            .endpoint
            .get_or_try_init(|| async {
                let output = self.host.exec_docker_script(READ_DAEMON).await?;
                daemon_endpoint(if output.exit_code == 0 { &output.stdout } else { "" })
            })
            .await?;
        let SshHostExecutor { pool, env } = self.host.as_ref();
        let channel = match endpoint {
            RemoteEndpoint::Unix { path } if self.host.uses_sudo() => {
                let channel = pool.open_shell_channel(env).await?;
                return sudo::dial(channel, path, env.connection.effective_sudo_password()).await;
            }
            RemoteEndpoint::Unix { path } => pool.open_direct_streamlocal(env, path).await?,
            RemoteEndpoint::Tcp { host, port } => pool.open_direct_tcpip(env, host, *port).await?,
        };
        Ok(Box::pin(channel.into_stream()))
    }
}

#[derive(Clone)]
pub struct SshHostExecutor {
    pool: Arc<SshPool>,
    env: Environment,
}

impl SshHostExecutor {
    pub fn new(pool: Arc<SshPool>, env: Environment) -> Self {
        Self { pool, env }
    }

    async fn sftp_call<T, F, Fut>(&self, retry_once: bool, mut op: F) -> AppResult<T>
    where
        F: FnMut(Arc<crate::ssh::sftp::SshSftpSession>) -> Fut,
        Fut: std::future::Future<Output = AppResult<T>>,
    {
        let mut can_retry = retry_once;
        loop {
            let session = self.pool.open_sftp(&self.env).await?;
            match op(session.clone()).await {
                Err(err) if err.retryable => {
                    self.pool.invalidate_sftp(&self.env.id, &session).await;
                    if !can_retry {
                        return Err(err);
                    }
                    can_retry = false;
                }
                result => return result,
            }
        }
    }
}

#[async_trait]
impl DirectoryScan for SshHostExecutor {
    async fn list_dirs(&self, path: &str) -> AppResult<Vec<String>> {
        self.sftp_call(true, |s| async move { s.list_dirs(path).await }).await
    }

    async fn list_entries(&self, path: &str) -> AppResult<Vec<(String, bool)>> {
        self.sftp_call(true, |s| async move { s.list_entries(path).await })
            .await
    }

    async fn first_file(&self, path: &str, candidates: &[&str]) -> AppResult<Option<String>> {
        self.sftp_call(true, |s| async move { s.first_file(path, candidates).await })
            .await
    }
}

#[async_trait]
impl HostExecutor for SshHostExecutor {
    fn kind(&self) -> HostKind {
        HostKind::Remote
    }

    async fn run_command(
        &self,
        cmd: &str,
        stdin: &[u8],
        on_chunk: Option<ChunkCallback<'_>>,
        stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        let channel = self.pool.open_shell_channel(&self.env).await?;
        crate::ssh::exec::run(channel, cmd, stdin, on_chunk, stop).await
    }

    fn uses_sudo(&self) -> bool {
        matches!(&self.env.connection, EnvironmentConnection::Ssh { elevation, .. } if elevation.mode == SshElevationMode::Sudo)
    }

    async fn run_docker_script(
        &self,
        cmd: &str,
        sudo_override: Option<&str>,
        on_chunk: Option<ChunkCallback<'_>>,
        stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        if !self.uses_sudo() {
            return self.run_command(cmd, &[], on_chunk, stop).await;
        }
        let mut channel = self.pool.open_shell_channel(&self.env).await?;
        if stop.as_ref().is_some_and(|rx| *rx.borrow()) {
            return Err(AppError::conflict("stack.cancelled"));
        }
        let password = sudo_override
            .filter(|s| !s.is_empty())
            .or_else(|| self.env.connection.effective_sudo_password());
        let prefix = sudo::Target::Command(cmd).start(&mut channel, password).await?;
        crate::ssh::exec::collect(channel, &prefix, on_chunk, stop).await
    }

    async fn upload_file_if_missing(
        &self,
        src: &std::path::Path,
        dst: &str,
        progress: &mut (dyn FnMut(u64) + Send),
    ) -> AppResult<Option<u64>> {
        let session = self.pool.open_sftp(&self.env).await?;
        let res = session.upload_file_if_missing(src, dst, progress).await;
        if let Err(err) = &res
            && err.retryable
        {
            self.pool.invalidate_sftp(&self.env.id, &session).await;
        }
        res
    }
    async fn directory_scan(&self) -> AppResult<(String, Box<dyn DirectoryScan>)> {
        Ok((self.home_dir().await?, Box::new(self.clone())))
    }
    async fn dir_exists(&self, path: &str) -> AppResult<bool> {
        self.sftp_call(true, |s| async move { s.dir_exists(path).await }).await
    }
    async fn file_exists(&self, path: &str) -> AppResult<bool> {
        self.sftp_call(true, |s| async move { s.file_exists(path).await }).await
    }
    async fn read_file(&self, path: &str) -> AppResult<Vec<u8>> {
        self.sftp_call(true, |s| async move { s.read_file(path).await }).await
    }
    async fn write_file(&self, path: &str, bytes: &[u8]) -> AppResult<()> {
        self.sftp_call(false, |s| async move { s.write_file(path, bytes).await })
            .await
    }
    async fn mkdir_all(&self, path: &str) -> AppResult<()> {
        self.sftp_call(true, |s| async move { s.mkdir_all(path).await }).await
    }
    async fn remove_file(&self, path: &str) -> AppResult<()> {
        self.sftp_call(false, |s| async move { s.remove_file(path).await })
            .await
    }
    async fn remove_dir_all(&self, path: &str) -> AppResult<()> {
        self.sftp_call(false, |s| async move { s.remove_dir_all(path).await })
            .await
    }
    async fn home_dir(&self) -> AppResult<String> {
        Ok(self.pool.open_sftp(&self.env).await?.home_dir().into())
    }
}

pub struct DefaultSshTransportFactory(pub Arc<SshPool>);

#[async_trait]
impl SshTransportFactory for DefaultSshTransportFactory {
    async fn build(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        let EnvironmentConnection::Ssh {
            docker_host_override, ..
        } = &env.connection
        else {
            return Err(AppError::validation("environment.invalid_config"));
        };
        let host = docker_host_override.as_deref().map(str::trim).filter(|v| !v.is_empty());
        let endpoint = host.map(remote_endpoint).transpose()?;
        let executor = Arc::new(SshHostExecutor::new(self.0.clone(), env.clone()));
        let transport = SshDockerTransport::from_connector(SshConnector {
            host: executor.clone(),
            endpoint: OnceCell::new_with(endpoint),
        });
        let mut context = EnvironmentContext::new(Arc::new(transport), executor);
        context.docker_host = host.map(str::to_owned);
        Ok(context)
    }

    async fn build_for_test(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        // Use a fresh login even when testing an existing environment and key path.
        let pool = Arc::new(self.0.fresh());
        let context = Self(pool.clone()).build(env).await?;
        // Each jump and the destination already have independent handshake deadlines.
        pool.warm_up(env).await?;
        Ok(context)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_possible_sudo_bridges_reserve_ssh_sessions() {
        let unix = remote_endpoint(DEFAULT_HOST).unwrap();
        let tcp = remote_endpoint("tcp://localhost:2375").unwrap();
        assert_eq!(ssh_pool_limits(true, None), (6, 3));
        assert_eq!(ssh_pool_limits(true, Some(&unix)), (6, 3));
        assert_eq!(ssh_pool_limits(true, Some(&tcp)), (8, 8));
        assert_eq!(ssh_pool_limits(false, Some(&unix)), (8, 8));
        assert_eq!(ssh_pool_limits(false, None), (8, 8));
    }

    #[test]
    fn daemon_hosts_and_fallback() {
        for raw in ["", "bad json", "{}", r#"{"hosts":["  ","fd://"]}"#] {
            assert_eq!(daemon_endpoint(raw).unwrap(), remote_endpoint(DEFAULT_HOST).unwrap());
        }
        assert_eq!(
            daemon_endpoint(r#"{"hosts":["","tcp://[::]:2375","fd://"]}"#).unwrap(),
            RemoteEndpoint::Tcp {
                host: "::1".into(),
                port: 2375
            }
        );
        assert!(remote_endpoint("https://host:2376").is_err());
        assert!(remote_endpoint("npipe:////./pipe/docker_engine").is_err());
    }
}
