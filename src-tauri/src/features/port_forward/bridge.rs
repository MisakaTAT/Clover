use std::io::{self, ErrorKind};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use log::error;
use std::pin::Pin;
use std::task::{Context, Poll};

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpListener as TokioTcpListener;
use tokio::net::TcpStream as TokioTcpStream;
use tokio::sync::watch;
use tokio::task::JoinSet;

use crate::config::timeouts::PORT_FORWARD_ACCEPT_RETRY_DELAY;
use crate::error::AppError;
use crate::features::port_forward::types::PortForwardError;
use crate::{features::environments::types::Environment, ssh::SshPool};

pub(super) struct BridgeShared {
    pub(super) pool: Arc<SshPool>,
    pub(super) environment: Arc<Environment>,
    pub(super) remote_host: String,
    pub(super) remote_port: u16,
    pub(super) last_error: Arc<Mutex<Option<PortForwardError>>>,
    pub(super) tx_bytes: Arc<AtomicU64>,
    pub(super) rx_bytes: Arc<AtomicU64>,
    pub(super) stop_rx: watch::Receiver<bool>,
}

struct LocalStream<'a, T> {
    inner: T,
    read_counter: &'a AtomicU64,
    write_counter: &'a AtomicU64,
    client_closed: bool,
}

impl<T> LocalStream<'_, T> {
    // copy_bidirectional returns a single error for both streams. Record its
    // origin here, since the SSH channel can also return BrokenPipe.
    fn observe<R>(&mut self, result: Poll<io::Result<R>>) -> Poll<io::Result<R>> {
        if let Poll::Ready(Err(error)) = &result {
            self.client_closed = matches!(
                error.kind(),
                ErrorKind::BrokenPipe | ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted
            );
        }
        result
    }
}

impl<T: AsyncRead + Unpin> AsyncRead for LocalStream<'_, T> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        match Pin::new(&mut self.inner).poll_read(cx, buf) {
            Poll::Ready(Ok(())) => {
                self.read_counter
                    .fetch_add((buf.filled().len() - before) as u64, Ordering::Relaxed);
                Poll::Ready(Ok(()))
            }
            result => self.observe(result),
        }
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for LocalStream<'_, T> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        match Pin::new(&mut self.inner).poll_write(cx, buf) {
            Poll::Ready(Ok(written)) => {
                self.write_counter.fetch_add(written as u64, Ordering::Relaxed);
                Poll::Ready(Ok(written))
            }
            result => self.observe(result),
        }
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        let result = Pin::new(&mut self.inner).poll_flush(cx);
        self.observe(result)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        let result = Pin::new(&mut self.inner).poll_shutdown(cx);
        self.observe(result)
    }
}

#[derive(Debug, PartialEq, Eq)]
enum TransferEnd {
    Complete,
    ClientClosed,
}

async fn relay(
    local: impl AsyncRead + AsyncWrite + Unpin,
    mut remote: impl AsyncRead + AsyncWrite + Unpin,
    tx_bytes: &AtomicU64,
    rx_bytes: &AtomicU64,
) -> Result<TransferEnd, AppError> {
    let mut local = LocalStream {
        inner: local,
        read_counter: tx_bytes,
        write_counter: rx_bytes,
        client_closed: false,
    };
    match tokio::io::copy_bidirectional(&mut local, &mut remote).await {
        Ok(_) => Ok(TransferEnd::Complete),
        Err(error) if local.client_closed => {
            log::debug!(target: "clover_lib::features::port_forward", "local client disconnected: {error}");
            Ok(TransferEnd::ClientClosed)
        }
        Err(error) => Err(AppError::internal("port_forward.transfer_failed").with_source(error)),
    }
}

pub(super) fn error_message(error: &AppError) -> String {
    error.detail.clone().unwrap_or_else(|| error.code.clone())
}

async fn bridge_once(local_stream: TokioTcpStream, shared: Arc<BridgeShared>) {
    let mut stop_rx = shared.stop_rx.clone();
    if let Err(error) = local_stream.set_nodelay(true) {
        log::warn!("setting TCP_NODELAY on local stream failed: {error}");
    }
    let transfer = async {
        let channel = shared
            .pool
            .open_direct_tcpip(&shared.environment, &shared.remote_host, shared.remote_port)
            .await
            .map_err(|e| {
                if e.code == "docker.tcp_open_failed" {
                    AppError::unavailable("port_forward.remote_unreachable").with_source(e)
                } else {
                    e
                }
            })?;

        relay(local_stream, channel.into_stream(), &shared.tx_bytes, &shared.rx_bytes).await
    };
    let result = tokio::select! {
        result = transfer => result,
        _ = stop_rx.changed() => return,
    };

    let failure = match result {
        Ok(TransferEnd::Complete) => None,
        // A cancelled request should neither flag the rule nor clear an
        // unrelated error reported by another connection.
        Ok(TransferEnd::ClientClosed) => return,
        Err(e) => {
            error!(
                target: "clover_lib::features::port_forward",
                "port forward bridge failed; env_id={} remote_host={} remote_port={} code={} detail={:?}",
                shared.environment.id,
                shared.remote_host,
                shared.remote_port,
                e.code,
                e.detail
            );
            Some(PortForwardError::now(e))
        }
    };
    *shared.last_error.lock().unwrap_or_else(|e| e.into_inner()) = failure;
}

pub(super) async fn accept_loop(listener: Arc<TokioTcpListener>, shared: Arc<BridgeShared>) {
    let mut stop_rx = shared.stop_rx.clone();
    const MAX_ACTIVE_BRIDGES: usize = 64;
    let mut bridges = JoinSet::new();
    loop {
        tokio::select! {
            Some(_) = bridges.join_next(), if !bridges.is_empty() => {}
            changed = stop_rx.changed() => {
                if changed.is_err() || *stop_rx.borrow() {
                    break;
                }
            }
            // Leave excess connections in the bounded OS backlog until a bridge exits.
            accepted = listener.accept(), if bridges.len() < MAX_ACTIVE_BRIDGES => match accepted {
                Ok((stream, _addr)) => {
                    bridges.spawn(bridge_once(stream, shared.clone()));
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                Err(_) => {
                    tokio::time::sleep(PORT_FORWARD_ACCEPT_RETRY_DELAY).await;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use tokio::io::{AsyncReadExt, AsyncWriteExt, duplex};

    #[tokio::test]
    async fn local_disconnect_while_reply_is_in_flight_is_not_a_rule_failure() {
        let (client, local) = duplex(64);
        let (remote, mut service) = duplex(64);
        service.write_all(b"response").await.unwrap();
        drop(client);
        drop(service);
        let result = relay(local, remote, &AtomicU64::new(0), &AtomicU64::new(0)).await;
        assert_eq!(result.unwrap(), TransferEnd::ClientClosed);
    }

    #[tokio::test]
    async fn broken_pipe_on_the_remote_stream_still_reports_a_failure() {
        let (mut client, local) = duplex(64);
        let (remote, service) = duplex(64);
        client.write_all(b"request").await.unwrap();
        drop(service);
        drop(client);
        let error = relay(local, remote, &AtomicU64::new(0), &AtomicU64::new(0))
            .await
            .unwrap_err();
        assert_eq!(error.code, "port_forward.transfer_failed");
    }

    #[test]
    fn only_expected_local_disconnects_are_ignored() {
        for (kind, closed) in [
            (ErrorKind::ConnectionReset, true),
            (ErrorKind::ConnectionAborted, true),
            (ErrorKind::BrokenPipe, true),
            (ErrorKind::TimedOut, false),
            (ErrorKind::PermissionDenied, false),
        ] {
            let mut stream = LocalStream {
                inner: (),
                read_counter: &AtomicU64::new(0),
                write_counter: &AtomicU64::new(0),
                client_closed: false,
            };
            let result = stream.observe::<()>(Poll::Ready(Err(kind.into())));
            assert!(matches!(result, Poll::Ready(Err(_))));
            assert_eq!(stream.client_closed, closed);
        }
    }

    #[tokio::test]
    async fn local_half_close_still_allows_the_response_and_counts_both_directions() {
        let (mut client, local) = duplex(64);
        let (remote, mut service) = duplex(64);
        let tx = AtomicU64::new(0);
        let rx = AtomicU64::new(0);
        let (result, ()) = tokio::join!(relay(local, remote, &tx, &rx), async {
            client.write_all(b"request").await.unwrap();
            client.shutdown().await.unwrap();
            let mut buf = Vec::new();
            service.read_to_end(&mut buf).await.unwrap();
            assert_eq!(buf, b"request");
            service.write_all(b"response").await.unwrap();
            service.shutdown().await.unwrap();
            buf.clear();
            client.read_to_end(&mut buf).await.unwrap();
            assert_eq!(buf, b"response");
        });
        assert_eq!(result.unwrap(), TransferEnd::Complete);
        assert_eq!(tx.load(Ordering::Relaxed), 7);
        assert_eq!(rx.load(Ordering::Relaxed), 8);
    }

    #[test]
    fn error_message_prefers_detail_then_code() {
        assert_eq!(
            error_message(&AppError::internal("port_forward.read_failed")),
            "port_forward.read_failed"
        );
        assert_eq!(
            error_message(&AppError::internal("port_forward.read_failed").with_detail("broken pipe")),
            "broken pipe"
        );
    }
}
