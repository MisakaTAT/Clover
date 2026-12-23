pub(crate) mod commands;
use crate::AppState;
use crate::events::LogFrame;
use crate::{
    AppError, AppResult,
    features::containers::types::{ContainerLogLine, ContainerLogsQuery},
};
use bollard::container::LogOutput;
use bollard::query_parameters::LogsOptions;
use futures_util::StreamExt;
use log::{debug, error, info, warn};
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::sync::watch;

use crate::docker::client::map_bollard_error;
use crate::features::support::{start_managed_stream, stop_managed_stream};
use crate::utils::id::generate_id;
use crate::utils::output::TextOutputBuffer;

const LOG_CHUNK_BYTES: usize = 8 * 1024;
const MAX_LOG_BYTES: usize = 2 * 1024 * 1024;
const MAX_LOG_LINES: usize = 10_000;

async fn run_log_stream_task(
    env_id: String,
    stream_id: String,
    container_id: String,
    options: LogsOptions,
    mut stop_rx: watch::Receiver<bool>,
    ctx: Arc<AppState>,
    output: Channel<LogFrame>,
) {
    info!(
        target: "clover_lib::features::log_stream",
        "log stream task started; stream_id={} env_id={} container_id={} tail={} timestamps={}",
        stream_id,
        env_id,
        container_id,
        options.tail,
        options.timestamps
    );
    let docker = match super::support::streaming_client(&ctx, &env_id).await {
        Ok(docker) => docker,
        Err(error) => {
            error!(
                target: "clover_lib::features::log_stream",
                "log stream client open failed; stream_id={} env_id={} container_id={} code={} message={} detail={:?}",
                stream_id,
                env_id,
                container_id,
                error.code,
                error,
                error.detail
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

    let mut output_buffer =
        TextOutputBuffer::new(LOG_CHUNK_BYTES, Some(MAX_LOG_BYTES), "\r\n[log output truncated]\r\n");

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
    let mut flush = tokio::time::interval(std::time::Duration::from_millis(100));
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
                    let error = map_bollard_error(error);
                    warn!("log stream interrupted; stream_id={stream_id} error={error}");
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
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
    query: ContainerLogsQuery,
    output: Channel<LogFrame>,
) -> AppResult<String> {
    let options = log_options(query, true)?;
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    ctx.environment_context(&env_id).await?;
    let stream_id = generate_id();
    let (stop_tx, stop_rx) = watch::channel(false);
    info!(target: "clover_lib::features::log_stream", "starting log stream; stream_id={} env_id={} container_id={} tail={} timestamps={}", stream_id, env_id, container_id, options.tail, options.timestamps);

    let stream_id = start_managed_stream(
        ctx,
        env_id.clone(),
        stream_id.clone(),
        stop_tx,
        run_log_stream_task(env_id, stream_id, container_id, options, stop_rx, ctx.clone(), output),
        "log_stream.start_lock_failed",
    )?;
    debug!(target: "clover_lib::features::log_stream", "log stream registered; stream_id={}", stream_id);
    Ok(stream_id)
}

pub async fn stop_log_stream(ctx: &Arc<AppState>, stream_id: String) -> crate::error::AppResult<()> {
    if stop_managed_stream(ctx, &stream_id, "log_stream.stop_lock_failed")? {
        info!(target: "clover_lib::features::log_stream", "stopping log stream; stream_id={}", stream_id);
    } else {
        warn!(target: "clover_lib::features::log_stream", "stop requested for missing log stream; stream_id={}", stream_id);
    }
    Ok(())
}

fn log_options(q: ContainerLogsQuery, follow: bool) -> AppResult<LogsOptions> {
    const MAX_REQUESTED_TAIL: u32 = 10_000;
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
        tail: q.tail.min(MAX_REQUESTED_TAIL).to_string(),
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

pub async fn get_container_logs_structured(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
    query: ContainerLogsQuery,
) -> AppResult<Vec<ContainerLogLine>> {
    let options = log_options(query, false)?;
    let docker = super::support::streaming_client(ctx, &env_id).await?;
    let mut logs = docker.logs(&container_id, Some(options));
    let mut lines = Vec::new();
    let mut pending = [String::new(), String::new()];
    let mut total_bytes = 0usize;
    while let Some(item) = logs.next().await {
        let (stream, message) = decode(item.map_err(map_bollard_error)?);
        if lines.len() >= MAX_LOG_LINES || total_bytes >= MAX_LOG_BYTES {
            break;
        }
        let remaining = MAX_LOG_BYTES - total_bytes;
        let message = if message.len() > remaining {
            &message[..crate::utils::output::floor_char_boundary(&message, remaining)]
        } else {
            &message
        };
        total_bytes += message.len();
        let buffer = &mut pending[usize::from(stream == "stderr")];
        buffer.push_str(message);
        if let Some(end) = buffer.rfind('\n') {
            lines.extend(
                buffer[..=end]
                    .lines()
                    .take(MAX_LOG_LINES - lines.len())
                    .map(|line| ContainerLogLine {
                        stream: stream.into(),
                        line: line.into(),
                    }),
            );
            buffer.drain(..=end);
        }
    }
    for (stream, line) in ["stdout", "stderr"].into_iter().zip(pending) {
        if !line.is_empty() {
            lines.push(ContainerLogLine {
                stream: stream.into(),
                line,
            })
        }
    }
    Ok(lines)
}
