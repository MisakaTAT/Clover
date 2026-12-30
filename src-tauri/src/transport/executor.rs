use std::{
    collections::VecDeque,
    path::{Component, Path, PathBuf},
    process::Stdio,
};

use async_trait::async_trait;
use futures_util::{StreamExt, stream};
use tokio::{fs, io::AsyncWriteExt, process::Command};
use tokio_util::io::ReaderStream;

use crate::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

impl ExecOutput {
    pub(crate) fn checked(self) -> AppResult<String> {
        if self.exit_code == 0 {
            return Ok(self.stdout);
        }
        let detail = if self.stderr.trim().is_empty() {
            self.stdout
        } else {
            self.stderr
        };
        Err(AppError::unavailable("environment.command_failed")
            .param("status", self.exit_code)
            .with_detail(detail))
    }
}
pub type ChunkCallback<'a> = Box<dyn FnMut(String) + Send + 'a>;

pub enum HostKind {
    Local,
    Remote,
    Unsupported,
}

#[async_trait]
pub trait HostExecutor: Send + Sync {
    fn kind(&self) -> HostKind;

    /// Commands are trusted shell scripts. Pass user paths through the filesystem methods.
    async fn run_command(
        &self,
        _cmd: &str,
        _stdin: &[u8],
        _on_chunk: Option<ChunkCallback<'_>>,
        _stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        Err(unsupported())
    }
    async fn exec(&self, cmd: &str) -> AppResult<ExecOutput> {
        self.run_command(cmd, &[], None, None).await
    }
    async fn exec_with_stdin(&self, cmd: &str, stdin: &[u8]) -> AppResult<ExecOutput> {
        self.run_command(cmd, stdin, None, None).await
    }
    fn uses_sudo(&self) -> bool {
        false
    }
    /// Only Docker operations opt into the SSH environment's elevation policy.
    async fn run_docker_script(
        &self,
        cmd: &str,
        _sudo_override: Option<&str>,
        on_chunk: Option<ChunkCallback<'_>>,
        stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        self.run_command(cmd, &[], on_chunk, stop).await
    }
    async fn exec_docker_script(&self, cmd: &str) -> AppResult<ExecOutput> {
        self.run_docker_script(cmd, None, None, None).await
    }
    /// Run a Docker CLI command with literal arguments. SSH uses a POSIX shell,
    /// local execution passes arguments directly to the OS (including Windows).
    async fn exec_docker(
        &self,
        dir: &str,
        docker_host: Option<&str>,
        argv: &[&str],
        stop: Option<tokio::sync::watch::Receiver<bool>>,
        on_chunk: ChunkCallback<'_>,
    ) -> AppResult<ExecOutput> {
        use crate::scripts::shell_quote;
        let args = argv.iter().map(|arg| shell_quote(arg)).collect::<Vec<_>>().join(" ");
        let host = docker_host
            .map(|v| format!("unset DOCKER_CONTEXT && export DOCKER_HOST={} && ", shell_quote(v)))
            .unwrap_or_default();
        let cmd = format!("cd {} && {host}exec {args}", shell_quote(dir));
        self.run_docker_script(&cmd, None, Some(on_chunk), stop).await
    }
    /// Resolve the home directory and open one session for a whole directory scan.
    async fn directory_scan(&self) -> AppResult<(String, Box<dyn DirectoryScan>)> {
        Err(unsupported())
    }
    /// Only a missing directory returns false. Refuse symlinks and non-directories.
    async fn dir_exists(&self, _path: &str) -> AppResult<bool> {
        Err(unsupported())
    }
    /// Only a missing path returns false. Refuse symlinks and special files.
    async fn file_exists(&self, _path: &str) -> AppResult<bool> {
        Err(unsupported())
    }
    /// Seed a new file without replacing existing data, including concurrent creations.
    async fn upload_file_if_missing(
        &self,
        _src: &Path,
        _dst: &str,
        _progress: &mut (dyn FnMut(u64) + Send),
    ) -> AppResult<Option<u64>> {
        Err(unsupported())
    }
    async fn read_file(&self, _path: &str) -> AppResult<Vec<u8>> {
        Err(unsupported())
    }
    async fn write_file(&self, _path: &str, _bytes: &[u8]) -> AppResult<()> {
        Err(unsupported())
    }
    async fn mkdir_all(&self, _path: &str) -> AppResult<()> {
        Err(unsupported())
    }
    async fn remove_file(&self, _path: &str) -> AppResult<()> {
        Err(unsupported())
    }
    async fn remove_dir_all(&self, _path: &str) -> AppResult<()> {
        Err(unsupported())
    }
    async fn home_dir(&self) -> AppResult<String> {
        Err(unsupported())
    }
}

#[async_trait]
pub trait DirectoryScan: Send + Sync {
    async fn list_dirs(&self, path: &str) -> AppResult<Vec<String>>;
    async fn list_entries(&self, path: &str) -> AppResult<Vec<(String, bool)>>;
    async fn first_file(&self, path: &str, candidates: &[&str]) -> AppResult<Option<String>>;
}

#[async_trait]
impl DirectoryScan for LocalHostExecutor {
    async fn list_dirs(&self, path: &str) -> AppResult<Vec<String>> {
        Ok(self
            .list_entries(path)
            .await?
            .into_iter()
            .filter_map(|(name, is_dir)| is_dir.then_some(name))
            .collect())
    }

    async fn list_entries(&self, path: &str) -> AppResult<Vec<(String, bool)>> {
        if !self.dir_exists(path).await? {
            return Ok(vec![]);
        }
        let mut entries = fs::read_dir(local_path(path)?).await?;
        let mut items = vec![];
        while let Some(entry) = entries.next_entry().await? {
            let ft = entry.file_type().await?;
            if (ft.is_dir() || ft.is_file())
                && let Ok(name) = entry.file_name().into_string()
            {
                items.push((name, ft.is_dir()));
            }
        }
        Ok(items)
    }

    async fn first_file(&self, path: &str, candidates: &[&str]) -> AppResult<Option<String>> {
        for name in candidates {
            if self.file_exists(&format!("{path}/{name}")).await? {
                return Ok(Some((*name).into()));
            }
        }
        Ok(None)
    }
}

pub struct LocalHostExecutor;
pub struct UnsupportedHostExecutor;

fn invalid() -> AppError {
    AppError::validation("environment.invalid_config")
}

fn local_path(raw: &str) -> AppResult<PathBuf> {
    let path = Path::new(raw);
    if raw.trim().is_empty() || raw.contains('\0') || path.components().any(|c| c == Component::ParentDir) {
        return Err(invalid());
    }
    if let Ok(relative) = path.strip_prefix("~") {
        return Ok(dirs::home_dir().ok_or_else(invalid)?.join(relative));
    }
    Ok(path.to_owned())
}

const MAX_DIAGNOSTIC_HISTORY_BYTES: usize = 2 * 1024 * 1024;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Default)]
pub(crate) struct OutputBuffer {
    history: VecDeque<u8>,
    truncated: bool,
    pending: Vec<u8>,
}

impl OutputBuffer {
    pub(crate) fn push(&mut self, chunk: &[u8], callback: &mut Option<ChunkCallback<'_>>) {
        // Non-streaming callers parse the entire command response.
        let Some(callback) = callback else {
            self.history.extend(chunk);
            return;
        };
        let excess = (self.history.len() + chunk.len()).saturating_sub(MAX_DIAGNOSTIC_HISTORY_BYTES);
        self.truncated |= excess > 0;
        self.history.drain(..excess.min(self.history.len()));
        self.history
            .extend(&chunk[chunk.len().saturating_sub(MAX_DIAGNOSTIC_HISTORY_BYTES)..]);

        // The diagnostic history is bounded. Keep forwarding the live stream independently.
        self.pending.extend_from_slice(chunk);
        let mut len = self.pending.len();
        let mut remaining = &self.pending[..];
        while let Err(e) = std::str::from_utf8(remaining) {
            let Some(invalid) = e.error_len() else {
                len -= remaining.len() - e.valid_up_to();
                break;
            };
            remaining = &remaining[e.valid_up_to() + invalid..];
        }
        if len > 0 {
            callback(String::from_utf8_lossy(&self.pending[..len]).into_owned());
            self.pending.drain(..len);
        }
    }

    pub(crate) fn finish(mut self, callback: &mut Option<ChunkCallback<'_>>) -> AppResult<String> {
        if let Some(callback) = callback
            && !self.pending.is_empty()
        {
            callback(String::from_utf8_lossy(&self.pending).into_owned());
        }
        if self.truncated {
            while matches!(self.history.front(), Some(0x80..=0xbf)) {
                self.history.pop_front();
            }
        }
        let text = String::from_utf8_lossy(self.history.make_contiguous());
        Ok(if self.truncated {
            format!("[output truncated]\n{text}")
        } else {
            text.into_owned()
        })
    }
}

fn shell_command(cmd: &str) -> Command {
    #[cfg(unix)]
    let mut command = Command::new("/bin/sh");
    #[cfg(unix)]
    command.arg("-c").arg(cmd);
    #[cfg(windows)]
    let mut command = Command::new("cmd.exe");
    #[cfg(windows)]
    command.args(["/D", "/C"]).raw_arg(cmd);

    command
}

// GUI launches may omit Docker Desktop and Homebrew from PATH. Keep the user's
// CLI first and allow standalone docker-compose in the plugin directories.
#[cfg(unix)]
fn local_docker_path(current: Option<&std::ffi::OsStr>, home: Option<&Path>) -> Option<std::ffi::OsString> {
    let current = current
        .filter(|path| !path.is_empty())
        .unwrap_or_else(|| "/usr/bin:/bin".as_ref());
    let mut paths = std::env::split_paths(current).collect::<Vec<_>>();
    let mut append = |dir: PathBuf| {
        if !paths.contains(&dir) {
            paths.push(dir);
        }
    };
    if let Some(home) = home {
        append(home.join(".docker/bin"));
    }
    #[cfg(target_os = "macos")]
    append("/opt/homebrew/bin".into());
    append("/usr/local/bin".into());
    #[cfg(target_os = "macos")]
    append("/Applications/Docker.app/Contents/Resources/bin".into());
    if let Some(home) = home {
        append(home.join(".docker/cli-plugins"));
    }
    #[cfg(target_os = "macos")]
    {
        append("/opt/homebrew/lib/docker/cli-plugins".into());
        append("/Applications/Docker.app/Contents/Resources/cli-plugins".into());
    }
    for dir in ["/usr/local/lib", "/usr/local/libexec", "/usr/lib", "/usr/libexec"] {
        append(Path::new(dir).join("docker/cli-plugins"));
    }
    std::env::join_paths(paths).ok()
}

#[cfg(unix)]
fn configure_docker_command(command: &mut Command) {
    if let Some(path) = local_docker_path(std::env::var_os("PATH").as_deref(), dirs::home_dir().as_deref()) {
        command.env("PATH", path);
    }
}

pub(crate) async fn stopped(stop: &mut Option<tokio::sync::watch::Receiver<bool>>) {
    if let Some(rx) = stop {
        let _ = rx.wait_for(|v| *v).await;
    } else {
        std::future::pending::<()>().await;
    }
}
async fn run_streaming(
    mut command: Command,
    stdin: &[u8],
    mut on_chunk: Option<ChunkCallback<'_>>,
    mut stop: Option<tokio::sync::watch::Receiver<bool>>,
) -> AppResult<ExecOutput> {
    if stop.as_ref().is_some_and(|rx| *rx.borrow()) {
        return Err(AppError::conflict("stack.cancelled"));
    }
    #[cfg(unix)]
    if stop.is_some() {
        command.process_group(0);
    }
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);

    let mut child = command
        .stdin(if stdin.is_empty() {
            Stdio::null()
        } else {
            Stdio::piped()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let pipe = child.stdin.take();
    let write = async move {
        if let Some(mut pipe) = pipe {
            pipe.write_all(stdin).await?;
        }
        Ok::<(), std::io::Error>(())
    };
    let stdout = ReaderStream::new(child.stdout.take().expect("piped stdout"));
    let stderr = ReaderStream::new(child.stderr.take().expect("piped stderr"));
    let mut chunks = stream::select(stdout.map(|c| (false, c)), stderr.map(|c| (true, c)));
    let mut out = OutputBuffer::default();
    let mut err = OutputBuffer::default();
    let read = async {
        while let Some((is_error, chunk)) = chunks.next().await {
            let buffer = if is_error { &mut err } else { &mut out };
            buffer.push(&chunk?, &mut on_chunk);
        }
        Ok::<(), std::io::Error>(())
    };
    let status = tokio::select! {
        biased;
        result=async {
            tokio::try_join!(write, read)?;
            child.wait().await
        }=>result?,
        _=stopped(&mut stop)=>{
            if let Some(pid)=child.id(){
                #[cfg(unix)]
                let result=Command::new("/bin/kill").args(["-KILL","--",&format!("-{pid}")]).output().await?;
                #[cfg(windows)]
                let result = Command::new("taskkill")
                    .creation_flags(CREATE_NO_WINDOW)
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .output().await?;
                if !result.status.success() && child.try_wait()?.is_none(){return Err(AppError::unavailable("stack.cancel_unconfirmed").with_detail(String::from_utf8_lossy(&result.stderr)));}
            }
            let status=child.wait().await?;
            if !status.success(){return Err(AppError::conflict("stack.cancelled"));}
            status
        }
    };
    Ok(ExecOutput {
        stdout: out.finish(&mut on_chunk)?,
        stderr: err.finish(&mut on_chunk)?,
        exit_code: status.code().unwrap_or(-1),
    })
}

#[async_trait]
impl HostExecutor for LocalHostExecutor {
    fn kind(&self) -> HostKind {
        HostKind::Local
    }

    async fn run_command(
        &self,
        cmd: &str,
        stdin: &[u8],
        on_chunk: Option<ChunkCallback<'_>>,
        stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        run_streaming(shell_command(cmd), stdin, on_chunk, stop).await
    }

    #[cfg(unix)]
    async fn run_docker_script(
        &self,
        cmd: &str,
        _sudo_override: Option<&str>,
        on_chunk: Option<ChunkCallback<'_>>,
        stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        let mut command = shell_command(cmd);
        configure_docker_command(&mut command);
        run_streaming(command, &[], on_chunk, stop).await
    }

    async fn exec_docker(
        &self,
        dir: &str,
        docker_host: Option<&str>,
        argv: &[&str],
        stop: Option<tokio::sync::watch::Receiver<bool>>,
        on_chunk: ChunkCallback<'_>,
    ) -> AppResult<ExecOutput> {
        let (program, args) = argv.split_first().ok_or_else(invalid)?;
        let mut command = Command::new(program);
        #[cfg(unix)]
        configure_docker_command(&mut command);
        command.args(args).current_dir(local_path(dir)?);
        if let Some(host) = docker_host {
            command.env_remove("DOCKER_CONTEXT").env("DOCKER_HOST", host);
        }
        run_streaming(command, &[], Some(on_chunk), stop).await
    }

    async fn dir_exists(&self, path: &str) -> AppResult<bool> {
        match fs::symlink_metadata(local_path(path)?).await {
            Ok(meta) if meta.is_dir() => Ok(true),
            Ok(_) => Err(invalid()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    async fn directory_scan(&self) -> AppResult<(String, Box<dyn DirectoryScan>)> {
        Ok((self.home_dir().await?, Box::new(LocalHostExecutor)))
    }

    async fn file_exists(&self, path: &str) -> AppResult<bool> {
        match fs::symlink_metadata(local_path(path)?).await {
            Ok(meta) if meta.is_file() => Ok(true),
            Ok(_) => Err(invalid()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    async fn upload_file_if_missing(
        &self,
        src: &Path,
        dst: &str,
        progress: &mut (dyn FnMut(u64) + Send),
    ) -> AppResult<Option<u64>> {
        if self.file_exists(dst).await? {
            return Ok(None);
        }
        let path = local_path(dst)?;
        let tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or_else(invalid)?)?.into_temp_path();
        let size = fs::copy(src, &tmp).await?;
        if let Err(error) = tmp.persist_noclobber(path) {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                return Ok(None);
            }
            return Err(error.error.into());
        }
        progress(size);
        Ok(Some(size))
    }
    async fn read_file(&self, path: &str) -> AppResult<Vec<u8>> {
        Ok(fs::read(local_path(path)?).await?)
    }
    async fn write_file(&self, path: &str, bytes: &[u8]) -> AppResult<()> {
        let path = local_path(path)?;
        let parent = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let tmp = tempfile::NamedTempFile::new_in(parent)?.into_temp_path();
        fs::write(&tmp, bytes).await?;
        tmp.persist(path).map_err(|e| e.error)?;
        Ok(())
    }
    async fn mkdir_all(&self, path: &str) -> AppResult<()> {
        Ok(fs::create_dir_all(local_path(path)?).await?)
    }
    async fn remove_file(&self, path: &str) -> AppResult<()> {
        Ok(fs::remove_file(local_path(path)?).await?)
    }
    async fn remove_dir_all(&self, path: &str) -> AppResult<()> {
        let path = local_path(path)?;
        let resolved = fs::canonicalize(&path).await?;
        let home = fs::canonicalize(dirs::home_dir().ok_or_else(invalid)?).await?;
        if path.file_name().is_none() || resolved.file_name().is_none() || home.starts_with(&resolved) {
            return Err(invalid());
        }
        Ok(fs::remove_dir_all(path).await?)
    }
    async fn home_dir(&self) -> AppResult<String> {
        Ok(dirs::home_dir().ok_or_else(invalid)?.to_string_lossy().into_owned())
    }
}

fn unsupported() -> AppError {
    AppError::validation("environment.host_exec_unsupported")
}

#[async_trait]
impl HostExecutor for UnsupportedHostExecutor {
    fn kind(&self) -> HostKind {
        HostKind::Unsupported
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[cfg(unix)]
    #[test]
    fn docker_search_preserves_existing_priority_and_adds_plugin_directories() {
        let current = "/custom/bin:/usr/local/bin:/usr/bin:/bin";
        let home = Path::new("/Users/test user");
        let path = local_docker_path(Some(current.as_ref()), Some(home)).unwrap();
        let dirs: Vec<_> = std::env::split_paths(&path).collect();
        assert!(dirs.starts_with(&std::env::split_paths(current).collect::<Vec<_>>()));
        assert_eq!(dirs.iter().filter(|dir| *dir == Path::new("/usr/local/bin")).count(), 1);
        assert!(dirs.contains(&home.join(".docker/bin")));
        assert!(dirs.contains(&home.join(".docker/cli-plugins")));
        #[cfg(target_os = "macos")]
        for dir in [
            "/opt/homebrew/bin",
            "/opt/homebrew/lib/docker/cli-plugins",
            "/Applications/Docker.app/Contents/Resources/bin",
            "/Applications/Docker.app/Contents/Resources/cli-plugins",
        ] {
            assert!(dirs.contains(&PathBuf::from(dir)), "{dir}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn docker_probe_and_direct_execution_find_user_cli_with_minimal_path() -> AppResult<()> {
        use std::os::unix::fs::PermissionsExt;

        let temp = tempfile::tempdir()?;
        let home = temp.path().join("test user");
        let bin = home.join(".docker/bin");
        fs::create_dir_all(&bin).await?;
        let docker = bin.join("docker");
        fs::write(&docker, b"#!/bin/sh\necho \"$*\"\n").await?;
        fs::set_permissions(&docker, std::fs::Permissions::from_mode(0o755)).await?;
        let empty = temp.path().join("empty");
        fs::create_dir(&empty).await?;
        let path = local_docker_path(Some(empty.as_os_str()), Some(&home)).unwrap();
        let output = shell_command("docker compose version")
            .env("PATH", &path)
            .output()
            .await?;
        assert_eq!(output.stdout, b"compose version\n");
        let output = Command::new("docker")
            .args(["compose", "config", "--quiet"])
            .env("PATH", path)
            .output()
            .await?;
        assert_eq!(output.stdout, b"compose config --quiet\n");
        Ok(())
    }

    #[tokio::test]
    async fn filesystem_and_commands() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("a b").join("sub");
        let file = root.join("test $file");
        let host = LocalHostExecutor;
        host.mkdir_all(root.to_str().unwrap()).await?;
        host.write_file(file.to_str().unwrap(), b"x\0y").await?;
        assert_eq!(host.read_file(file.to_str().unwrap()).await?, b"x\0y");
        assert!(!host.home_dir().await?.is_empty());
        assert!(host.remove_dir_all("..").await.is_err());
        assert!(host.remove_dir_all(".").await.is_err());
        host.remove_dir_all(root.to_str().unwrap()).await?;
        assert!(!root.exists());
        assert_eq!(host.exec("echo hello").await?.stdout.trim(), "hello");
        #[cfg(unix)]
        assert_eq!(host.exec_with_stdin("cat", b"stdin").await?.stdout, "stdin");
        let captured = Arc::new(Mutex::new(String::new()));
        let copy = captured.clone();
        #[cfg(unix)]
        let cmd = "printf hello; printf error >&2; exit 7";
        #[cfg(windows)]
        let cmd = "echo hello & echo error 1>&2 & exit /b 7";
        let output = host
            .run_command(
                cmd,
                &[],
                Some(Box::new(move |s| copy.lock().unwrap().push_str(&s))),
                None,
            )
            .await?;
        assert_eq!(output.stdout.trim(), "hello");
        assert_eq!(output.stderr.trim(), "error");
        assert_eq!(output.exit_code, 7);
        let text = captured.lock().unwrap();
        assert!(text.contains("hello") && text.contains("error"));
        Ok(())
    }

    #[test]
    fn live_output_continues_past_the_history_limit() {
        let mut captured = String::new();
        let mut callback: Option<ChunkCallback<'_>> = Some(Box::new(|s| captured.push_str(&s)));
        let mut buffer = OutputBuffer::default();
        buffer.push(&vec![b'a'; MAX_DIAGNOSTIC_HISTORY_BYTES + 1], &mut callback);
        for byte in "最终错误".as_bytes() {
            buffer.push(std::slice::from_ref(byte), &mut callback);
        }
        let history = buffer.finish(&mut callback).unwrap();
        drop(callback);
        assert_eq!(captured.len(), MAX_DIAGNOSTIC_HISTORY_BYTES + 1 + "最终错误".len());
        assert!(captured.ends_with("最终错误"));
        assert!(history.starts_with("[output truncated]\n"));
        assert!(history.ends_with("最终错误"));
        assert_eq!(
            history.len(),
            MAX_DIAGNOSTIC_HISTORY_BYTES + "[output truncated]\n".len()
        );
    }

    #[test]
    fn complete_output_preserves_data_beyond_diagnostic_history() {
        let mut buffer = OutputBuffer::default();
        buffer.push(&vec![b'x'; MAX_DIAGNOSTIC_HISTORY_BYTES], &mut None);
        buffer.push(b"extra", &mut None);
        let output = buffer.finish(&mut None).unwrap();
        assert_eq!(output.len(), MAX_DIAGNOSTIC_HISTORY_BYTES + 5);
        assert!(output.ends_with("extra"));
    }

    #[tokio::test]
    async fn tcp_cannot_execute() {
        let err = UnsupportedHostExecutor.exec("echo hello").await.unwrap_err();
        assert_eq!(err.code, "environment.host_exec_unsupported");
        assert_eq!(err.kind, crate::AppErrorKind::Validation);
    }
}

#[cfg(all(test, unix))]
#[tokio::test]
async fn cancellation_stops_a_running_process_group() {
    let (tx, stop) = tokio::sync::watch::channel(false);
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(4),
        LocalHostExecutor.run_command(
            "echo ready; sleep 15 & wait",
            &[],
            Some(Box::new(move |_| {
                let _ = tx.send(true);
            })),
            Some(stop),
        ),
    )
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().code, "stack.cancelled");
}
