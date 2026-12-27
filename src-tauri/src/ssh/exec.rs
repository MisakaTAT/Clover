use russh::{Channel, ChannelMsg, client};
use std::time::Duration;
use tokio::time::{Instant, timeout, timeout_at};

use crate::{
    AppError, AppResult,
    transport::executor::{ChunkCallback, ExecOutput, OutputBuffer},
};

pub(crate) async fn run(
    channel: Channel<client::Msg>,
    cmd: &str,
    stdin: &[u8],
    on_chunk: Option<ChunkCallback<'_>>,
    stop: Option<tokio::sync::watch::Receiver<bool>>,
) -> AppResult<ExecOutput> {
    if stop.as_ref().is_some_and(|rx| *rx.borrow()) {
        return Err(AppError::conflict("stack.cancelled"));
    }
    start(&channel, cmd, stdin).await?;
    collect(channel, &[], on_chunk, stop).await
}

pub(crate) async fn start(channel: &Channel<client::Msg>, cmd: &str, stdin: &[u8]) -> AppResult<()> {
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| AppError::unavailable("ssh.exec_failed").with_source(e))?;
    if !stdin.is_empty() {
        channel
            .data(stdin)
            .await
            .map_err(|error| AppError::unavailable("ssh.stdin_write_failed").with_source(error))?;
    }
    Ok(())
}

pub(crate) async fn collect(
    mut channel: Channel<client::Msg>,
    prefix: &[u8],
    mut on_chunk: Option<ChunkCallback<'_>>,
    mut stop: Option<tokio::sync::watch::Receiver<bool>>,
) -> AppResult<ExecOutput> {
    channel
        .eof()
        .await
        .map_err(|e| AppError::unavailable("ssh.stdin_close_failed").with_source(e))?;
    let mut out = OutputBuffer::default();
    out.push(prefix, &mut on_chunk);
    let mut err = OutputBuffer::default();
    let mut code = None;
    let mut cancelling = false;
    let mut deadline = Instant::now();
    loop {
        let msg = tokio::select! {
            biased;
            _ = crate::transport::executor::stopped(&mut stop), if !cancelling && code.is_none() => {
                cancelling = true;
                deadline = Instant::now() + Duration::from_secs(2);
                if !matches!(timeout_at(deadline, channel.signal(russh::Sig::TERM)).await, Ok(Ok(()))) {
                    break;
                }
                continue;
            },
            _ = tokio::time::sleep_until(deadline), if cancelling => break,
            msg = channel.wait() => match msg {
                Some(msg) => msg,
                None => break,
            },
        };
        match msg {
            ChannelMsg::Data { data } => out.push(&data, &mut on_chunk),
            ChannelMsg::ExtendedData { data, .. } => err.push(&data, &mut on_chunk),
            ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
            ChannelMsg::ExitSignal { error_message, .. } => {
                err.push(error_message.as_bytes(), &mut on_chunk);
                code = Some(-1);
            }
            ChannelMsg::Failure if cancelling => break,
            ChannelMsg::Failure => {
                return Err(
                    AppError::unavailable("ssh.exec_failed").with_detail("SSH server rejected the exec request")
                );
            }
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    if cancelling {
        // sudo may swallow TERM. Close the output pipe even if the remote command never replies.
        let _ = timeout(Duration::from_millis(250), channel.close()).await;
        match code {
            None => return Err(AppError::unavailable("stack.cancel_unconfirmed")),
            Some(0) => {}
            Some(_) => return Err(AppError::conflict("stack.cancelled")),
        }
    }
    Ok(ExecOutput {
        stdout: out.finish(&mut on_chunk)?,
        stderr: err.finish(&mut on_chunk)?,
        exit_code: code.ok_or_else(|| AppError::unavailable("ssh.disconnected"))?,
    })
}

#[cfg(test)]
#[tokio::test]
async fn closes_stream_channel_when_peer_ignores_term() {
    use russh::{keys, server};
    use tokio::sync::{oneshot, watch};

    struct Peer(Option<oneshot::Sender<Channel<server::Msg>>>);
    impl server::Handler for Peer {
        type Error = russh::Error;

        async fn auth_none(&mut self, _: &str) -> Result<server::Auth, Self::Error> {
            Ok(server::Auth::Accept)
        }

        async fn channel_open_session(
            &mut self,
            channel: Channel<server::Msg>,
            reply: server::ChannelOpenHandle,
            _: &mut server::Session,
        ) -> Result<(), Self::Error> {
            reply.accept().await;
            assert!(self.0.take().unwrap().send(channel).is_ok());
            Ok(())
        }
    }
    struct Client;
    impl client::Handler for Client {
        type Error = russh::Error;

        async fn check_server_key(&mut self, _: &keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
            Ok(true)
        }
    }

    let (socket, peer) = tokio::io::duplex(8192);
    let (tx, rx) = oneshot::channel();
    let mut config = server::Config::default();
    config
        .keys
        .push(keys::PrivateKey::random(&mut rand::rng(), keys::Algorithm::Ed25519).unwrap());
    tokio::spawn(async move {
        let session = server::run_stream(config.into(), peer, Peer(Some(tx))).await.unwrap();
        let _ = session.await;
    });
    let mut handle = client::connect_stream(Default::default(), socket, Client)
        .await
        .unwrap();
    assert!(handle.authenticate_none("test").await.unwrap().success());
    let channel = handle.channel_open_session().await.unwrap();
    let mut remote = rx.await.unwrap();
    let (_tx, stop) = watch::channel(true);
    timeout(Duration::from_secs(4), async {
        let error = collect(channel, &[], Some(Box::new(|_| {})), Some(stop))
            .await
            .unwrap_err();
        assert_eq!(error.code, "stack.cancel_unconfirmed");
        assert!(matches!(remote.wait().await, Some(ChannelMsg::Eof)));
        assert!(matches!(
            remote.wait().await,
            Some(ChannelMsg::Signal {
                signal: russh::Sig::TERM
            })
        ));
        assert!(matches!(remote.wait().await, Some(ChannelMsg::Close)));
    })
    .await
    .unwrap();
}
