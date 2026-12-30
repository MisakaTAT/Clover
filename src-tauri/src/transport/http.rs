use std::{
    pin::Pin,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use bollard::{BollardRequest, errors::Error as BollardError};
use bytes::Bytes;
use futures_util::Stream;
use http_body_util::{Either, Full, StreamBody};
use hyper::{
    Method,
    body::Frame,
    client::conn::http1,
    header::{HOST, HeaderValue},
};
use hyper_util::rt::TokioIo;
use serde_json::Value;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio_util::sync::CancellationToken;

use super::{BoxedHijackIo, DockerHijackConnection, DockerResponse, DockerTransport, hijack};
use crate::{AppError, AppResult, config::timeouts::DOCKER_HTTP_REQUEST_TIMEOUT};

// Bollard exports its request alias but keeps BodyType private.
type Body = Either<Full<Bytes>, StreamBody<Pin<Box<dyn Stream<Item = std::io::Result<Frame<Bytes>>> + Send>>>>;
struct Sender {
    requests: http1::SendRequest<Body>,
    driver: tokio::task::JoinHandle<()>,
}

pub(super) const MAX_POOLED_CONNECTIONS: usize = 8;

/// SSH can supply a direct channel here and reuse all three HTTP paths.
#[async_trait]
pub trait DockerConnector: Send + Sync {
    async fn connect(&self) -> AppResult<BoxedHijackIo>;
    /// Concurrent ordinary requests and retained idle connections, respectively.
    fn pool_limits(&self) -> (usize, usize) {
        (MAX_POOLED_CONNECTIONS, MAX_POOLED_CONNECTIONS)
    }

    fn authority(&self) -> &str {
        "localhost"
    }
}

pub struct HttpTransport<C> {
    connector: C,
    permits: Arc<Semaphore>,
    max_idle: usize,
    body_timeout: Duration,
    idle: Arc<Mutex<Vec<Sender>>>,
    closed: CancellationToken,
}

impl<C: DockerConnector> HttpTransport<C> {
    pub fn from_connector(connector: C) -> Self {
        let (capacity, max_idle) = connector.pool_limits();
        Self {
            connector,
            permits: Arc::new(Semaphore::new(capacity)),
            max_idle,
            body_timeout: DOCKER_HTTP_REQUEST_TIMEOUT,
            idle: Arc::new(Mutex::new(Vec::new())),
            closed: CancellationToken::new(),
        }
    }

    #[cfg(test)]
    pub(crate) fn set_body_timeout(&mut self, timeout: Duration) {
        self.body_timeout = timeout;
    }

    async fn connect(&self) -> AppResult<BoxedHijackIo> {
        tokio::select! {
            biased;
            _ = self.closed.cancelled() => Err(AppError::unavailable("docker.request_failed").retryable(true)),
            result = self.connector.connect() => result,
        }
    }

    async fn sender(&self) -> Result<Sender, BollardError> {
        let io = self.connect().await.map_err(std::io::Error::other)?;
        let (requests, connection) = http1::handshake(TokioIo::new(io)).await?;
        let closed = self.closed.clone();
        let driver = tokio::spawn(async move {
            tokio::select! {
                _ = closed.cancelled() => {},
                result = connection => if let Err(e) = result { log::debug!("Docker HTTP connection closed: {e}"); }
            }
        });
        Ok(Sender { requests, driver })
    }

    fn take_idle(&self) -> Option<Sender> {
        let mut idle = self.idle.lock().unwrap_or_else(|e| e.into_inner());
        while let Some(sender) = idle.pop() {
            if sender.requests.is_ready() {
                return Some(sender);
            }
        }
        None
    }

    fn return_when_ready(&self, mut sender: Sender, permit: OwnedSemaphorePermit) {
        let idle = self.idle.clone();
        let max_idle = self.max_idle;
        let deadline = tokio::time::Instant::now() + self.body_timeout;
        let closed = self.closed.clone();
        tokio::spawn(async move {
            // HTTP/1 keeps the connection busy until the response body has drained.
            let _permit = permit;
            tokio::select! {
                _ = closed.cancelled() => {}
                ready = sender.requests.ready() => {
                    if ready.is_ok() && !closed.is_cancelled() {
                        let mut pool = idle.lock().unwrap_or_else(|e| e.into_inner());
                        if pool.len() < max_idle {
                            pool.push(sender);
                        }
                    }
                }
                _ = tokio::time::sleep_until(deadline) => {
                    // Dropping SendRequest alone leaves a stalled Incoming body alive.
                    sender.driver.abort();
                    let _ = sender.driver.await;
                }
            }
        });
    }

    fn normalize(&self, mut request: BollardRequest) -> Result<BollardRequest, BollardError> {
        *request.uri_mut() = request
            .uri()
            .path_and_query()
            .cloned()
            .unwrap_or_else(|| hyper::http::uri::PathAndQuery::from_static("/"))
            .into();
        let host = HeaderValue::from_str(self.connector.authority()).map_err(std::io::Error::other)?;
        request.headers_mut().insert(HOST, host);
        Ok(request)
    }
}

#[async_trait]
impl<C: DockerConnector> DockerTransport for HttpTransport<C> {
    async fn send_pooled(&self, request: BollardRequest) -> DockerResponse {
        let request = self.normalize(request)?;
        let permit = tokio::select! {
            biased;
            _ = self.closed.cancelled() => {
                return Err(std::io::Error::other(AppError::unavailable("docker.request_failed").retryable(true)).into());
            }
            permit = self.permits.clone().acquire_owned() => {
                permit.map_err(|_| std::io::Error::other(AppError::unavailable("docker.request_failed").retryable(true)))?
            }
        };
        let mut sender = match self.take_idle() {
            Some(sender) => sender,
            None => self.sender().await?,
        };
        if self.closed.is_cancelled() {
            return Err(std::io::Error::other(AppError::unavailable("docker.request_failed").retryable(true)).into());
        }
        let response = sender.requests.send_request(request).await?;
        self.return_when_ready(sender, permit);
        Ok(response)
    }

    async fn send_dedicated(&self, request: BollardRequest) -> DockerResponse {
        self.sender()
            .await?
            .requests
            .send_request(self.normalize(request)?)
            .await
            .map_err(Into::into)
    }

    async fn open_hijack_json(&self, method: Method, path: &str, body: &Value) -> AppResult<DockerHijackConnection> {
        hijack::open_with_host(self.connect().await?, method, path, body, self.connector.authority()).await
    }

    fn invalidate(&self) {
        self.closed.cancel();
        self.idle.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}
