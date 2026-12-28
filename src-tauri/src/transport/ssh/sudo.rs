use std::{
    io,
    pin::Pin,
    task::{Context, Poll},
};

use bytes::{Buf, Bytes};
use russh::{Channel, ChannelMsg, client::Msg};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

use crate::{
    AppError, AppResult,
    config::timeouts::SSH_SOCKET_IO_TIMEOUT,
    scripts::{SSH_SUDO_SH, shell_quote, sudo_stdin},
    ssh::exec,
    transport::BoxedHijackIo,
};

const READY: &[u8] = b"__CLOVER_STDIO_READY__\n";

pub(super) enum Target<'a> {
    Stdio(&'a str),
    Command(&'a str),
}

impl Target<'_> {
    fn script(&self, askpass: bool) -> String {
        let mode = if askpass { "askpass" } else { "noninteractive" };
        let (target, argument) = match self {
            Self::Stdio(path) => ("stdio", path),
            Self::Command(cmd) => ("command", cmd),
        };
        format!(
            "sh -c {} clover {mode} {target} {}",
            shell_quote(SSH_SUDO_SH),
            shell_quote(argument)
        )
    }

    fn failed(&self) -> AppError {
        match self {
            Self::Stdio(_) => AppError::unavailable("docker.stdio_bridge_failed"),
            Self::Command(_) => AppError::permission("system.sudo_command_failed"),
        }
    }

    pub(super) async fn start(&self, channel: &mut Channel<Msg>, password: Option<&str>) -> AppResult<Bytes> {
        let cmd = self.script(password.is_some());
        let stdin = password.map(sudo_stdin);
        exec::start(channel, &cmd, stdin.as_deref().unwrap_or(&[])).await?;
        tokio::time::timeout(SSH_SOCKET_IO_TIMEOUT, self.handshake(channel))
            .await
            .map_err(|_| self.failed())?
    }

    async fn handshake(&self, channel: &mut Channel<Msg>) -> AppResult<Bytes> {
        let mut matched = 0;
        let mut stderr = Vec::new();
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { mut data } => {
                    let count = data.len().min(READY.len() - matched);
                    if data[..count] != READY[matched..matched + count] {
                        return Err(self.failed());
                    }
                    matched += count;
                    if matched == READY.len() {
                        data.advance(count);
                        return Ok(data);
                    }
                }
                ChannelMsg::ExtendedData { data, .. } => {
                    // Do not expose arbitrary pre-authentication diagnostics to logs, IPC or callbacks.
                    stderr.extend_from_slice(&data);
                    if let Some(error) = sudo_error(&stderr) {
                        return Err(error);
                    }
                    if stderr.len() > 8192 {
                        return Err(self.failed());
                    }
                }
                ChannelMsg::Eof
                | ChannelMsg::Close
                | ChannelMsg::Failure
                | ChannelMsg::ExitStatus { .. }
                | ChannelMsg::ExitSignal { .. } => break,
                _ => {}
            }
        }
        Err(self.failed())
    }
}

fn sudo_error(stderr: &[u8]) -> Option<AppError> {
    stderr.split(|&b| b == b'\n').find_map(|line| match line.trim_ascii() {
        b"__ERR_BAD_SUDO_PASSWORD__" => Some(AppError::auth("system.sudo_password_invalid")),
        b"__ERR_SUDO_NONINTERACTIVE__" => Some(AppError::permission("system.sudo_noninteractive_required")),
        b"__ERR_NO_SUDO__" => Some(AppError::permission("system.sudo_unavailable")),
        b"__ERR_SUDO_COMMAND__" => Some(AppError::permission("system.sudo_command_failed")),
        b"__ERR_STDIO_BRIDGE_MISSING__" => Some(AppError::unavailable("docker.stdio_bridge_missing")),
        _ => None,
    })
}

pub(super) async fn dial(mut channel: Channel<Msg>, path: &str, password: Option<&str>) -> AppResult<BoxedHijackIo> {
    let prefix = Target::Stdio(path).start(&mut channel, password).await?;
    Ok(Box::pin(PrefixedIo {
        prefix,
        inner: channel.into_stream(),
    }))
}

/// A channel data frame can contain both the end of READY and initial HTTP bytes.
struct PrefixedIo<T> {
    prefix: Bytes,
    inner: T,
}

impl<T: AsyncRead + Unpin> AsyncRead for PrefixedIo<T> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        if self.prefix.is_empty() {
            return Pin::new(&mut self.inner).poll_read(cx, buf);
        }
        let count = buf.remaining().min(self.prefix.len());
        buf.put_slice(&self.prefix.split_to(count));
        Poll::Ready(Ok(()))
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for PrefixedIo<T> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(cx, buf)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(all(test, unix))]
#[test]
fn bridge_keeps_credentials_out_of_docker_and_cleans_up_askpass() -> io::Result<()> {
    use std::{
        fs,
        io::Write,
        os::unix::fs::PermissionsExt,
        process::{Command, Stdio},
    };

    let bin = tempfile::tempdir()?;
    let tmp = tempfile::tempdir()?;
    // Challenge twice, as on a remote machine with sudo ticket caching disabled.
    let sudo = r#"#!/bin/sh
case "$1" in
  -A)
    [ "$("$SUDO_ASKPASS")" = 'testing $ shell' ] && [ ! -e "$SUDO_ASKPASS" ] || exit 1
    shift 4 ;;
  -n)
    shift
    if [ "$1" = -- ]; then shift; fi ;;
  *) exit 1 ;;
esac
exec "$@"
"#;
    let docker = r#"#!/bin/sh
[ -z "$CLOVER_SUDO_B64$SUDO_ASKPASS" ] || exit 1
[ "$#" = 4 ] && [ "$*" = "-H unix:///path with ' quote system dial-stdio" ] || exit 1
cat
"#;
    for (name, content) in [("sudo", sudo), ("docker", docker)] {
        let path = bin.path().join(name);
        fs::write(&path, content)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    let request = b"GET /_ping HTTP/1.1\r\n\r\n";
    for credential in [None, Some("testing $ shell"), Some("invalid")] {
        let script = Target::Stdio("/path with ' quote").script(credential.is_some());
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg(script)
            .env("PATH", format!("{}:/usr/bin:/bin", bin.path().display()))
            .env("TMPDIR", tmp.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut stdin = child.stdin.take().unwrap();
        if let Some(value) = credential {
            stdin.write_all(&sudo_stdin(value))?;
        }
        stdin.write_all(request)?;
        drop(stdin);
        let output = child.wait_with_output()?;
        assert!(fs::read_dir(tmp.path())?.next().is_none());
        if credential == Some("invalid") {
            assert!(!output.status.success() && output.stdout.is_empty());
            assert!(output.stderr == b"__ERR_BAD_SUDO_PASSWORD__\n");
        } else {
            assert!(output.status.success() && output.stderr.is_empty());
            assert!(output.stdout == [READY, request].concat());
        }
    }
    Ok(())
}

#[cfg(all(test, unix))]
#[test]
fn bridge_falls_back_to_stdin_when_askpass_cannot_execute() -> io::Result<()> {
    use std::{
        fs,
        io::Write,
        os::unix::fs::PermissionsExt,
        process::{Command, Stdio},
    };

    let bin = tempfile::tempdir()?;
    let tmp = tempfile::tempdir()?;
    let stamp = tmp.path().join("sudo-cached");
    // Simulate a host where `sudo -A` cannot execute the askpass helper (e.g. noexec /tmp or !askpass),
    // while `sudo -S -v` warms the credential cache for subsequent `sudo -n`.
    let sudo = format!(
        r#"#!/bin/sh
case "$1" in
  -A)
    exit 1 ;;
  -S)
    IFS= read -r pass
    [ "$pass" = 'secret pass' ] || exit 1
    shift 3
    if [ "$1" = -v ]; then
      : > {stamp}
      exit 0
    fi
    if [ "$1" = -- ]; then shift; fi ;;
  -n)
    [ -e {stamp} ] || exit 1
    shift
    if [ "$1" = -- ]; then shift; fi ;;
  *) exit 1 ;;
esac
exec "$@"
"#,
        stamp = shell_quote(&stamp.to_string_lossy())
    );
    let docker = r#"#!/bin/sh
[ -z "$CLOVER_SUDO_B64$SUDO_ASKPASS" ] || exit 1
[ "$#" = 4 ] && [ "$*" = "-H unix:///var/run/docker.sock system dial-stdio" ] || exit 1
cat
"#;
    for (name, content) in [("sudo", sudo.as_str()), ("docker", docker)] {
        let path = bin.path().join(name);
        fs::write(&path, content)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }

    let request = b"GET /_ping HTTP/1.1\r\n\r\n";
    let script = Target::Stdio("/var/run/docker.sock").script(true);
    let mut child = Command::new("/bin/sh")
        .arg("-c")
        .arg(script)
        .env("PATH", format!("{}:/usr/bin:/bin", bin.path().display()))
        .env("TMPDIR", tmp.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(&sudo_stdin("secret pass"))?;
    stdin.write_all(request)?;
    drop(stdin);
    let output = child.wait_with_output()?;
    assert!(
        output.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(output.stderr.is_empty());
    assert_eq!(output.stdout, [READY, request].concat());
    // Ensure askpass directory was cleaned up (only our test stamp remains).
    let leftovers: Vec<_> = fs::read_dir(tmp.path())?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name() != "sudo-cached")
        .collect();
    assert!(leftovers.is_empty());
    Ok(())
}
