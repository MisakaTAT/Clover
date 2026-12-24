use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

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
use tokio::sync::{Mutex, MutexGuard};
use tokio_util::sync::CancellationToken;

use super::{BoxedHijackIo, DockerHijackConnection, DockerResponse, DockerTransport, hijack};
use crate::{AppError, AppResult};

// Bollard exports its request alias but keeps BodyType private.
type Body = Either<Full<Bytes>, StreamBody<Pin<Box<dyn Stream<Item = std::io::Result<Frame<Bytes>>> + Send>>>>;
type Sender = http1::SendRequest<Body>;

/// SSH can supply a direct channel here and reuse all three HTTP paths.
#[async_trait]
pub trait DockerConnector: Send + Sync {
    async fn connect(&self) -> AppResult<BoxedHijackIo>;
    fn authority(&self) -> &str {
        "localhost"
    }
}

pub struct HttpTransport<C> {
    connector: C,
    slots: [Mutex<Option<Sender>>; 3],
    next: AtomicUsize,
    closed: CancellationToken,
}

impl<C: DockerConnector> HttpTransport<C> {
    pub fn from_connector(connector: C) -> Self {
        Self {
            connector,
            slots: Default::default(),
            next: AtomicUsize::new(0),
            closed: CancellationToken::new(),
        }
    }

    async fn connect(&self) -> AppResult<BoxedHijackIo> {
        tokio::select! {
            biased;
            _ = self.closed.cancelled() => Err(AppError::unavailable("docker.request_failed").retryable(true)),
            result = tokio::time::timeout(Duration::from_secs(10), self.connector.connect()) =>
                result.map_err(|_| AppError::timeout("docker.request_timeout").retryable(true))?,
        }
    }

    async fn sender(&self) -> Result<Sender, BollardError> {
        let io = self.connect().await.map_err(std::io::Error::other)?;
        let (sender, connection) = http1::handshake(TokioIo::new(io)).await?;
        let closed = self.closed.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = closed.cancelled() => {},
                result = connection => if let Err(e) = result { log::debug!("Docker HTTP connection closed: {e}"); }
            }
        });
        Ok(sender)
    }

    async fn ready_slot(&self, index: usize) -> MutexGuard<'_, Option<Sender>> {
        let mut slot = self.slots[index % self.slots.len()].lock().await;
        // Keep the sender in the pool if a different slot wins while this body drains.
        if let Some(sender) = slot.as_mut()
            && sender.ready().await.is_err()
        {
            *slot = None;
        }
        slot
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
        let index = self.next.fetch_add(1, Ordering::Relaxed) % self.slots.len();
        // Rotate the first choice, but wait for any ready connection before dispatch.
        let mut slot = tokio::select! {
            biased;
            slot = self.ready_slot(index) => slot,
            slot = self.ready_slot(index + 1) => slot,
            slot = self.ready_slot(index + 2) => slot,
        };
        let mut sender = match slot.take() {
            Some(sender) => sender,
            None => self.sender().await?,
        };
        if self.closed.is_cancelled() {
            return Err(std::io::Error::other(AppError::unavailable("docker.request_failed").retryable(true)).into());
        }
        let response = sender.send_request(request).await?;
        *slot = Some(sender);
        Ok(response)
    }

    async fn send_dedicated(&self, request: BollardRequest) -> DockerResponse {
        self.sender()
            .await?
            .send_request(self.normalize(request)?)
            .await
            .map_err(Into::into)
    }

    async fn open_hijack_json(&self, method: Method, path: &str, body: &Value) -> AppResult<DockerHijackConnection> {
        hijack::open_with_host(self.connect().await?, method, path, body, self.connector.authority()).await
    }

    fn invalidate(&self) {
        self.closed.cancel();
    }
}
