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
    features::environments::types::{Environment, EnvironmentConnection},
    ssh::SshPool,
};

use crate::scripts::DOCKER_READ_DAEMON_CONFIG_SH as READ_DAEMON;
const DEFAULT_HOST: &str = "unix:///var/run/docker.sock";

pub(crate) fn remote_endpoint(raw: &str) -> AppResult<DockerEndpoint> {
    // Direct SSH forwarding carries plaintext HTTP. Never silently downgrade a TLS override.
    if raw.trim().starts_with("https://") || raw.trim().starts_with("npipe://") {
        return Err(AppError::validation("docker.host_unsupported").param("raw", raw));
    }
    parse_docker_host(raw)
}

pub(crate) fn daemon_endpoint(content: &str) -> AppResult<DockerEndpoint> {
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
    pool: Arc<SshPool>,
    env: Arc<Environment>,
    endpoint: OnceCell<DockerEndpoint>,
}

pub type SshDockerTransport = HttpTransport<SshConnector>;

impl SshDockerTransport {
    pub fn new(pool: Arc<SshPool>, env: Arc<Environment>) -> AppResult<Self> {
        let EnvironmentConnection::Ssh {
            docker_host_override, ..
        } = &env.connection
        else {
            return Err(AppError::validation("environment.invalid_config"));
        };
        let endpoint = docker_host_override
            .as_deref()
            .filter(|host| !host.trim().is_empty())
            .map(remote_endpoint)
            .transpose()?;
        Ok(Self::from_connector(SshConnector {
            pool,
            env,
            endpoint: OnceCell::new_with(endpoint),
        }))
    }
}

#[async_trait]
impl DockerConnector for SshConnector {
    async fn connect(&self) -> AppResult<BoxedHijackIo> {
        let endpoint = self
            .endpoint
            .get_or_try_init(|| async {
                let output = self.pool.exec(&self.env, READ_DAEMON).await?;
                daemon_endpoint(if output.exit_code == 0 { &output.stdout } else { "" })
            })
            .await?;
        let channel = match endpoint {
            DockerEndpoint::Unix { path } => self.pool.open_direct_streamlocal(&self.env, path).await?,
            DockerEndpoint::Tcp { host, port } => self.pool.open_direct_tcpip(&self.env, host, *port).await?,
            DockerEndpoint::NamedPipe { path } => {
                return Err(AppError::validation("docker.host_unsupported").param("raw", path));
            }
        };
        Ok(Box::pin(channel.into_stream()))
    }
}

pub struct SshHostExecutor {
    pool: Arc<SshPool>,
    env: Arc<Environment>,
}

impl SshHostExecutor {
    pub fn new(pool: Arc<SshPool>, env: Arc<Environment>) -> Self {
        Self { pool, env }
    }
}

#[async_trait]
impl HostExecutor for SshHostExecutor {
    fn kind(&self) -> HostKind {
        HostKind::Remote
    }

    async fn exec(&self, cmd: &str) -> AppResult<ExecOutput> {
        self.pool.exec(&self.env, cmd).await
    }
    async fn exec_controlled(
        &self,
        cmd: &str,
        on_chunk: ChunkCallback<'_>,
        stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        let channel = self.pool.open_shell_channel(&self.env).await?;
        crate::ssh::exec::run(channel, cmd, &[], Some(on_chunk), stop).await
    }
    async fn exec_streaming(&self, cmd: &str, on_chunk: ChunkCallback<'_>) -> AppResult<ExecOutput> {
        self.pool.exec_streaming(&self.env, cmd, on_chunk).await
    }
    async fn exec_with_stdin(&self, cmd: &str, stdin: &[u8]) -> AppResult<ExecOutput> {
        self.pool.exec_with_stdin(&self.env, cmd, stdin).await
    }
    async fn upload_file(
        &self,
        src: &std::path::Path,
        dst: &str,
        progress: &mut (dyn FnMut(u64) + Send),
    ) -> AppResult<u64> {
        self.pool
            .open_sftp(&self.env)
            .await?
            .upload_file(src, dst, progress)
            .await
    }
    async fn directory_scan(&self) -> AppResult<(String, Box<dyn DirectoryScan>)> {
        let session = self.pool.open_sftp(&self.env).await?;
        Ok((session.home_dir().into(), Box::new(session)))
    }
    async fn dir_exists(&self, path: &str) -> AppResult<bool> {
        self.pool.open_sftp(&self.env).await?.dir_exists(path).await
    }
    async fn file_exists(&self, path: &str) -> AppResult<bool> {
        self.pool.open_sftp(&self.env).await?.file_exists(path).await
    }
    async fn read_file(&self, path: &str) -> AppResult<Vec<u8>> {
        self.pool.open_sftp(&self.env).await?.read_file(path).await
    }
    async fn write_file(&self, path: &str, bytes: &[u8]) -> AppResult<()> {
        self.pool.open_sftp(&self.env).await?.write_file(path, bytes).await
    }
    async fn mkdir_all(&self, path: &str) -> AppResult<()> {
        self.pool.open_sftp(&self.env).await?.mkdir_all(path).await
    }
    async fn remove_file(&self, path: &str) -> AppResult<()> {
        self.pool.open_sftp(&self.env).await?.remove_file(path).await
    }
    async fn remove_dir_all(&self, path: &str) -> AppResult<()> {
        self.pool.open_sftp(&self.env).await?.remove_dir_all(path).await
    }
    async fn home_dir(&self) -> AppResult<String> {
        Ok(self.pool.open_sftp(&self.env).await?.home_dir().into())
    }
}

pub struct DefaultSshTransportFactory(pub Arc<SshPool>);

#[async_trait]
impl SshTransportFactory for DefaultSshTransportFactory {
    async fn build(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        let env = Arc::new(env.clone());
        let mut context = EnvironmentContext::new(
            Arc::new(SshDockerTransport::new(self.0.clone(), env.clone())?),
            Arc::new(SshHostExecutor::new(self.0.clone(), env.clone())),
        );
        if let EnvironmentConnection::Ssh {
            docker_host_override, ..
        } = &env.connection
        {
            context.docker_host = docker_host_override
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_owned);
        }
        Ok(context)
    }

    async fn build_for_test(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        // Use a fresh login even when testing an existing environment and key path.
        Self(Arc::new(SshPool::new(self.0.known_hosts.clone())))
            .build(env)
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daemon_hosts_and_fallback() {
        for raw in ["", "bad json", "{}", r#"{"hosts":["  ","fd://"]}"#] {
            assert_eq!(daemon_endpoint(raw).unwrap(), parse_docker_host(DEFAULT_HOST).unwrap());
        }
        assert_eq!(
            daemon_endpoint(r#"{"hosts":["","tcp://[::]:2375","fd://"]}"#).unwrap(),
            DockerEndpoint::Tcp {
                host: "::1".into(),
                port: 2375
            }
        );
        assert!(remote_endpoint("https://host:2376").is_err());
        assert!(remote_endpoint("npipe:////./pipe/docker_engine").is_err());
    }
}
