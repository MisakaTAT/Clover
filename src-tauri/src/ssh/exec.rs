use russh::{Channel, ChannelMsg, client};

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
            .map_err(|_| AppError::unavailable("ssh.stdin_write_failed"))?;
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
    let unknown = || AppError::unavailable("stack.cancel_unconfirmed");
    let mut deadline = tokio::time::Instant::now();
    loop {
        let msg = tokio::select! {
            biased;
            _ = crate::transport::executor::stopped(&mut stop), if !cancelling && code.is_none() => {
                cancelling = true;
                deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);
                tokio::time::timeout_at(deadline, channel.signal(russh::Sig::TERM))
                    .await
                    .map_err(|_| unknown())?
                    .map_err(|_| unknown())?;
                continue;
            },
            _ = tokio::time::sleep_until(deadline), if cancelling => return Err(unknown()),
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
            ChannelMsg::Failure if cancelling => return Err(unknown()),
            ChannelMsg::Failure => return Err(AppError::unavailable("ssh.exec_failed")),
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    if cancelling && code.is_none() {
        return Err(unknown());
    }
    if cancelling && code != Some(0) {
        return Err(AppError::conflict("stack.cancelled"));
    }
    Ok(ExecOutput {
        stdout: out.finish(&mut on_chunk)?,
        stderr: err.finish(&mut on_chunk)?,
        exit_code: code.ok_or_else(|| AppError::unavailable("ssh.disconnected"))?,
    })
}
