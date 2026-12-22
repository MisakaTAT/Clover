use russh::{Channel, ChannelMsg, client};

use crate::{
    AppError, AppResult,
    transport::executor::{ChunkCallback, ExecOutput, OutputBuffer},
};

pub(super) async fn run(
    mut channel: Channel<client::Msg>,
    cmd: &str,
    stdin: &[u8],
    mut on_chunk: ChunkCallback<'_>,
) -> AppResult<ExecOutput> {
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| AppError::unavailable("ssh.exec_failed").with_source(e))?;
    if !stdin.is_empty() {
        channel
            .data(stdin)
            .await
            .map_err(|e| AppError::unavailable("ssh.stdin_write_failed").with_source(e))?;
    }
    channel
        .eof()
        .await
        .map_err(|e| AppError::unavailable("ssh.stdin_close_failed").with_source(e))?;
    let mut out = OutputBuffer::default();
    let mut err = OutputBuffer::default();
    let mut code = None;
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { data } => out.push(&data, &mut on_chunk),
            ChannelMsg::ExtendedData { data, .. } => err.push(&data, &mut on_chunk),
            ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
            ChannelMsg::ExitSignal { error_message, .. } => {
                err.push(error_message.as_bytes(), &mut on_chunk);
                code = Some(-1);
            }
            ChannelMsg::Failure => return Err(AppError::unavailable("ssh.exec_failed")),
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    Ok(ExecOutput {
        stdout: out.finish(&mut on_chunk),
        stderr: err.finish(&mut on_chunk),
        exit_code: code.ok_or_else(|| AppError::unavailable("ssh.disconnected"))?,
    })
}
