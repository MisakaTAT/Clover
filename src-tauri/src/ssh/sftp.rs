use russh::{Channel, client::Msg};
use russh_sftp::{
    client::{SftpSession, error::Error as SftpError},
    protocol::{FileType, StatusCode},
};
use tokio::io::AsyncWriteExt;

use crate::{AppError, AppResult, transport::executor::DirectoryScan};

pub struct SshSftpSession {
    session: SftpSession,
    home: String,
}

fn invalid() -> AppError {
    AppError::validation("environment.invalid_config")
}

fn resolve(home: &str, path: &str) -> AppResult<String> {
    if path.trim().is_empty() || path.contains('\0') || path.split('/').any(|p| p == "..") {
        return Err(invalid());
    }
    let mut parts = path.split('/').filter(|p| !p.is_empty() && *p != ".").peekable();
    let mut full = if path.starts_with('/') {
        String::new()
    } else {
        if parts.peek() == Some(&"~") {
            parts.next();
        }
        home.trim_end_matches('/').to_owned()
    };
    for part in parts {
        full.push('/');
        full.push_str(part);
    }
    if full.is_empty() {
        full.push('/');
    }
    Ok(full)
}

fn check_removal(home: &str, path: &str) -> AppResult<()> {
    if path == "/" || path == home || home.strip_prefix(path).is_some_and(|suffix| suffix.starts_with('/')) {
        return Err(invalid());
    }
    Ok(())
}

#[async_trait::async_trait]
impl DirectoryScan for SshSftpSession {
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
        let entries = self
            .session
            .read_dir(resolve(&self.home, path)?)
            .await
            .map_err(map_sftp_error("sftp.read_failed"))?;
        Ok(entries
            .filter_map(|entry| {
                let meta = entry.metadata();
                let is_dir = meta.is_dir();
                if !is_dir && !meta.is_regular() {
                    return None;
                }
                let name = entry.file_name();
                if matches!(name.as_str(), "" | "." | "..") || name.contains(['/', '\0']) {
                    return None;
                }
                Some((name, is_dir))
            })
            .collect())
    }

    async fn first_file(&self, path: &str, candidates: &[&str]) -> AppResult<Option<String>> {
        let entries = self
            .session
            .read_dir(resolve(&self.home, path)?)
            .await
            .map_err(map_sftp_error("sftp.read_failed"))?;
        let mut first = None;
        for entry in entries {
            let name = entry.file_name();
            if let Some(index) = candidates.iter().position(|&candidate| candidate == name)
                && first.as_ref().is_none_or(|(best, _)| index < *best)
            {
                first = Some((index, entry.metadata()));
            }
        }
        match first {
            Some((index, metadata)) if metadata.is_regular() => Ok(Some(candidates[index].into())),
            Some(_) => Err(invalid()),
            None => Ok(None),
        }
    }
}

impl SshSftpSession {
    pub(super) async fn open(channel: Channel<Msg>) -> AppResult<Self> {
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| AppError::unavailable("sftp.subsystem_request_failed").with_source(e))?;
        let session = SftpSession::new(channel.into_stream())
            .await
            .map_err(map_sftp_error("sftp.session_init_failed"))?;
        Self::from_session(session).await
    }

    async fn from_session(session: SftpSession) -> AppResult<Self> {
        let home = session
            .canonicalize(".")
            .await
            .map_err(map_sftp_error("sftp.resolve_home_failed"))?;
        Ok(Self { session, home })
    }

    pub fn home_dir(&self) -> &str {
        &self.home
    }

    pub async fn dir_exists(&self, path: &str) -> AppResult<bool> {
        self.exists(path, FileType::Dir).await
    }

    pub async fn file_exists(&self, path: &str) -> AppResult<bool> {
        self.exists(path, FileType::File).await
    }

    async fn exists(&self, path: &str, expected: FileType) -> AppResult<bool> {
        match self.session.symlink_metadata(resolve(&self.home, path)?).await {
            Ok(meta) if meta.file_type() == expected => Ok(true),
            Ok(_) => Err(invalid()),
            Err(SftpError::Status(s)) if s.status_code == StatusCode::NoSuchFile => Ok(false),
            Err(e) => Err(map_sftp_error("sftp.stat_failed")(e)),
        }
    }

    pub async fn read_file(&self, path: &str) -> AppResult<Vec<u8>> {
        self.session
            .read(resolve(&self.home, path)?)
            .await
            .map_err(map_sftp_error("sftp.read_failed"))
    }

    pub async fn write_file(&self, path: &str, bytes: &[u8]) -> AppResult<()> {
        let path = resolve(&self.home, path)?;
        use russh_sftp::protocol::{FileAttributes, OpenFlags};
        let private = FileAttributes {
            permissions: Some(0o600),
            ..FileAttributes::empty()
        };
        let (dir, _) = path.rsplit_once('/').ok_or_else(invalid)?;
        let temp = format!("{dir}/.clover-{}.tmp", uuid::Uuid::new_v4());
        let mut file = self
            .session
            .open_with_flags_and_attributes(
                &temp,
                OpenFlags::CREATE | OpenFlags::WRITE | OpenFlags::EXCLUDE,
                private.clone(),
            )
            .await
            .map_err(map_sftp_error_at("sftp.create_file_failed", &path))?;
        let result = async {
            file.set_metadata(private)
                .await
                .map_err(map_sftp_error("sftp.write_failed"))?;
            file.write_all(bytes)
                .await
                .map_err(|e| AppError::internal("sftp.write_failed").with_source(e))?;
            file.shutdown()
                .await
                .map_err(|e| AppError::internal("sftp.shutdown_failed").with_source(e))?;
            // SFTP v3 rename can create a new target but must refuse to replace an existing one.
            // Never unlink the original to emulate a missing POSIX rename extension.
            if !self
                .session
                .posix_rename(&temp, &path)
                .await
                .map_err(map_sftp_error_at("sftp.write_failed", &path))?
            {
                self.session
                    .rename(&temp, &path)
                    .await
                    .map_err(map_sftp_error_at("sftp.write_failed", &path))?;
            }
            Ok(())
        }
        .await;
        if result.is_err() {
            drop(file);
            let _ = self.session.remove_file(temp).await;
        }
        result
    }

    pub async fn upload_file_if_missing(
        &self,
        local_path: &std::path::Path,
        remote_path: &str,
        on_progress: &mut (dyn FnMut(u64) + Send),
    ) -> AppResult<Option<u64>> {
        use russh_sftp::protocol::OpenFlags;
        use tokio::{fs, io::AsyncReadExt};
        let resolved = resolve(&self.home, remote_path)?;
        let remote_path = resolved.as_str();
        let mut local_file = fs::File::open(local_path)
            .await
            .map_err(|e| AppError::internal("sftp.local_file_open_failed").with_source(e))?;
        let mut remote_file = match self
            .session
            .open_with_flags(remote_path, OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE)
            .await
        {
            Ok(file) => file,
            // SFTP v3 reports a generic failure for an existing file.
            Err(_) if self.file_exists(remote_path).await? => return Ok(None),
            Err(error) => return Err(map_sftp_error_at("sftp.create_file_failed", remote_path)(error)),
        };

        let result = async {
            let mut buffer = vec![0u8; 64 * 1024];
            let mut transferred = 0u64;
            loop {
                let read = local_file
                    .read(&mut buffer)
                    .await
                    .map_err(|e| AppError::internal("sftp.local_file_read_failed").with_source(e))?;
                if read == 0 {
                    break;
                }
                remote_file
                    .write_all(&buffer[..read])
                    .await
                    .map_err(|e| AppError::internal("sftp.write_failed").with_source(e))?;
                transferred = transferred.saturating_add(read as u64);
                on_progress(transferred);
            }

            remote_file
                .shutdown()
                .await
                .map_err(|e| AppError::internal("sftp.shutdown_failed").with_source(e))?;
            Ok(Some(transferred))
        }
        .await;
        if result.is_err() {
            drop(remote_file);
            let _ = self.session.remove_file(remote_path).await;
        }
        result
    }

    pub async fn mkdir_all(&self, path: &str) -> AppResult<()> {
        let path = resolve(&self.home, path)?;
        match self.session.metadata(&path).await {
            Ok(meta) if meta.is_dir() => return Ok(()),
            Ok(_) => return Err(AppError::conflict("sftp.remote_path_conflict").param("path", path)),
            Err(SftpError::Status(s)) if s.status_code == StatusCode::NoSuchFile => {}
            Err(e) => return Err(map_sftp_error("sftp.stat_failed")(e)),
        }
        let mut current = String::new();
        for part in path.split('/').filter(|s| !s.is_empty()) {
            current.push('/');
            current.push_str(part);
            match self.session.metadata(&current).await {
                Ok(meta) if meta.is_dir() => {}
                Ok(_) => return Err(AppError::conflict("sftp.remote_path_conflict").param("path", current)),
                Err(SftpError::Status(s)) if s.status_code == StatusCode::NoSuchFile => {
                    if let Err(e) = self.session.create_dir(&current).await
                        && !self.session.metadata(&current).await.is_ok_and(|m| m.is_dir())
                    {
                        return Err(map_sftp_error_at("sftp.mkdir_failed", &current)(e));
                    }
                }
                Err(e) => return Err(map_sftp_error("sftp.stat_failed")(e)),
            }
        }
        Ok(())
    }

    pub async fn remove_file(&self, path: &str) -> AppResult<()> {
        self.session
            .remove_file(resolve(&self.home, path)?)
            .await
            .map_err(map_sftp_error("sftp.remove_failed"))
    }

    pub async fn remove_dir_all(&self, path: &str) -> AppResult<()> {
        let root = resolve(&self.home, path)?;
        check_removal(&self.home, &root)?;
        // Refuse symlink ancestors. Descendant symlinks are unlinked, never traversed.
        for (i, _) in root.match_indices('/').skip(1) {
            if self
                .session
                .symlink_metadata(&root[..i])
                .await
                .map_err(map_sftp_error("sftp.stat_failed"))?
                .is_symlink()
            {
                return Err(invalid());
            }
        }
        let mut stack = vec![(root.clone(), false)];
        while let Some((path, visited)) = stack.pop() {
            if visited {
                self.session
                    .remove_dir(&path)
                    .await
                    .map_err(map_sftp_error("sftp.remove_failed"))?;
                continue;
            }
            let meta = self
                .session
                .symlink_metadata(&path)
                .await
                .map_err(map_sftp_error("sftp.stat_failed"))?;
            if !meta.is_dir() {
                if path == root && !meta.is_symlink() {
                    return Err(invalid());
                }
                self.session
                    .remove_file(&path)
                    .await
                    .map_err(map_sftp_error("sftp.remove_failed"))?;
                continue;
            }
            let entries = self
                .session
                .read_dir(&path)
                .await
                .map_err(map_sftp_error("sftp.read_failed"))?;
            stack.push((path, true));
            for entry in entries {
                let name = entry.file_name();
                if name.is_empty() || name.contains(['/', '\0']) || name == "." || name == ".." {
                    return Err(invalid());
                }
                stack.push((entry.path(), false));
            }
        }
        Ok(())
    }
}

fn map_sftp_error_at(code: impl Into<String>, path: &str) -> impl FnOnce(SftpError) -> AppError {
    let path = path.to_string();
    let inner = map_sftp_error(code);
    move |error| inner(error).param("path", path)
}

fn map_sftp_error(code: impl Into<String>) -> impl FnOnce(SftpError) -> AppError {
    let code = code.into();
    move |error| match error {
        SftpError::Status(status) if status.status_code == StatusCode::PermissionDenied => {
            AppError::permission(code.clone()).with_detail(status.error_message)
        }
        SftpError::Status(status) if status.status_code == StatusCode::NoSuchFile => {
            AppError::not_found(code.clone()).with_detail(status.error_message)
        }
        SftpError::Timeout => AppError::timeout(code.clone()).retryable(true),
        other => AppError::unavailable(code.clone())
            .with_detail(other.to_string())
            .retryable(true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[tokio::test]
    async fn file_operations_with_openssh_sftp_server() -> AppResult<()> {
        use std::{os::unix::fs::symlink, process::Stdio};
        let Some(binary) = [
            "/usr/libexec/sftp-server",
            "/usr/lib/openssh/sftp-server",
            "/usr/lib/ssh/sftp-server",
        ]
        .into_iter()
        .find(|path| std::path::Path::new(path).is_file()) else {
            return Ok(());
        };
        let dir = tempfile::tempdir()?;
        let mut process = tokio::process::Command::new(binary)
            .current_dir(dir.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let stream = tokio::io::join(process.stdout.take().unwrap(), process.stdin.take().unwrap());
        let session = SshSftpSession::from_session(SftpSession::new(stream).await.unwrap()).await?;
        assert_eq!(std::path::Path::new(session.home_dir()), dir.path().canonicalize()?);
        session.mkdir_all("~/dir/sub").await?;
        assert!(session.dir_exists("~/dir/sub").await?);
        assert!(!session.dir_exists("~/dir/missing").await?);
        session.mkdir_all("dir/sub").await?;
        assert!(!session.file_exists("dir/sub/data").await?);
        session.write_file("dir/sub/data", b"long string").await?;
        assert!(session.file_exists("dir/sub/data").await?);
        assert!(session.dir_exists("dir/sub/data").await.is_err());
        assert_eq!(
            session
                .session
                .metadata("dir/sub/data")
                .await
                .unwrap()
                .permissions
                .unwrap()
                & 0o777,
            0o600
        );
        // A failed write on the remote server must leave the original intact.
        let mut blocked = tokio::process::Command::new(binary)
            .args(["-P", "write"])
            .current_dir(dir.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let stream = tokio::io::join(blocked.stdout.take().unwrap(), blocked.stdin.take().unwrap());
        let denied = SshSftpSession::from_session(SftpSession::new(stream).await.unwrap()).await?;
        assert!(denied.write_file("dir/sub/data", b"replacement").await.is_err());
        assert_eq!(session.read_file("dir/sub/data").await?, b"long string");
        assert_eq!(std::fs::read_dir(dir.path().join("dir/sub"))?.count(), 1);
        session.write_file("dir/sub/data", b"x\0y").await?;
        assert_eq!(session.read_file("~/dir/sub/data").await?, b"x\0y");
        let seed = dir.path().join("seed");
        std::fs::write(&seed, b"default")?;
        assert_eq!(
            session
                .upload_file_if_missing(&seed, "dir/sub/data", &mut |_| {})
                .await?,
            None
        );
        assert_eq!(session.read_file("dir/sub/data").await?, b"x\0y");
        assert_eq!(
            session
                .upload_file_if_missing(&seed, "dir/sub/new", &mut |_| {})
                .await?,
            Some(7)
        );
        assert_eq!(session.read_file("dir/sub/new").await?, b"default");
        assert!(
            denied
                .upload_file_if_missing(&seed, "dir/sub/blocked", &mut |_| {})
                .await
                .is_err()
        );
        assert!(!session.file_exists("dir/sub/blocked").await?);
        blocked.kill().await?;
        session.write_file("dir/sub/second", b"2").await?;
        assert_eq!(
            session.first_file("dir/sub", &["second", "data"]).await?.as_deref(),
            Some("second")
        );
        assert_eq!(
            session.first_file("dir/sub", &["data", "second"]).await?.as_deref(),
            Some("data")
        );
        assert_eq!(session.first_file("dir/sub", &["missing"]).await?, None);
        session.mkdir_all("keep").await?;
        symlink(dir.path().join("keep"), dir.path().join("dir/link"))?;
        assert!(session.first_file("~/dir", &["link"]).await.is_err());
        assert_eq!(session.list_dirs("~/dir").await?, ["sub"]);
        assert!(session.list_dirs("~/missing").await?.is_empty());
        assert!(session.list_dirs("~/dir/link").await.is_err());
        assert!(session.remove_dir_all("dir/link/sub").await.is_err());
        session.remove_dir_all("~/dir").await?;
        assert!(!dir.path().join("dir").exists());
        assert!(dir.path().join("keep").is_dir());
        process.kill().await?;
        Ok(())
    }

    #[test]
    fn remote_paths_use_posix_separators_and_protect_home() {
        let home = "/home/alice";
        for path in ["~/a b/./sub", "a b//sub", "/home/alice/a b/sub"] {
            assert_eq!(resolve(home, path).unwrap(), "/home/alice/a b/sub");
        }
        for path in [
            "",
            ".",
            "~",
            "~/.",
            "//",
            "/home",
            "/home//alice/",
            "a/..",
            "../dir",
            "a\0b",
        ] {
            assert!(
                resolve(home, path).and_then(|p| check_removal(home, &p)).is_err(),
                "{path}"
            );
        }
    }
}
