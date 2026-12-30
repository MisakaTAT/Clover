pub(crate) mod commands;
pub(crate) mod types;
use crate::{
    AppState,
    features::environments::get_environment,
    features::environments::types::{Environment, EnvironmentConnection},
};
use bollard::exec::{CreateExecOptions, ResizeExecOptions, StartExecOptions};
use log::{error, info, warn};
use russh::ChannelMsg;
use std::{sync::Arc, time::Duration};
use tauri::ipc::Channel;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc as tokio_mpsc;
use tokio::time::Instant;

use crate::error::{AppError, AppResult};
use crate::features::terminal::types::{ContainerExecTerminalParams, TerminalEvent, TerminalOutput};
use crate::runtime::TerminalMsg;

const OUTPUT_FLUSH_BYTES: usize = 16 * 1024;
const OUTPUT_FLUSH_INTERVAL: Duration = Duration::from_millis(12);

/// Coalesces rapid terminal bursts into binary IPC frames (<=16 KiB or 12ms)
/// while emitting the first chunk immediately after idle time for zero-lag typing.
struct OutputCoalescer {
    buf: Vec<u8>,
    last_flush: Instant,
    deadline: Option<Instant>,
}

impl OutputCoalescer {
    fn new() -> Self {
        Self {
            buf: Vec::new(),
            last_flush: Instant::now() - OUTPUT_FLUSH_INTERVAL,
            deadline: None,
        }
    }

    fn push(&mut self, data: &[u8], output: &Channel<TerminalOutput>) -> bool {
        if data.is_empty() {
            return true;
        }
        if self.buf.is_empty() && self.last_flush.elapsed() >= OUTPUT_FLUSH_INTERVAL {
            self.last_flush = Instant::now();
            return output.send(TerminalOutput::Data(data.to_vec())).is_ok();
        }
        self.buf.extend_from_slice(data);
        if self.buf.len() >= OUTPUT_FLUSH_BYTES {
            return self.flush(output);
        }
        if self.deadline.is_none() {
            self.deadline = Some(self.last_flush + OUTPUT_FLUSH_INTERVAL);
        }
        true
    }

    fn flush(&mut self, output: &Channel<TerminalOutput>) -> bool {
        self.deadline = None;
        if self.buf.is_empty() {
            return true;
        }
        self.last_flush = Instant::now();
        output.send(TerminalOutput::Data(std::mem::take(&mut self.buf))).is_ok()
    }

    async fn wait_deadline(&self) {
        match self.deadline {
            Some(at) => tokio::time::sleep_until(at).await,
            None => std::future::pending::<()>().await,
        }
    }
}

fn is_safe_docker_ident(v: &str) -> bool {
    if v.is_empty() {
        return false;
    }
    v.bytes()
        .all(|b| matches!(b, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-' | b'.'))
}

async fn run_terminal_thread(
    config: Environment,
    session_id: String,
    rx: tokio_mpsc::Receiver<TerminalMsg>,
    ctx: Arc<AppState>,
    output: Channel<TerminalOutput>,
    cols: u32,
    rows: u32,
) -> AppResult<()> {
    info!(
        "starting ssh terminal session; session_id={} env_id={} cols={} rows={}",
        session_id, config.id, cols, rows
    );

    let channel = ctx.ssh_pool.open_shell_channel(&config).await?;
    channel
        .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(|e| AppError::internal("terminal.pty_request_failed").with_source(e))?;
    channel
        .request_shell(true)
        .await
        .map_err(|e| AppError::internal("terminal.shell_start_failed").with_source(e))?;

    if output.send(TerminalOutput::Event(TerminalEvent::Ready)).is_err() {
        return Ok(());
    }
    run_terminal_io_loop(rx, output, channel, cols, rows).await?;
    info!("ssh terminal session finished; session_id={}", session_id);
    Ok(())
}

async fn run_container_exec_thread(
    env: Arc<crate::transport::EnvironmentContext>,
    env_id: String,
    session_id: String,
    rx: tokio_mpsc::Receiver<TerminalMsg>,
    output: Channel<TerminalOutput>,
    params: ContainerExecTerminalParams,
) -> AppResult<()> {
    let ContainerExecTerminalParams {
        cols,
        rows,
        container_id,
        user,
        shell,
    } = params;
    info!(
        "starting container exec terminal; session_id={} env_id={} container_id={} cols={} rows={}",
        session_id, env_id, container_id, cols, rows
    );

    let docker = env.docker.docker().await?;
    let shell = if shell.trim().is_empty() {
        "/bin/sh".to_string()
    } else {
        shell.trim().to_string()
    };
    let exec = CreateExecOptions {
        attach_stdin: Some(true),
        attach_stdout: Some(true),
        attach_stderr: Some(true),
        tty: Some(true),
        cmd: Some(vec![shell]),
        user: user
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty()),
        ..Default::default()
    };
    let created = docker.create_exec(&container_id, exec).await?;
    let start = StartExecOptions {
        detach: false,
        tty: true,
        output_capacity: None,
    };
    let mut hijack = env
        .docker
        .transport
        .open_hijack_json(
            hyper::Method::POST,
            &format!("/exec/{}/start", created.id),
            &serde_json::to_value(start)?,
        )
        .await?;
    if output.send(TerminalOutput::Event(TerminalEvent::Ready)).is_err() {
        return Ok(());
    }
    run_docker_exec_io_loop(DockerExecIoArgs {
        session_id: session_id.clone(),
        rx,
        output,
        docker: &docker,
        exec_id: &created.id,
        hijack: &mut hijack,
        initial_cols: cols,
        initial_rows: rows,
    })
    .await?;
    info!("container exec terminal finished; session_id={}", session_id);
    Ok(())
}

async fn resize_docker_exec(docker: &bollard::Docker, exec_id: &str, cols: u32, rows: u32) {
    let (Ok(width), Ok(height)) = (u16::try_from(cols), u16::try_from(rows)) else {
        warn!("invalid terminal size; exec_id={exec_id} cols={cols} rows={rows}");
        return;
    };
    if width == 0 || height == 0 {
        return;
    }
    if let Err(error) = docker.resize_exec(exec_id, ResizeExecOptions { width, height }).await {
        warn!("container exec resize failed; exec_id={exec_id} error={error}");
    }
}

struct DockerExecIoArgs<'a> {
    session_id: String,
    rx: tokio_mpsc::Receiver<TerminalMsg>,
    output: Channel<TerminalOutput>,
    docker: &'a bollard::Docker,
    exec_id: &'a str,
    hijack: &'a mut crate::transport::DockerHijackConnection,
    initial_cols: u32,
    initial_rows: u32,
}

async fn run_docker_exec_io_loop(args: DockerExecIoArgs<'_>) -> AppResult<()> {
    let DockerExecIoArgs {
        session_id,
        mut rx,
        output,
        docker,
        exec_id,
        hijack,
        initial_cols,
        initial_rows,
    } = args;

    let mut read_buf = [0u8; 8192];
    let mut coalescer = OutputCoalescer::new();
    resize_docker_exec(docker, exec_id, initial_cols, initial_rows).await;
    loop {
        tokio::select! {
            maybe_msg = rx.recv() => {
                match maybe_msg {
                    Some(TerminalMsg::Data(data)) => {
                        if let Err(error) = hijack.write_all(&data).await {
                            let _ = coalescer.flush(&output);
                            let _ = hijack.shutdown().await;
                            warn!("container exec writer failed; session_id={session_id} exec_id={exec_id} error={error}");
                            return Err(AppError::unavailable("terminal.exec_write_failed").with_source(error).retryable(true));
                        }
                    }
                    Some(TerminalMsg::Resize { cols, rows }) => {
                        resize_docker_exec(docker, exec_id, cols, rows).await;
                    }
                    Some(TerminalMsg::Close) | None => {
                        let _ = coalescer.flush(&output);
                        let _ = hijack.shutdown().await;
                        return Ok(());
                    }
                }
            }
            read = hijack.read(&mut read_buf) => {
                match read {
                    Ok(0) => {
                        let _ = coalescer.flush(&output);
                        let _ = hijack.shutdown().await;
                        return Ok(());
                    }
                    Err(error) => {
                        let _ = coalescer.flush(&output);
                        let _ = hijack.shutdown().await;
                        warn!(
                            "container exec reader failed; session_id={} exec_id={} error={}",
                            session_id,
                            exec_id,
                            error
                        );
                        return Err(AppError::unavailable("terminal.exec_read_failed")
                                    .with_detail(error.to_string())
                                    .retryable(true));
                    }
                    Ok(n) => if !coalescer.push(&read_buf[..n], &output) { return Ok(()); },
                }
            }
            () = coalescer.wait_deadline() => {
                if !coalescer.flush(&output) {
                    let _ = hijack.shutdown().await;
                    return Ok(());
                }
            }
        }
    }
}

async fn run_terminal_io_loop(
    mut rx: tokio_mpsc::Receiver<TerminalMsg>,
    output: Channel<TerminalOutput>,
    mut channel: russh::Channel<russh::client::Msg>,
    initial_cols: u32,
    initial_rows: u32,
) -> AppResult<()> {
    let mut last_cols = initial_cols;
    let mut last_rows = initial_rows;
    let mut writer = channel.make_writer();
    let mut coalescer = OutputCoalescer::new();

    loop {
        tokio::select! {
            maybe_msg = rx.recv() => {
                match maybe_msg {
                    Some(TerminalMsg::Data(data)) => {
                        if let Err(error) = writer.write_all(&data).await {
                            let _ = coalescer.flush(&output);
                            return Err(error.into());
                        }
                    }
                    Some(TerminalMsg::Resize { cols, rows }) => {
                        if cols != last_cols || rows != last_rows {
                            last_cols = cols;
                            last_rows = rows;
                            let _ = channel.window_change(cols, rows, 0, 0).await;
                        }
                    }
                    Some(TerminalMsg::Close) | None => {
                        let _ = coalescer.flush(&output);
                        let _ = channel.close().await;
                        return Ok(());
                    }
                }
            }
            msg = channel.wait() => {
                match msg {
                    Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. })
                        if !coalescer.push(&data, &output) =>
                    {
                        return Ok(());
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                        let _ = coalescer.flush(&output);
                        return Ok(());
                    }
                    _ => {}
                }
            }
            () = coalescer.wait_deadline() => {
                if !coalescer.flush(&output) {
                    let _ = channel.close().await;
                    return Ok(());
                }
            }
        }
    }
}

fn start_session<F, Fut>(ctx: &Arc<AppState>, env_id: String, output: Channel<TerminalOutput>, run: F) -> String
where
    F: FnOnce(Arc<AppState>, String, tokio_mpsc::Receiver<TerminalMsg>, Channel<TerminalOutput>) -> Fut
        + Send
        + 'static,
    Fut: std::future::Future<Output = AppResult<()>> + Send + 'static,
{
    let id = uuid::Uuid::new_v4().to_string();
    let rx = ctx.runtime.register_terminal(id.clone(), env_id);
    let ctx = ctx.clone();
    let sid = id.clone();
    tokio::spawn(async move {
        let result = run(ctx.clone(), sid.clone(), rx, output.clone()).await;
        ctx.runtime.close_terminal(&sid);
        let event = match result {
            Ok(()) => TerminalEvent::Closed,
            Err(error) => {
                error!("terminal session failed; session_id={} code={}", sid, error.code);
                TerminalEvent::Error { error }
            }
        };
        let _ = output.send(TerminalOutput::Event(event));
    });
    id
}

pub async fn open_terminal(
    ctx: &Arc<AppState>,
    env_id: String,
    cols: u32,
    rows: u32,
    output: Channel<TerminalOutput>,
) -> AppResult<String> {
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    let env = get_environment(ctx, &env_id).await?;
    if !matches!(env.connection, EnvironmentConnection::Ssh { .. }) {
        return Err(AppError::validation("terminal.host_requires_ssh"));
    }
    Ok(start_session(ctx, env_id, output, move |ctx, id, rx, output| {
        run_terminal_thread(env, id, rx, ctx, output, cols, rows)
    }))
}

pub async fn open_container_exec_terminal(
    ctx: &Arc<AppState>,
    env_id: String,
    params: ContainerExecTerminalParams,
    output: Channel<TerminalOutput>,
) -> AppResult<String> {
    if !is_safe_docker_ident(&params.container_id) {
        return Err(AppError::validation("terminal.container_id_invalid"));
    }
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    let env = ctx.environment_context(&env_id).await?;
    Ok(start_session(ctx, env_id.clone(), output, move |_, id, rx, output| {
        run_container_exec_thread(env, env_id, id, rx, output, params)
    }))
}
