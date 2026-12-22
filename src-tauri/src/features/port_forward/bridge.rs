use std::io::{self, ErrorKind};
use std::net::TcpStream;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use log::error;
use std::pin::Pin;
use std::task::{Context, Poll};

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpListener as TokioTcpListener;
use tokio::net::TcpStream as TokioTcpStream;
use tokio::sync::Semaphore;
use tokio::sync::watch;
use tokio::task::JoinSet;

use crate::config::timeouts::PORT_FORWARD_ACCEPT_RETRY_DELAY;
use crate::error::AppError;
use crate::features::port_forward::types::PortForwardError;
use crate::{features::environments::types::Environment, ssh::SshPool};

pub(super) struct PortForwardBridgeArgs {
    pub(super) local_stream: TcpStream,
    pub(super) pool: Arc<SshPool>,
    pub(super) environment: Arc<Environment>,
    pub(super) remote_host: Arc<str>,
    pub(super) remote_port: u16,
    pub(super) last_error: Arc<Mutex<Option<PortForwardError>>>,
    pub(super) tx_bytes: Arc<AtomicU64>,
    pub(super) rx_bytes: Arc<AtomicU64>,
    pub(super) stop_rx: watch::Receiver<bool>,
}

pub(super) struct PortForwardAcceptArgs {
    pub(super) listener: Arc<TokioTcpListener>,
    pub(super) pool: Arc<SshPool>,
    pub(super) environment: Arc<Environment>,
    pub(super) remote_host: Arc<str>,
    pub(super) remote_port: u16,
    pub(super) stop_rx: watch::Receiver<bool>,
    pub(super) last_error: Arc<Mutex<Option<PortForwardError>>>,
    pub(super) tx_bytes: Arc<AtomicU64>,
    pub(super) rx_bytes: Arc<AtomicU64>,
}

struct LocalStream<T> {
    inner: T,
    read_counter: Arc<AtomicU64>,
    write_counter: Arc<AtomicU64>,
    client_closed: bool,
}

impl<T> LocalStream<T> {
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

impl<T: AsyncRead + Unpin> AsyncRead for LocalStream<T> {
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

impl<T: AsyncWrite + Unpin> AsyncWrite for LocalStream<T> {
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
    tx_bytes: Arc<AtomicU64>,
    rx_bytes: Arc<AtomicU64>,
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

pub(super) async fn bridge_once(args: PortForwardBridgeArgs) {
    let PortForwardBridgeArgs {
        local_stream,
        pool,
        environment,
        remote_host,
        remote_port,
        last_error,
        tx_bytes,
        rx_bytes,
        mut stop_rx,
    } = args;

    let _ = local_stream.set_nodelay(true);
    let log_env_id = environment.id.clone();
    let log_remote_host = remote_host.to_string();

    let transfer = async move {
        let channel = pool
            .open_direct_tcpip(&environment, remote_host.as_ref(), remote_port)
            .await
            .map_err(|e| {
                if e.code == "docker.tcp_open_failed" {
                    AppError::unavailable("port_forward.remote_unreachable").with_source(e)
                } else {
                    e
                }
            })?;

        local_stream
            .set_nonblocking(true)
            .map_err(|e| AppError::internal("port_forward.local_socket_config_failed").with_source(e))?;
        let local_stream = TokioTcpStream::from_std(local_stream)
            .map_err(|e| AppError::internal("port_forward.local_socket_takeover_failed").with_source(e))?;
        relay(local_stream, channel.into_stream(), tx_bytes, rx_bytes).await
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
                log_env_id,
                log_remote_host,
                remote_port,
                e.code,
                e.detail
            );
            Some(PortForwardError::now(e))
        }
    };
    if let Ok(mut last_error_guard) = last_error.lock() {
        *last_error_guard = failure;
    }
}

pub(super) async fn accept_loop(args: PortForwardAcceptArgs) {
    let PortForwardAcceptArgs {
        listener,
        pool,
        environment,
        remote_host,
        remote_port,
        mut stop_rx,
        last_error,
        tx_bytes,
        rx_bytes,
    } = args;

    const MAX_ACTIVE_BRIDGES: usize = 64;
    let permits = Arc::new(Semaphore::new(MAX_ACTIVE_BRIDGES));
    let mut bridges = JoinSet::new();
    loop {
        tokio::select! {
            Some(_) = bridges.join_next(), if !bridges.is_empty() => {}
            changed = stop_rx.changed() => {
                if changed.is_err() || *stop_rx.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => match accepted {
                Ok((stream, _addr)) => {
                    let stream = match stream.into_std() {
                        Ok(stream) => stream,
                        Err(_) => continue,
                    };
                    let pool=pool.clone();let cfg = environment.clone();
                    let rh = remote_host.clone();
                    let le = last_error.clone();
                    let tx = tx_bytes.clone();
                    let rx = rx_bytes.clone();
                    let rp = remote_port;
                    let stop_rx = stop_rx.clone();
                    let permits = Arc::clone(&permits);
                    bridges.spawn(async move {
                        let Ok(_permit) = permits.acquire_owned().await else {
                            return;
                        };
                        bridge_once(PortForwardBridgeArgs {
                            local_stream: stream,
                            pool,environment: cfg,
                            remote_host: rh,
                            remote_port: rp,
                            last_error: le,
                            tx_bytes: tx,
                            rx_bytes: rx,
                            stop_rx,
                        })
                        .await;
                    });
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
        let result = relay(local, remote, Default::default(), Default::default()).await;
        assert_eq!(result.unwrap(), TransferEnd::ClientClosed);
    }

    #[tokio::test]
    async fn broken_pipe_on_the_remote_stream_still_reports_a_failure() {
        let (mut client, local) = duplex(64);
        let (remote, service) = duplex(64);
        client.write_all(b"request").await.unwrap();
        drop(service);
        drop(client);
        let error = relay(local, remote, Default::default(), Default::default())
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
                read_counter: Default::default(),
                write_counter: Default::default(),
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
        let tx = Arc::new(AtomicU64::new(0));
        let rx = Arc::new(AtomicU64::new(0));
        let (result, ()) = tokio::join!(relay(local, remote, tx.clone(), rx.clone()), async {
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
