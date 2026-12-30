pub(crate) mod commands;
mod editor;
mod local_file;
pub(crate) mod types;
use crate::runtime::{KeyedLocks, RuntimeRegistry};
use crate::{
    AppError, AppErrorKind, AppResult, AppState, features::files::types::*, transport::SharedTransport,
    utils::check_plain_file_name,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use bollard::Docker;
use sha2::{Digest, Sha256};
use std::sync::{Arc, LazyLock};
use std::{
    fs::File,
    io::{Cursor, Read},
};
use tokio::io::AsyncReadExt;

mod archive;
mod exec;
mod helper;

pub fn normalize_posix_path(path: &str) -> AppResult<String> {
    if path.contains(['\0', '\\']) {
        return Err(AppError::validation("files.path"));
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => continue,
            ".." => return Err(AppError::validation("files.path")),
            _ => parts.push(part),
        }
    }
    Ok(format!("/{}", parts.join("/")))
}

fn join(dir: &str, name: &str) -> String {
    format!("{}/{name}", dir.trim_end_matches('/'))
}
fn timestamp(seconds: i64) -> Option<String> {
    chrono::DateTime::from_timestamp(seconds, 0).map(|t| t.to_rfc3339())
}

pub enum FileSource {
    Bytes(Vec<u8>),
    File(File),
}
impl FileSource {
    fn reader(self) -> Box<dyn Read> {
        match self {
            Self::Bytes(data) => Box::new(Cursor::new(data)),
            Self::File(file) => Box::new(file),
        }
    }
    fn size(&self) -> AppResult<u64> {
        Ok(match self {
            Self::Bytes(data) => data.len() as u64,
            Self::File(file) => file.metadata()?.len(),
        })
    }
}

pub struct FileDownload {
    file: File,
    pub info: FileTransferResult,
}
impl FileDownload {
    pub fn reader(self) -> tokio::io::Take<tokio::fs::File> {
        tokio::fs::File::from_std(self.file).take(self.info.size)
    }
}

fn changed() -> AppError {
    AppError::conflict("files.remote_changed")
}
fn check_existing(error: AppError) -> AppError {
    if error.kind == AppErrorKind::NotFound {
        changed()
    } else {
        error
    }
}
fn digest(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(bytes))
}

// Drivers without creation metadata can still be browsed and backed up.
const UNVERIFIED_VOLUME: &str = "volume:unverified";

fn volume_resource(volume: &bollard::models::Volume, env: &str, revision: u32) -> String {
    crate::features::volumes::types::VolumeTarget::from_volume(volume, env, revision)
        .map(|target| format!("volume:{}", target.fingerprint))
        .unwrap_or_else(|| UNVERIFIED_VOLUME.to_owned())
}

impl FileTargetIdentity {
    fn check_connection(&self, runtime: &RuntimeRegistry, env: &str) -> AppResult<()> {
        if self.env_id != env || self.connection_revision != runtime.connection_revision(env) {
            return Err(changed());
        }
        Ok(())
    }
}

struct Session {
    identity: FileTargetIdentity,
    runtime: Arc<RuntimeRegistry>,
    docker: Docker,
    streaming: Docker,
    transport: SharedTransport,
    id: String,
    volume: bool,
}
impl Session {
    fn check_connection(&self) -> AppResult<()> {
        self.identity.check_connection(&self.runtime, &self.identity.env_id)
    }
    fn physical(&self, path: &str) -> String {
        if self.volume {
            if path == "/" {
                "/volume".into()
            } else {
                format!("/volume{path}")
            }
        } else {
            path.into()
        }
    }
}

enum PutMode {
    Write(FileVersion),
    Upload(FileTargetIdentity),
    Mkdir(FileTargetIdentity),
}

impl FileTarget {
    async fn mutation(
        &self,
        ctx: &AppState,
        env: &str,
        action: &str,
        path: &str,
        task: impl Future<Output = AppResult<()>>,
    ) -> AppResult<()> {
        let result = task.await;
        let (id, target) = match self {
            Self::Container(id) => (id, "container"),
            Self::Volume(id) => (id, "volume"),
        };
        let detail = serde_json::json!({
            "target": target, "path": path, "error": result.as_ref().err().map(|e| &e.code)
        });
        super::activity::record(
            ctx,
            Some(env),
            "file",
            Some(id),
            action,
            result.is_ok(),
            Some(detail.to_string()),
        )
        .await;
        result
    }

    async fn session(&self, ctx: &AppState, env: &str) -> AppResult<Session> {
        let (Self::Container(id) | Self::Volume(id)) = self;
        if !id.starts_with(|c: char| c.is_ascii_alphanumeric())
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return Err(AppError::validation("files.path"));
        }
        let connection_revision = ctx.runtime.connection_revision(env);
        let environment = ctx.environment_context(env).await?;
        let docker = environment.docker.docker().await?;
        let (id, resource) = match self {
            Self::Container(_) => {
                let full_id = docker
                    .inspect_container(id, None)
                    .await?
                    .id
                    .filter(|id| !id.is_empty())
                    .ok_or_else(changed)?;
                let resource = format!("container:{full_id}");
                (full_id, resource)
            }
            Self::Volume(_) => (
                id.clone(),
                volume_resource(&docker.inspect_volume(id).await?, env, connection_revision),
            ),
        };
        let identity = FileTargetIdentity {
            env_id: env.into(),
            connection_revision,
            resource,
        };
        let session = Session {
            identity,
            runtime: ctx.runtime.clone(),
            docker,
            streaming: environment.docker.docker_streaming().await?,
            transport: environment.docker.transport.clone(),
            id,
            volume: matches!(self, Self::Volume(_)),
        };
        session.check_connection()?;
        Ok(session)
    }

    async fn run<T: Send + 'static, F: Future<Output = AppResult<T>> + Send + 'static>(
        &self,
        ctx: &AppState,
        env: &str,
        expected: Option<&FileTargetIdentity>,
        op: impl FnOnce(Session) -> F + Send + 'static,
    ) -> AppResult<T> {
        // Serialize read/compare/write across editors for the same target.
        static WRITES: LazyLock<KeyedLocks> = LazyLock::new(KeyedLocks::default);
        let _guard = if let Some(expected) = expected {
            let guard = WRITES.acquire(&format!("{env}:{}", expected.resource)).await;
            expected.check_connection(&ctx.runtime, env)?;
            Some(guard)
        } else {
            None
        };
        let session = self
            .session(ctx, env)
            .await
            .map_err(|e| if expected.is_some() { check_existing(e) } else { e })?;
        if expected.is_some_and(|value| value.resource == UNVERIFIED_VOLUME || value != &session.identity) {
            return Err(changed());
        }
        if session.volume {
            helper::run(session, expected.is_none(), op).await
        } else {
            op(session).await
        }
    }

    pub async fn list(&self, ctx: &AppState, env: &str, path: &str) -> AppResult<FileList> {
        let dir = normalize_posix_path(path)?;
        self.run(ctx, env, None, move |s| async move {
            let entries = match s.exec_list(&dir).await {
                Ok(entries) => entries,
                Err(_) => {
                    let physical = s.physical(&dir);
                    s.get(&dir.clone(), move |reader| archive::list(reader, &dir, &physical))
                        .await?
                }
            };
            Ok(FileList {
                entries,
                identity: s.identity,
            })
        })
        .await
    }
    pub async fn read(&self, ctx: &AppState, env: &str, path: &str) -> AppResult<FileReadResult> {
        let path = normalize_posix_path(path)?;
        self.run(ctx, env, None, move |s| async move {
            let identity = s.identity.clone();
            s.get(&path.clone(), move |reader| archive::read(reader, path, identity))
                .await
        })
        .await
    }
    async fn put(
        &self,
        ctx: &AppState,
        env: &str,
        path: String,
        source: Option<FileSource>,
        mode: PutMode,
        progress: Option<ProgressChannel>,
    ) -> AppResult<()> {
        let (dir, name) = path.rsplit_once('/').unwrap();
        check_plain_file_name(name, "files.path")?;
        let name = name.to_owned();
        let dir = if dir.is_empty() { "/" } else { dir }.to_owned();
        let (identity, expected) = match mode {
            PutMode::Write(version) => {
                if version.path != path {
                    return Err(changed());
                }
                (version.identity, Some(version.sha256))
            }
            PutMode::Upload(identity) | PutMode::Mkdir(identity) => (identity, None),
        };
        self.run(ctx, env, Some(&identity), move |s| async move {
            let old = if let Some(expected) = expected {
                Some(
                    s.get(&path, move |reader| archive::metadata(reader, &expected))
                        .await
                        .map_err(check_existing)?,
                )
            } else {
                None
            };
            let file = archive::blocking(move || archive::pack(name, source, old)).await?;
            s.put(&dir, file, progress).await
        })
        .await
    }
    async fn write(&self, ctx: &AppState, env: &str, input: FileWriteInput) -> AppResult<FileVersion> {
        let version = FileVersion {
            sha256: digest(input.content.as_bytes()),
            ..input.version.clone()
        };
        self.mutation(ctx, env, "write", &input.path, async {
            self.put(
                ctx,
                env,
                normalize_posix_path(&input.path)?,
                Some(FileSource::Bytes(input.content.into_bytes())),
                PutMode::Write(input.version),
                None,
            )
            .await
        })
        .await?;
        Ok(version)
    }
    pub async fn mkdir(&self, ctx: &AppState, env: &str, path: &str, identity: FileTargetIdentity) -> AppResult<()> {
        self.mutation(ctx, env, "mkdir", path, async {
            self.put(
                ctx,
                env,
                normalize_posix_path(path)?,
                None,
                PutMode::Mkdir(identity),
                None,
            )
            .await
        })
        .await
    }
    pub async fn upload(
        &self,
        ctx: &AppState,
        env: &str,
        dir: &str,
        file: (&str, FileSource),
        identity: FileTargetIdentity,
        progress: ProgressChannel,
    ) -> AppResult<()> {
        let (name, source) = file;
        self.mutation(ctx, env, "upload", &join(dir, name), async {
            check_plain_file_name(name, "files.path")?;
            self.put(
                ctx,
                env,
                join(&normalize_posix_path(dir)?, name),
                Some(source),
                PutMode::Upload(identity),
                Some(progress),
            )
            .await
        })
        .await
    }
    pub async fn delete(&self, ctx: &AppState, env: &str, path: &str, identity: FileTargetIdentity) -> AppResult<()> {
        self.mutation(ctx, env, "delete", path, async {
            let path = normalize_posix_path(path)?;
            if path == "/" {
                return Err(AppError::validation("files.root"));
            }
            let target = path.clone();
            self.run(ctx, env, Some(&identity), move |s| async move {
                s.check_connection()?;
                s.exec(vec!["rm", "-rf", "--", &s.physical(&target)]).await?;
                Ok(())
            })
            .await
        })
        .await
    }
    pub async fn download(
        &self,
        ctx: &AppState,
        env: &str,
        path: &str,
        progress: ProgressChannel,
    ) -> AppResult<FileDownload> {
        let path = normalize_posix_path(path)?;
        let name = if path == "/" {
            "root"
        } else {
            path.rsplit('/').next().unwrap()
        }
        .to_owned();
        self.run(ctx, env, None, move |s| async move {
            s.get_with_progress(&path, Some(progress), move |reader| {
                archive::download(reader, name, false)
            })
            .await
        })
        .await
    }
}

pub async fn backup_volume(
    ctx: &AppState,
    env: &str,
    name: &str,
    progress: ProgressChannel,
) -> AppResult<FileDownload> {
    let file_name = format!("{name}.tar.gz");
    FileTarget::Volume(name.into())
        .run(ctx, env, None, move |s| async move {
            // The trailing /. archives the contents without adding a volume/ prefix.
            s.get_with_progress("/.", Some(progress), move |reader| {
                archive::download(reader, file_name, true)
            })
            .await
        })
        .await
}

pub async fn restore_volume(
    ctx: &AppState,
    env: &str,
    name: &str,
    source: FileSource,
    identity: FileTargetIdentity,
    progress: ProgressChannel,
) -> AppResult<()> {
    let target = FileTarget::Volume(name.into());
    target
        .mutation(ctx, env, "restore", "/", async {
            let tar = archive::blocking(move || archive::restore(source)).await?;
            target
                .run(ctx, env, Some(&identity), move |s| async move {
                    s.put("/", tar, Some(progress)).await
                })
                .await
        })
        .await
}
#[derive(serde::Serialize, specta::Type)]
pub struct TransferProgress {
    #[specta(type = specta_typescript::Number)]
    bytes: u64,
    #[specta(type = Option<specta_typescript::Number>)]
    total: Option<u64>,
}
type ProgressChannel = tauri::ipc::Channel<TransferProgress>;

#[cfg(test)]
mod tests {
    use super::*;
    use tar::{Builder, EntryType, Header};
    fn identity() -> FileTargetIdentity {
        FileTargetIdentity {
            env_id: "test".into(),
            connection_revision: 0,
            resource: "container:app".into(),
        }
    }

    #[test]
    fn rejects_stale_connection_deleted_files_and_replaced_volumes() -> AppResult<()> {
        let runtime = RuntimeRegistry::default();
        identity().check_connection(&runtime, "test")?;
        assert!(identity().check_connection(&runtime, "other").is_err());
        runtime.connection_changed("test");
        assert_eq!(
            identity().check_connection(&runtime, "test").unwrap_err().code,
            "files.remote_changed"
        );
        assert_eq!(
            check_existing(AppError::not_found("docker.request_failed")).code,
            "files.remote_changed"
        );
        let mut volume = bollard::models::Volume {
            name: "data".into(),
            driver: "local".into(),
            ..Default::default()
        };
        assert_eq!(volume_resource(&volume, "test", 0), UNVERIFIED_VOLUME);
        volume.created_at = Some("2026-01-01T00:00:00Z".into());
        let before = volume_resource(&volume, "test", 0);
        volume.created_at = Some("2026-01-02T00:00:00Z".into());
        assert_ne!(before, volume_resource(&volume, "test", 0));
        Ok(())
    }

    #[test]
    fn paths_cannot_escape_or_inject() {
        for (path, expected) in [
            ("", "/"),
            ("///./", "/"),
            ("a//./b/", "/a/b"),
            ("/a  b/中文", "/a  b/中文"),
        ] {
            assert_eq!(normalize_posix_path(path).unwrap(), expected);
        }
        for path in ["..", "/a/../b", "a/..", "/a\0b", "..\\b"] {
            assert!(normalize_posix_path(path).is_err());
        }
        for name in ["", "..", ".", "a/b", "a\\b", "a\0b"] {
            assert!(check_plain_file_name(name, "files.path").is_err());
        }
    }

    #[tokio::test]
    async fn upload_rejects_paths_even_when_the_last_component_is_valid() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [13; 32]).await?;
        let target = FileTarget::Container("app".into());
        for name in ["sub/file.txt", "../file.txt", "/file.txt"] {
            let error = target
                .upload(
                    &ctx,
                    "test",
                    "/data",
                    (name, FileSource::Bytes(Vec::new())),
                    identity(),
                    ProgressChannel::new(|_| Ok(())),
                )
                .await
                .unwrap_err();
            assert_eq!(error.code, "files.path", "{name}");
        }
        Ok(())
    }

    #[test]
    fn top_level_tar_entries_and_links() {
        let mut tar = Builder::new(Vec::new());
        for (name, kind) in [
            ("dir/", EntryType::Directory),
            ("dir/sub/", EntryType::Directory),
            ("dir/sub/nested", EntryType::Regular),
            ("dir/link", EntryType::Symlink),
        ] {
            let mut h = Header::new_gnu();
            h.set_entry_type(kind);
            h.set_mode(0o755);
            h.set_size(0);
            if kind.is_symlink() {
                h.set_link_name("sub").unwrap();
            }
            tar.append_data(&mut h, name, std::io::empty()).unwrap();
        }
        let entries = archive::list(&mut tar.into_inner().unwrap().as_slice(), "/x/dir", "/x/dir").unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].path, "/x/dir/sub");
        assert_eq!(entries[0].mode, "0755");
        assert_eq!(entries[1].kind, FileEntryKind::Symlink);
        assert_eq!(entries[1].link_target.as_deref(), Some("sub"));
    }

    #[test]
    fn root_listing_without_wrapper() {
        let mut tar = archive::pack("first.txt".into(), Some(FileSource::Bytes(vec![42])), None).unwrap();
        let entries = archive::list(&mut tar, "/", "/").unwrap();
        assert_eq!(entries[0].path, "/first.txt");
    }

    #[test]
    fn write_rejects_a_changed_remote_file_even_if_size_matches() -> AppResult<()> {
        let make = |data: &[u8]| archive::pack("file".into(), Some(FileSource::Bytes(data.to_vec())), None);
        let expected = archive::read(&mut make(b"abc")?, "/file".into(), identity())?
            .version
            .unwrap()
            .sha256;
        archive::metadata(&mut make(b"abc")?, &expected)?;
        let err = archive::metadata(&mut make(b"xyz")?, &expected).unwrap_err();
        assert_eq!(err.code, "files.remote_changed");
        Ok(())
    }

    #[test]
    fn detects_binary_and_reads_complete_utf8_across_chunk_boundaries() {
        let read = |bytes| {
            let mut tar = archive::pack("test".into(), Some(FileSource::Bytes(bytes)), None).unwrap();
            archive::read(&mut tar, "/test".into(), identity()).unwrap()
        };
        for binary in [vec![0], vec![0xff], vec![0xe4]] {
            let r = read(binary);
            assert!(r.is_binary && r.content.is_empty());
        }
        let mut text = "x".repeat((2 << 20) - 1);
        text.push('好');
        let result = read(text.as_bytes().to_vec());
        assert!(!result.is_binary);
        assert_eq!(result.size, text.len() as u64);
        assert_eq!(result.content, text);
    }

    #[tokio::test]
    async fn backup_round_trip_preserves_binary_content() -> AppResult<()> {
        let data = vec![0, 0xff, 42, 10];
        let mut tar = archive::pack("payload".into(), Some(FileSource::Bytes(data.clone())), None)?;
        let backup = archive::download(&mut tar, "data.tar.gz".into(), true)?;
        let mut gzip = Vec::new();
        backup.reader().read_to_end(&mut gzip).await?;
        assert!(gzip.starts_with(&[0x1f, 0x8b]));
        let mut restored = archive::restore(FileSource::Bytes(gzip))?;
        let download = archive::download(&mut restored, "payload".into(), false)?;
        assert_eq!(download.info.size, data.len() as u64);
        let mut actual = Vec::new();
        download.reader().read_to_end(&mut actual).await?;
        assert_eq!(actual, data);
        Ok(())
    }

    #[test]
    fn reject_unsafe_restore_entries() {
        for path in ["../secret", "/absolute", "dir/../bad"] {
            let mut tar = Builder::new(Vec::new());
            let mut h = Header::new_gnu();
            h.set_size(0);
            h.as_mut_bytes()[..path.len()].copy_from_slice(path.as_bytes());
            h.set_cksum();
            tar.append(&h, std::io::empty()).unwrap();
            assert!(archive::restore(FileSource::Bytes(tar.into_inner().unwrap())).is_err());
        }
    }
}
