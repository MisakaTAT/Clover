use std::io::ErrorKind;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

use std::pin::Pin;
use std::task::{Context, Poll};

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpListener as TokioTcpListener;
use tokio::net::TcpStream as TokioTcpStream;
use tokio::task::JoinSet;

use super::types::ForwardTarget;
use crate::config::timeouts::{PORT_FORWARD_ACCEPT_RETRY_DELAY, PORT_FORWARD_OPEN_TIMEOUT};
use crate::error::{AppError, AppResult};
use crate::{features::environments::types::Environment, ssh::SshPool};

pub(super) struct BridgeShared {
    pub(super) pool: Arc<SshPool>,
    pub(super) environment: Arc<Environment>,
    pub(super) target: Arc<RwLock<ForwardTarget>>,
    pub(super) active_connections: Arc<AtomicU32>,
    pub(super) tx_bytes: Arc<AtomicU64>,
    pub(super) rx_bytes: Arc<AtomicU64>,
}

struct LocalStream<'a, T> {
    inner: T,
    read_counter: &'a AtomicU64,
    write_counter: &'a AtomicU64,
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
            result => result,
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
            result => result,
        }
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

async fn relay(
    local: impl AsyncRead + AsyncWrite + Unpin,
    mut remote: impl AsyncRead + AsyncWrite + Unpin,
    tx_bytes: &AtomicU64,
    rx_bytes: &AtomicU64,
) {
    let mut local = LocalStream {
        inner: local,
        read_counter: tx_bytes,
        write_counter: rx_bytes,
    };
    if let Err(error) = tokio::io::copy_bidirectional(&mut local, &mut remote).await {
        log::debug!("forwarded connection closed: {error}");
    }
}

struct ActiveConnection<'a>(&'a AtomicU32);

impl Drop for ActiveConnection<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

impl BridgeShared {
    pub(super) async fn open(&self, target: &ForwardTarget) -> AppResult<russh::Channel<russh::client::Msg>> {
        self.pool
            .open_direct_tcpip(&self.environment, &target.host, target.port)
            .await
            .map_err(|error| {
                if error.code == "docker.tcp_open_failed" {
                    AppError::unavailable("port_forward.remote_unreachable")
                        .with_source(error)
                        .retryable(true)
                } else {
                    error
                }
            })
    }
}

// Report at channel open, since a successful relay may remain active indefinitely.
fn report_open<T>(
    opened: AppResult<T>,
    target_error: &tokio::sync::watch::Sender<Option<AppError>>,
) -> AppResult<Option<T>> {
    match opened {
        Ok(channel) => {
            target_error.send_if_modified(|last| last.take().is_some());
            Ok(Some(channel))
        }
        Err(error) if error.code == "port_forward.remote_unreachable" => {
            log::warn!("port forward connection could not reach target: {error}");
            let _ = target_error.send(Some(error));
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

pub(super) async fn bridge_once(
    local_stream: TokioTcpStream,
    shared: Arc<BridgeShared>,
    target_error: tokio::sync::watch::Sender<Option<AppError>>,
) -> AppResult<()> {
    if let Err(error) = local_stream.set_nodelay(true) {
        log::warn!("setting TCP_NODELAY on local stream failed: {error}");
    }
    let target = shared.target.read().unwrap_or_else(|e| e.into_inner()).clone();
    // Limit channel establishment only. An established relay can stay idle indefinitely.
    let opened = tokio::time::timeout(PORT_FORWARD_OPEN_TIMEOUT, shared.open(&target))
        .await
        .unwrap_or_else(|_| Err(AppError::timeout("port_forward.remote_unreachable").retryable(true)));
    let Some(channel) = report_open(opened, &target_error)? else {
        return Ok(());
    };
    shared.active_connections.fetch_add(1, Ordering::Relaxed);
    let _connection = ActiveConnection(&shared.active_connections);
    relay(local_stream, channel.into_stream(), &shared.tx_bytes, &shared.rx_bytes).await;
    Ok(())
}

// Each listening period owns its tasks. Dropping the set aborts old bridges
// before the supervisor reconnects and discards any late open failures.
pub(super) async fn accept_loop<F>(listener: &TokioTcpListener, bridge: impl Fn(TokioTcpStream) -> F) -> AppError
where
    F: Future<Output = AppResult<()>> + Send + 'static,
{
    let mut bridges: JoinSet<AppResult<()>> = JoinSet::new();
    const MAX_ACTIVE_BRIDGES: usize = 64;
    loop {
        tokio::select! {
            Some(result) = bridges.join_next(), if !bridges.is_empty() => {
                match result {
                    Ok(Ok(())) => {},
                    Ok(Err(error)) => return error,
                    Err(error) => log::warn!("port forward connection task failed: {error}"),
                }
            }
            accepted = listener.accept(), if bridges.len() < MAX_ACTIVE_BRIDGES => match accepted {
                Ok((stream, _addr)) => {
                    bridges.spawn(bridge(stream));
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {
                    tokio::time::sleep(PORT_FORWARD_ACCEPT_RETRY_DELAY).await;
                }
                Err(e) => return AppError::unavailable("port_forward.accept_failed").with_source(e).retryable(false),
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
        let rx = AtomicU64::new(0);
        relay(local, remote, &AtomicU64::new(0), &rx).await;
        assert_eq!(rx.load(Ordering::Relaxed), 0);
    }

    #[tokio::test]
    async fn remote_disconnect_only_ends_the_established_connection() {
        let (mut client, local) = duplex(64);
        let (remote, service) = duplex(64);
        client.write_all(b"request").await.unwrap();
        drop(service);
        drop(client);
        let tx = AtomicU64::new(0);
        relay(local, remote, &tx, &AtomicU64::new(0)).await;
        assert_eq!(tx.load(Ordering::Relaxed), 7);
    }

    #[tokio::test]
    async fn target_timeout_leaves_existing_and_future_bridges_usable() {
        let listener = TokioTcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let mut old = TokioTcpStream::connect(address).await.unwrap();
        let mut failing = TokioTcpStream::connect(address).await.unwrap();
        let failed_peer = failing.local_addr().unwrap();
        let (target_error, mut errors) = tokio::sync::watch::channel(None);
        let server = accept_loop(&listener, |mut stream| {
            let opened = if stream.peer_addr().unwrap() == failed_peer {
                Err(AppError::timeout("port_forward.remote_unreachable"))
            } else {
                Ok(())
            };
            let result = report_open(opened, &target_error);
            async move {
                if result?.is_none() {
                    return Ok(());
                }
                let byte = stream.read_u8().await?;
                stream.write_u8(byte).await?;
                Ok(())
            }
        });
        let client = async {
            assert_eq!(failing.read(&mut [0]).await.unwrap(), 0);
            assert_eq!(
                errors.borrow_and_update().as_ref().unwrap().code,
                "port_forward.remote_unreachable"
            );
            old.write_u8(42).await.unwrap();
            assert_eq!(old.read_u8().await.unwrap(), 42);
            let mut next = TokioTcpStream::connect(address).await.unwrap();
            errors.changed().await.unwrap();
            assert!(errors.borrow().is_none());
            next.write_u8(7).await.unwrap();
            assert_eq!(next.read_u8().await.unwrap(), 7);
        };
        tokio::select! {
            error = server => panic!("listener stopped: {error}"),
            result = tokio::time::timeout(std::time::Duration::from_secs(3), client) => result.unwrap(),
        }
    }

    #[tokio::test]
    async fn ssh_failure_cancels_old_connections_before_the_next_accept_loop() {
        let listener = TokioTcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let mut old = TokioTcpStream::connect(address).await.unwrap();
        let old_address = old.local_addr().unwrap();
        let _next = TokioTcpStream::connect(address).await.unwrap();
        let error = accept_loop(&listener, |mut stream| async move {
            if stream.peer_addr().unwrap() == old_address {
                stream.read_u8().await?;
                return Ok(());
            }
            Err(AppError::unavailable("ssh.disconnected").retryable(true))
        })
        .await;
        assert_eq!(error.code, "ssh.disconnected");
        assert!(error.retryable);
        let eof = tokio::time::timeout(std::time::Duration::from_secs(1), old.read_u8())
            .await
            .unwrap();
        assert_eq!(eof.unwrap_err().kind(), ErrorKind::UnexpectedEof);
    }

    #[tokio::test]
    async fn local_half_close_still_allows_the_response_and_counts_both_directions() {
        let (mut client, local) = duplex(64);
        let (remote, mut service) = duplex(64);
        let tx = AtomicU64::new(0);
        let rx = AtomicU64::new(0);
        tokio::join!(relay(local, remote, &tx, &rx), async {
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
        assert_eq!(tx.load(Ordering::Relaxed), 7);
        assert_eq!(rx.load(Ordering::Relaxed), 8);
    }
}
