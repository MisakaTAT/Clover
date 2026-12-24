use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use bollard::{API_DEFAULT_VERSION, ClientVersion, Docker, errors::Error as BollardError};
use tokio::sync::OnceCell;

use crate::{AppError, AppErrorKind, AppResult, transport::SharedTransport};

#[derive(Clone)]
enum RequestMode {
    Pooled,
    Streaming,
    Events(Arc<dyn Fn() + Send + Sync>),
}

/// One negotiated version per registry entry, shared by all request modes.
pub struct DockerClient {
    pub transport: SharedTransport,
    version: OnceCell<ClientVersion>,
    invalidated: AtomicBool,
    pub(super) samples: super::stats::Samples,
}

impl DockerClient {
    pub fn new(transport: SharedTransport) -> Self {
        Self {
            transport,
            version: OnceCell::new(),
            invalidated: AtomicBool::new(false),
            samples: Default::default(),
        }
    }

    fn build(&self, version: &ClientVersion, mode: RequestMode) -> AppResult<Docker> {
        let transport = self.transport.clone();
        Docker::connect_with_custom_transport(
            move |request| {
                let transport = transport.clone();
                let mode = mode.clone();
                async move {
                    match mode {
                        RequestMode::Pooled => transport.send_pooled(request).await,
                        RequestMode::Streaming => transport.send_dedicated(request).await,
                        RequestMode::Events(connected) => {
                            let response = transport.send_dedicated(request).await?;
                            // Bollard streams are lazy. An idle daemon can send headers long before its first event.
                            if response.status() == hyper::StatusCode::OK {
                                connected();
                            }
                            Ok(response)
                        }
                    }
                }
            },
            Some("http://localhost"),
            crate::config::timeouts::DOCKER_HTTP_REQUEST_TIMEOUT_SECS,
            version,
        )
        .map_err(map_bollard_error)
    }

    pub(crate) fn invalidate(&self) {
        self.invalidated.store(true, Ordering::Release);
        self.transport.invalidate();
    }

    pub async fn api_version(&self) -> AppResult<ClientVersion> {
        if self.invalidated.load(Ordering::Acquire) {
            return Err(AppError::unavailable("docker.request_failed").retryable(true));
        }
        self.version
            .get_or_try_init(|| async {
                let docker = self
                    .build(API_DEFAULT_VERSION, RequestMode::Pooled)?
                    .negotiate_version()
                    .await?;
                Ok(docker.client_version())
            })
            .await
            .copied()
    }

    pub async fn docker(&self) -> AppResult<Docker> {
        self.build(&self.api_version().await?, RequestMode::Pooled)
    }

    pub async fn docker_streaming(&self) -> AppResult<Docker> {
        self.build(&self.api_version().await?, RequestMode::Streaming)
    }

    pub(crate) async fn event_client(&self, connected: impl Fn() + Send + Sync + 'static) -> AppResult<Docker> {
        self.build(&self.api_version().await?, RequestMode::Events(Arc::new(connected)))
    }
}

/// HTTP 状态码原先直接拼进 code，会产生无法穷举的词条 key；按类别归三个固定 code，
/// 具体状态码以 param 形式带给文案。
fn docker_api_code(status_code: u16) -> &'static str {
    match status_code {
        400..=499 => "docker.api_client_error",
        500..=599 => "docker.api_server_error",
        _ => "docker.api_request_failed",
    }
}

fn docker_api_kind(status_code: u16) -> AppErrorKind {
    match status_code {
        400 => AppErrorKind::Validation,
        401 => AppErrorKind::Auth,
        403 => AppErrorKind::Permission,
        404 => AppErrorKind::NotFound,
        409 => AppErrorKind::Conflict,
        408 | 504 => AppErrorKind::Timeout,
        500..=599 => AppErrorKind::Unavailable,
        _ => AppErrorKind::Internal,
    }
}

pub(crate) fn docker_api_error(status_code: u16, detail: Option<String>) -> AppError {
    AppError::new(docker_api_code(status_code), docker_api_kind(status_code))
        .param("status", status_code)
        .with_detail(detail.unwrap_or_else(|| format!("HTTP {status_code}")))
        .retryable(status_code >= 500 || status_code == 429)
}

impl From<BollardError> for AppError {
    fn from(error: BollardError) -> Self {
        map_bollard_error(error)
    }
}

pub fn map_bollard_error(error: BollardError) -> AppError {
    match error {
        BollardError::APIVersionParseError {} => AppError::internal("docker.version_missing"),
        BollardError::IOError { err } => err
            .get_ref()
            .and_then(|e| e.downcast_ref::<AppError>())
            .cloned()
            .unwrap_or_else(|| {
                AppError::unavailable("docker.request_failed")
                    .with_source(err)
                    .retryable(true)
            }),
        BollardError::DockerResponseServerError { status_code, message } => {
            docker_api_error(status_code, (!message.trim().is_empty()).then_some(message))
        }
        BollardError::RequestTimeoutError => AppError::timeout("docker.request_timeout").retryable(true),
        BollardError::DockerStreamError { error } => AppError::unavailable("docker.stream_error")
            .with_detail(error)
            .retryable(true),
        other => AppError::unavailable("docker.request_failed")
            .with_detail(other.to_string())
            .retryable(true),
    }
}
pub fn pretty_json<T: serde::Serialize>(value: &T) -> AppResult<String> {
    serde_json::to_string_pretty(value)
        .map_err(|e| AppError::wrap("docker.response_format_failed", AppErrorKind::Internal, e))
}
