use async_trait::async_trait;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::sync::OnceCell;

use super::{
    HostExecutor, LocalDockerTransport, LocalHostExecutor, SharedTransport, TcpTlsDockerTransport,
    UnsupportedHostExecutor,
};
use crate::{
    AppError, AppResult,
    docker::client::DockerClient,
    features::environments::types::{Environment, EnvironmentConnection},
};

pub struct EnvironmentContext {
    pub transport: SharedTransport,
    pub docker: DockerClient,
    pub executor: Arc<dyn HostExecutor>,
    pub(crate) compose_cli: OnceCell<crate::features::stacks::types::ComposeCliInfo>,
    pub(crate) docker_host: Option<String>,
}

impl EnvironmentContext {
    pub fn new(transport: SharedTransport, executor: Arc<dyn HostExecutor>) -> Self {
        Self {
            transport: transport.clone(),
            docker: DockerClient::new(transport),
            executor,
            compose_cli: OnceCell::new(),
            docker_host: None,
        }
    }
}

/// Supplies the Docker channel transport and matching remote executor.
#[async_trait]
pub trait SshTransportFactory: Send + Sync {
    async fn build(&self, env: &Environment) -> AppResult<EnvironmentContext>;

    async fn build_for_test(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        self.build(env).await
    }
}

type Entry = Arc<OnceCell<Arc<EnvironmentContext>>>;

pub struct TransportRegistry {
    entries: Mutex<HashMap<String, Entry>>,
    ssh: Box<dyn SshTransportFactory>,
}

impl TransportRegistry {
    pub fn new(ssh: impl SshTransportFactory + 'static) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            ssh: Box::new(ssh),
        }
    }

    pub(crate) async fn build_for_test(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        if matches!(env.connection, EnvironmentConnection::Ssh { .. }) {
            return self.ssh.build_for_test(env).await;
        }
        self.build(env).await
    }

    pub async fn build(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        if matches!(env.connection, EnvironmentConnection::Ssh { .. }) {
            return self.ssh.build(env).await;
        }
        // Socket detection and the platform trust store both use blocking OS APIs.
        let connection = env.connection.clone();
        tokio::task::spawn_blocking(move || match connection {
            EnvironmentConnection::Local { socket_path } => {
                let path = LocalDockerTransport::resolve_path(socket_path.as_deref())?;
                let mut context = EnvironmentContext::new(
                    Arc::new(LocalDockerTransport::new(Some(&path))?),
                    Arc::new(LocalHostExecutor),
                );
                context.docker_host = Some(if path.contains("://") {
                    path
                } else if cfg!(windows) {
                    format!("npipe://{}", path.replace('\\', "/"))
                } else {
                    format!("unix://{path}")
                });
                Ok(context)
            }
            EnvironmentConnection::TcpTls {
                endpoint,
                tls_verify,
                ca_cert_pem,
                client_cert_pem,
                client_key_pem,
            } => Ok(EnvironmentContext::new(
                Arc::new(TcpTlsDockerTransport::new(
                    &endpoint,
                    tls_verify,
                    ca_cert_pem.as_deref(),
                    client_cert_pem.as_deref(),
                    client_key_pem.as_deref(),
                )?),
                Arc::new(UnsupportedHostExecutor),
            )),
            EnvironmentConnection::Ssh { .. } => unreachable!(),
        })
        .await?
    }

    pub(crate) async fn get(
        &self,
        id: &str,
        load: impl Future<Output = AppResult<Environment>>,
    ) -> AppResult<Arc<EnvironmentContext>> {
        // Install the slot before reading SQLite so an update cannot repopulate the map with stale data.
        let slot = self
            .entries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(id.to_owned())
            .or_default()
            .clone();
        let result = slot
            .get_or_try_init(|| async {
                let env = load.await?;
                Ok(Arc::new(self.build(&env).await?))
            })
            .await
            .cloned();
        // Avoid retaining missing IDs and discard an initialization raced by update/delete.
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let current = entries.get(id).is_some_and(|entry| Arc::ptr_eq(entry, &slot));
        if current && result.is_err() && Arc::strong_count(&slot) == 2 {
            entries.remove(id);
        }
        drop(entries);
        if !current && let Ok(context) = &result {
            context.docker.invalidate();
            return Err(AppError::unavailable("docker.request_failed").retryable(true));
        }
        result
    }

    pub fn invalidate(&self, id: &str) {
        let slot = self.entries.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        if let Some(context) = slot.as_ref().and_then(|slot| slot.get()) {
            context.docker.invalidate();
        }
    }
}
