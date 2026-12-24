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
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc as tokio_mpsc;

use crate::docker::client::map_bollard_error;
use crate::error::{AppError, AppResult};
use crate::features::terminal::types::{ContainerExecTerminalParams, TerminalEvent};
use crate::runtime::TerminalMsg;
use crate::utils::id::generate_id;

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
    output: Channel<TerminalEvent>,
    cols: u32,
    rows: u32,
) -> AppResult<()> {
    info!(
        target: "clover_lib::features::terminal",
        "starting ssh terminal session; session_id={} env_id={} cols={} rows={}",
        session_id,
        config.id,
        cols,
        rows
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

    if output.send(TerminalEvent::Ready).is_err() {
        return Ok(());
    }
    run_terminal_io_loop(rx, output, channel, cols, rows).await?;
    info!(
        target: "clover_lib::features::terminal",
        "ssh terminal session finished; session_id={}",
        session_id
    );
    Ok(())
}

async fn run_container_exec_thread(
    ctx: Arc<AppState>,
    env_id: String,
    session_id: String,
    rx: tokio_mpsc::Receiver<TerminalMsg>,
    output: Channel<TerminalEvent>,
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
        target: "clover_lib::features::terminal",
        "starting container exec terminal; session_id={} env_id={} container_id={} cols={} rows={}",
        session_id,
        env_id,
        container_id,
        cols,
        rows
    );

    let env = ctx.environment_context(&env_id).await?;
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
    let created = docker
        .create_exec(&container_id, exec)
        .await
        .map_err(map_bollard_error)?;
    let start = StartExecOptions {
        detach: false,
        tty: true,
        output_capacity: None,
    };
    let mut hijack = env
        .transport
        .open_hijack_json(
            hyper::Method::POST,
            &format!("/exec/{}/start", created.id),
            &serde_json::to_value(start)?,
        )
        .await?;
    if output.send(TerminalEvent::Ready).is_err() {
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
    info!(
        target: "clover_lib::features::terminal",
        "container exec terminal finished; session_id={}",
        session_id
    );
    Ok(())
}

async fn resize_docker_exec(docker: &bollard::Docker, exec_id: &str, cols: u32, rows: u32) -> bool {
    if cols == 0 || rows == 0 {
        return false;
    }
    let Ok(width) = u16::try_from(cols) else {
        return false;
    };
    let Ok(height) = u16::try_from(rows) else {
        return false;
    };

    docker
        .resize_exec(exec_id, ResizeExecOptions { width, height })
        .await
        .is_ok()
}

struct DockerExecIoArgs<'a> {
    session_id: String,
    rx: tokio_mpsc::Receiver<TerminalMsg>,
    output: Channel<TerminalEvent>,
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

    let mut input_buf = Vec::<u8>::new();
    let mut read_buf = [0u8; 8192];
    let mut last_cols = 0;
    let mut last_rows = 0;
    let mut pending_resize = None;

    if resize_docker_exec(docker, exec_id, initial_cols, initial_rows).await {
        last_cols = initial_cols;
        last_rows = initial_rows;
    }

    loop {
        if let Some((cols, rows)) = pending_resize
            && resize_docker_exec(docker, exec_id, cols, rows).await
        {
            last_cols = cols;
            last_rows = rows;
            pending_resize = None;
        }

        if !input_buf.is_empty() {
            if let Err(error) = hijack.write_all(&input_buf).await {
                let _ = hijack.shutdown().await;
                warn!(
                    target: "clover_lib::features::terminal",
                    "container exec writer failed; session_id={} exec_id={} error={}",
                    session_id,
                    exec_id,
                    error
                );
                return Err(AppError::unavailable("terminal.exec_write_failed")
                    .with_detail(error.to_string())
                    .retryable(true));
            }
            input_buf.clear();
        }

        tokio::select! {
            maybe_msg = rx.recv() => {
                match maybe_msg {
                    Some(TerminalMsg::Data(data)) => input_buf.extend_from_slice(&data),
                    Some(TerminalMsg::Resize { cols, rows }) => {
                        if cols != last_cols || rows != last_rows {
                            pending_resize = Some((cols, rows));
                        }
                    }
                    Some(TerminalMsg::Close) | None => {
                        let _ = hijack.shutdown().await;
                        return Ok(());
                    }
                }
            }
            read = hijack.read(&mut read_buf) => {
                match read {
                    Ok(0) => {
                        let _ = hijack.shutdown().await;
                        return Ok(());
                    }
                    Err(error) => {
                        let _ = hijack.shutdown().await;
                        warn!(
                            target: "clover_lib::features::terminal",
                            "container exec reader failed; session_id={} exec_id={} error={}",
                            session_id,
                            exec_id,
                            error
                        );
                        return Err(AppError::unavailable("terminal.exec_read_failed")
                                    .with_detail(error.to_string())
                                    .retryable(true));
                    }
                    Ok(n) => if output.send(TerminalEvent::Data { bytes: read_buf[..n].to_vec() }).is_err() { return Ok(()); },
                }
            }
        }
    }
}

async fn run_terminal_io_loop(
    mut rx: tokio_mpsc::Receiver<TerminalMsg>,
    output: Channel<TerminalEvent>,
    mut channel: russh::Channel<russh::client::Msg>,
    initial_cols: u32,
    initial_rows: u32,
) -> AppResult<()> {
    let mut input_buf = Vec::<u8>::new();
    let mut last_cols = initial_cols;
    let mut last_rows = initial_rows;
    let mut writer = channel.make_writer();

    loop {
        if !input_buf.is_empty() {
            writer.write_all(&input_buf).await?;
            input_buf.clear();
        }

        tokio::select! {
            maybe_msg = rx.recv() => {
                match maybe_msg {
                    Some(TerminalMsg::Data(data)) => input_buf.extend_from_slice(&data),
                    Some(TerminalMsg::Resize { cols, rows }) => {
                        if cols != last_cols || rows != last_rows {
                            if !input_buf.is_empty() {
                                writer.write_all(&input_buf).await?;
                                input_buf.clear();
                            }
                            last_cols = cols;
                            last_rows = rows;
                            let _ = channel.window_change(cols, rows, 0, 0).await;
                        }
                    }
                    Some(TerminalMsg::Close) | None => {
                        let _ = channel.close().await;
                        return Ok(());
                    }
                }
            }
            msg = channel.wait() => {
                match msg {
                    Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                        let event = TerminalEvent::Data { bytes: data.to_vec() };
                        if output.send(event).is_err() {
                            return Ok(());
                        }
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                        return Ok(());
                    }
                    _ => {}
                }
            }
        }
    }
}

pub async fn write_terminal(ctx: &AppState, id: &str, bytes: Vec<u8>) -> AppResult<()> {
    ctx.runtime.dispatch_terminal(id, TerminalMsg::Data(bytes)).await
}

pub async fn resize_terminal(ctx: &AppState, id: &str, cols: u32, rows: u32) -> AppResult<()> {
    ctx.runtime
        .dispatch_terminal(id, TerminalMsg::Resize { cols, rows })
        .await
}

fn start_session<F, Fut>(
    ctx: &Arc<AppState>,
    env_id: String,
    output: Channel<TerminalEvent>,
    run: F,
) -> AppResult<String>
where
    F: FnOnce(Arc<AppState>, String, tokio_mpsc::Receiver<TerminalMsg>, Channel<TerminalEvent>) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = AppResult<()>> + Send + 'static,
{
    let id = generate_id();
    let rx = ctx.runtime.register_terminal(id.clone(), env_id)?;
    let ctx = ctx.clone();
    let sid = id.clone();
    tokio::spawn(async move {
        let result = run(ctx.clone(), sid.clone(), rx, output.clone()).await;
        let _ = ctx.runtime.close_terminal(&sid);
        let event = match result {
            Ok(()) => TerminalEvent::Closed,
            Err(error) => {
                error!("terminal session failed; session_id={} code={}", sid, error.code);
                TerminalEvent::Error { error }
            }
        };
        let _ = output.send(event);
    });
    Ok(id)
}

pub async fn open_terminal(
    ctx: &Arc<AppState>,
    env_id: String,
    cols: u32,
    rows: u32,
    output: Channel<TerminalEvent>,
) -> AppResult<String> {
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    let env = get_environment(ctx, &env_id).await?;
    if !matches!(env.connection, EnvironmentConnection::Ssh { .. }) {
        return Err(AppError::validation("terminal.host_requires_ssh"));
    }
    start_session(ctx, env_id.clone(), output, move |ctx, id, rx, output| {
        run_terminal_thread(env, id, rx, ctx, output, cols, rows)
    })
}

pub async fn open_container_exec_terminal(
    ctx: &Arc<AppState>,
    env_id: String,
    params: ContainerExecTerminalParams,
    output: Channel<TerminalEvent>,
) -> AppResult<String> {
    if !is_safe_docker_ident(&params.container_id) {
        return Err(AppError::validation("terminal.container_id_invalid"));
    }
    let _session = ctx.runtime.sessions.acquire(&env_id).await;
    ctx.environment_context(&env_id).await?;
    start_session(ctx, env_id.clone(), output, move |ctx, id, rx, output| {
        run_container_exec_thread(ctx, env_id, id, rx, output, params)
    })
}
