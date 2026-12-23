use std::path::PathBuf;
use std::sync::Arc;

use sqlx::SqlitePool;

use crate::{AppResult, crypto, db, runtime, ssh, transport};
use crypto::SecretProvider;
use ssh::{KnownHosts, SshPool};
use tauri_specta::Event;
use transport::{DefaultSshTransportFactory, EnvironmentContext, TransportRegistry};

#[derive(Clone)]
pub struct AppState {
    pub data_dir: PathBuf,
    pub db: SqlitePool,
    pub secrets: Arc<dyn SecretProvider>,
    pub http: reqwest::Client,
    pub runtime: Arc<runtime::RuntimeRegistry>,
    pub(crate) events: AppEvents,
    pub ssh_pool: Arc<SshPool>,
    pub transports: Arc<TransportRegistry>,
}

impl AppState {
    pub(crate) async fn init(
        data_dir: impl Into<PathBuf>,
        secrets: Arc<dyn SecretProvider>,
        events: AppEvents,
    ) -> AppResult<Self> {
        let data_dir = data_dir.into();
        let db = db::init_pool(&data_dir).await?;
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| crate::AppError::internal("http.client_init_failed").with_source(e))?;
        let ssh_pool = Arc::new(SshPool::new(Arc::new(KnownHosts::new(db.clone(), events.clone()))));
        ssh_pool.spawn_idle_reaper();
        let transports = Arc::new(TransportRegistry::new(DefaultSshTransportFactory(ssh_pool.clone())));
        Ok(Self {
            data_dir,
            db,
            secrets,
            http,
            events,
            runtime: Default::default(),
            ssh_pool,
            transports,
        })
    }

    pub async fn environment_context(&self, id: &str) -> AppResult<Arc<EnvironmentContext>> {
        self.transports
            .get(id, crate::features::environments::get_environment(self, id))
            .await
    }
}

#[derive(Clone)]
pub(crate) enum AppEvents {
    Tauri(tauri::AppHandle),
    #[cfg(test)]
    Mock(tauri::AppHandle<tauri::test::MockRuntime>),
}

impl AppEvents {
    pub(crate) fn emit<E: Event + serde::Serialize + Clone>(&self, event: E) {
        let result = match self {
            Self::Tauri(handle) => event.emit(handle),
            #[cfg(test)]
            Self::Mock(handle) => event.emit(handle),
        };
        if let Err(error) = result {
            log::warn!("Failed to emit {}: {error}", E::NAME);
        }
    }
}
