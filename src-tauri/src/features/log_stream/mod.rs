pub(crate) mod commands;
use crate::AppState;
use crate::events::LogFrame;
use crate::{
    AppError, AppResult,
    features::containers::types::{ContainerLogLine, ContainerLogSnapshot, ContainerLogsQuery},
};
use bollard::container::LogOutput;
use bollard::query_parameters::LogsOptions;
use futures_util::StreamExt;
use log::{error, info, warn};
use std::{collections::VecDeque, sync::Arc};
use tauri::ipc::Channel;
use tokio::sync::watch;

use crate::features::support::start_managed_stream;
use crate::utils::output::TextOutputBuffer;

const LOG_CHUNK_BYTES: usize = 8 * 1024;
const LOG_FLUSH_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);
const MAX_LOG_BYTES: usize = 2 * 1024 * 1024;
const MAX_LOG_LINES: usize = 10_000;

async fn run_log_stream_task(
    env_id: String,
    stream_id: String,
    container_id: String,
    options: LogsOptions,
    mut stop_rx: watch::Receiver<bool>,
    env: Arc<crate::transport::EnvironmentContext>,
    output: Channel<LogFrame>,
) {
    let docker = match env.docker.docker_streaming().await {
        Ok(docker) => docker,
        Err(error) => {
            error!(
                "log stream client open failed; stream_id={} env_id={} container_id={} code={}",
                stream_id, env_id, container_id, error.code
            );
            let _ = output.send(LogFrame::Data {
                stream: "stderr".into(),
                chunk: format!("\x1b[31m{}\x1b[0m\r\n", error),
            });
            let _ = output.send(LogFrame::Done);
            return;
        }
    };
    let mut stream = docker.logs(&container_id, Some(options));

    // Follow streams run indefinitely. The viewer bounds retained history.
    let mut output_buffer = TextOutputBuffer::new(LOG_CHUNK_BYTES);

    let mut channel = "stdout";
    let emit = |stream: &str, chunks: Vec<String>| {
        for chunk in chunks {
            let _ = output.send(LogFrame::Data {
                stream: stream.to_owned(),
                chunk,
            });
        }
    };
    // Flush short lines even when a follow stream stays open and quiet.
    let mut flush = tokio::time::interval(LOG_FLUSH_INTERVAL);
    flush.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = stop_rx.changed() => break,
            _ = flush.tick() => emit(channel, output_buffer.finish()),
            item = stream.next() => match item {
                Some(Ok(log)) => {
                    let (source, message) = decode(log);
                    if source != channel {
                        emit(channel, output_buffer.finish());
                        channel = source;
                    }
                    emit(channel, output_buffer.push(&message));
                }
                None => break,
                Some(Err(error)) => {
                    let error = AppError::from(error);
                    warn!("log stream interrupted; stream_id={stream_id} code={}", error.code);
                    emit(channel, output_buffer.finish());
                    channel = "stderr";
                    emit(channel, output_buffer.push(&format!("\x1b[31m{error}\x1b[0m\r\n")));
                    break;
                }
            }
        }
    }
    emit(channel, output_buffer.finish());
    let _ = output.send(LogFrame::Done);
}

pub async fn start_log_stream_filtered(
    ctx: &AppState,
    env_id: String,
    container_id: String,
    query: ContainerLogsQuery,
    output: Channel<LogFrame>,
) -> AppResult<String> {
    let options = log_options(query, true)?;
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    let env = ctx.environment_context(&env_id).await?;
    let stream_id = uuid::Uuid::new_v4().to_string();
    let (stop_tx, stop_rx) = watch::channel(false);
    info!(
        "starting log stream; stream_id={} env_id={} container_id={} tail={} timestamps={}",
        stream_id, env_id, container_id, options.tail, options.timestamps
    );

    Ok(start_managed_stream(
        ctx,
        env_id.clone(),
        stream_id.clone(),
        stop_tx,
        run_log_stream_task(env_id, stream_id, container_id, options, stop_rx, env, output),
    ))
}

pub fn stop_log_stream(ctx: &AppState, stream_id: &str) {
    if ctx.runtime.stop_stream(stream_id) {
        info!("stopping log stream; stream_id={}", stream_id);
    }
}

fn log_options(q: ContainerLogsQuery, follow: bool) -> AppResult<LogsOptions> {
    let invalid = || AppError::validation("container.invalid_logs_query");
    let time = |v: Option<i64>| i32::try_from(v.unwrap_or_default()).map_err(|_| invalid());
    if (!q.stdout && !q.stderr) || matches!((q.since,q.until),(Some(a),Some(b)) if a>b) {
        return Err(invalid());
    }
    Ok(LogsOptions {
        follow,
        stdout: q.stdout,
        stderr: q.stderr,
        since: time(q.since)?,
        until: time(q.until)?,
        timestamps: q.timestamps,
        tail: q.tail.min(MAX_LOG_LINES as u32).to_string(),
    })
}

fn decode(log: LogOutput) -> (&'static str, String) {
    let stream = if matches!(log, LogOutput::StdErr { .. }) {
        "stderr"
    } else {
        "stdout"
    };
    (stream, String::from_utf8_lossy(log.as_ref()).into_owned())
}

#[derive(Default)]
struct LogTail {
    lines: VecDeque<ContainerLogLine>,
    bytes: usize,
    truncated: bool,
    // stdout and stderr frames can interleave before either line ends.
    pending: [VecDeque<u8>; 2],
    last: usize,
}

impl LogTail {
    fn push(&mut self, stream: &str, message: &str) {
        let index = usize::from(stream == "stderr");
        self.last = index;
        for part in message.split_inclusive('\n') {
            let pending = &mut self.pending[index];
            let text = part.strip_suffix('\n').unwrap_or(part);
            let excess = (pending.len() + text.len()).saturating_sub(MAX_LOG_BYTES);
            self.truncated |= excess > 0;
            pending.drain(..excess.min(pending.len()));
            pending.extend(&text.as_bytes()[text.len().saturating_sub(MAX_LOG_BYTES)..]);
            if part.ends_with('\n') {
                if pending.back() == Some(&b'\r') {
                    pending.pop_back();
                }
                self.emit(index);
            }
        }
    }

    fn emit(&mut self, index: usize) {
        let mut data = std::mem::take(&mut self.pending[index]);
        // An oversized line may have lost the first bytes of a UTF-8 character.
        while matches!(data.front(), Some(0x80..=0xbf)) {
            data.pop_front();
        }
        let line = String::from_utf8(data.into()).expect("valid UTF-8 suffix");
        self.bytes += line.len();
        self.lines.push_back(ContainerLogLine {
            stream: ["stdout", "stderr"][index].into(),
            line,
        });
        while self.bytes > MAX_LOG_BYTES || self.lines.len() > MAX_LOG_LINES {
            self.bytes -= self.lines.pop_front().unwrap().line.len();
            self.truncated = true;
        }
    }

    fn finish(mut self) -> ContainerLogSnapshot {
        for index in [1 - self.last, self.last] {
            if !self.pending[index].is_empty() {
                self.emit(index);
            }
        }
        ContainerLogSnapshot {
            lines: self.lines.into(),
            truncated: self.truncated,
        }
    }
}

pub async fn get_container_logs_structured(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
    query: ContainerLogsQuery,
) -> AppResult<ContainerLogSnapshot> {
    let truncated = query.tail > MAX_LOG_LINES as u32;
    let options = log_options(query, false)?;
    let docker = super::support::streaming_client(ctx, env_id).await?;
    let mut logs = docker.logs(container_id, Some(options));
    let mut tail = LogTail {
        truncated,
        ..Default::default()
    };
    while let Some(item) = logs.next().await {
        let (stream, message) = decode(item?);
        tail.push(stream, &message);
    }
    Ok(tail.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_latest_errors_after_long_lines_and_interleaved_frames() {
        let mut tail = LogTail::default();
        tail.push("stderr", "err");
        tail.push("stdout", &"中".repeat(MAX_LOG_BYTES / 3 + 1));
        tail.push("stdout", "\r\n");
        tail.push("stderr", "or\nlast");
        let snapshot = tail.finish();
        assert!(snapshot.truncated);
        assert_eq!(snapshot.lines.len(), 2);
        assert_eq!(snapshot.lines[0].line, "error");
        assert_eq!(snapshot.lines[1].line, "last");
        assert_eq!(snapshot.lines[1].stream, "stderr");
    }

    #[test]
    fn pending_tail_counts_toward_line_budget() {
        let mut tail = LogTail::default();
        tail.push("stdout", &"a\n".repeat(MAX_LOG_LINES));
        tail.push("stderr", "latest");
        let snapshot = tail.finish();
        assert!(snapshot.truncated);
        assert_eq!(snapshot.lines.len(), MAX_LOG_LINES);
        assert_eq!(snapshot.lines.last().unwrap().line, "latest");
    }
}
