//! Bridge Docker's async body to tar/flate2 on a blocking worker. Never unpack on the host.
use super::*;
use bollard::query_parameters::{DownloadFromContainerOptionsBuilder, UploadToContainerOptionsBuilder};
use flate2::{Compression, read::MultiGzDecoder, write::GzEncoder};
use futures_util::{StreamExt, TryStreamExt, stream};
use std::{
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom},
};
use tar::{Archive, Builder, EntryType, Header};
use tokio_util::io::{ReaderStream, StreamReader, SyncIoBridge};

pub(super) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await?
}

// Measure the Docker archive stream. Downloads do not advertise a total size.
fn meter(channel: Option<ProgressChannel>, total: Option<u64>) -> impl FnMut(usize) {
    struct Meter {
        channel: Option<ProgressChannel>,
        bytes: u64,
        sent: u64,
    }
    impl Meter {
        fn send(&mut self, total: Option<u64>) {
            if let Some(channel) = &self.channel {
                let _ = channel.send(TransferProgress {
                    bytes: self.bytes,
                    total,
                });
                self.sent = self.bytes;
            }
        }
    }
    impl Drop for Meter {
        fn drop(&mut self) {
            if self.bytes != self.sent {
                self.send(None);
            }
        }
    }
    let mut meter = Meter {
        channel,
        bytes: 0,
        sent: 0,
    };
    let mut last = None;
    move |size| {
        if meter.channel.is_none() {
            return;
        }
        meter.bytes += size as u64;
        let now = std::time::Instant::now();
        if total == Some(meter.bytes) || last.is_none_or(|at| now.duration_since(at).as_millis() >= 150) {
            last = Some(now);
            meter.send(total);
        }
    }
}
impl Session {
    pub(super) async fn get<T: Send + 'static>(
        &self,
        path: &str,
        parse: impl FnOnce(&mut dyn Read) -> AppResult<T> + Send + 'static,
    ) -> AppResult<T> {
        self.get_with_progress(path, None, parse).await
    }
    pub(super) async fn get_with_progress<T: Send + 'static>(
        &self,
        path: &str,
        channel: Option<ProgressChannel>,
        parse: impl FnOnce(&mut dyn Read) -> AppResult<T> + Send + 'static,
    ) -> AppResult<T> {
        let mut tick = meter(channel, None);
        let options = DownloadFromContainerOptionsBuilder::default()
            .path(&self.physical(path))
            .build();
        let mut body = self.streaming.download_from_container(&self.id, Some(options));
        let first = body.try_next().await?.ok_or_else(invalid)?;
        let stream = stream::iter([Ok(first)])
            .chain(body.map_err(io::Error::other))
            .inspect_ok(move |chunk| tick(chunk.len()));
        let mut reader = SyncIoBridge::new(StreamReader::new(stream));
        blocking(move || parse(&mut reader)).await
    }

    pub(super) async fn put(&self, dir: &str, archive: File, channel: Option<ProgressChannel>) -> AppResult<()> {
        let options = UploadToContainerOptionsBuilder::default()
            .path(&self.physical(dir))
            .no_overwrite_dir_non_dir("true")
            .copy_uidgid("true")
            .build();
        let mut tick = meter(channel, Some(archive.metadata()?.len()));
        let body = ReaderStream::with_capacity(tokio::fs::File::from_std(archive), 64 * 1024)
            .inspect_ok(move |chunk| tick(chunk.len()));
        self.check_connection()?;
        self.streaming
            .upload_to_container(&self.id, Some(options), bollard::body_try_stream(body))
            .await?;
        Ok(())
    }
}

fn invalid() -> AppError {
    AppError::validation("files.archive")
}

pub(super) fn list(reader: &mut dyn Read, dir: &str, physical: &str) -> AppResult<Vec<FileEntry>> {
    let mut entries = Vec::new();
    let mut root = String::new();
    let basename = physical.rsplit('/').next().unwrap_or_default();
    for (index, item) in Archive::new(reader).entries()?.enumerate() {
        let file = item?;
        let name = file.path_bytes();
        let name = std::str::from_utf8(&name).map_err(|_| invalid())?.trim_end_matches('/');
        let name = name.strip_prefix("./").unwrap_or(name);
        let header = file.header();
        // Docker may send a basename/ wrapper, a ./ entry, or bare root children.
        if index == 0 {
            if name.is_empty() || name == "." {
                continue;
            }
            if name == basename {
                if !header.entry_type().is_dir() {
                    return Err(AppError::validation("files.not_directory"));
                }
                root = format!("{name}/");
                continue;
            }
        }
        let Some(name) = name.strip_prefix(&root) else { continue };
        if name.contains('/') || name.is_empty() {
            continue;
        }
        check_plain_file_name(name, "files.path")?;
        let kind = match header.entry_type() {
            EntryType::Directory => FileEntryKind::Directory,
            EntryType::Regular | EntryType::Link => FileEntryKind::File,
            EntryType::Symlink => FileEntryKind::Symlink,
            _ => FileEntryKind::Other,
        };
        entries.push(FileEntry {
            name: name.into(),
            path: join(dir, name),
            kind,
            size: file.size(),
            mode: format!("{:04o}", header.mode()? & 0o7777),
            modified_at: header.mtime().ok().and_then(|t| timestamp(t as i64)),
            link_target: file.link_name_bytes().map(|s| String::from_utf8_lossy(&s).into_owned()),
        });
    }
    Ok(entries)
}

pub(super) fn read(reader: &mut dyn Read, path: String, identity: FileTargetIdentity) -> AppResult<FileReadResult> {
    let mut archive = Archive::new(reader);
    let mut file = archive.entries()?.next().ok_or_else(invalid)??;
    if !file.header().entry_type().is_file() {
        return Err(AppError::validation("files.not_file"));
    }
    let size = file.size();
    let mut data = Vec::new();
    let mut buf = [0; 8192];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if buf[..n].contains(&0) {
            return Ok(FileReadResult {
                path,
                size,
                is_binary: true,
                version: None,
                content: String::new(),
            });
        }
        data.try_reserve(n).map_err(io::Error::other)?;
        data.extend_from_slice(&buf[..n]);
    }
    if data.len() as u64 != size {
        return Err(invalid());
    }
    let text = String::from_utf8(data);
    Ok(FileReadResult {
        version: text.as_ref().ok().map(|content| FileVersion {
            identity,
            path: path.clone(),
            sha256: digest(content.as_bytes()),
        }),
        path,
        size,
        is_binary: text.is_err(),
        content: text.unwrap_or_default(),
    })
}

pub(super) fn metadata(reader: &mut dyn Read, expected: &str) -> AppResult<Header> {
    let mut archive = Archive::new(reader);
    let mut file = archive.entries()?.next().ok_or_else(invalid)??;
    if !file.header().entry_type().is_file() {
        return Err(changed());
    }
    let mut hash = Sha256::new();
    let mut buf = [0; 8192];
    let mut size = 0;
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        size += n as u64;
        hash.update(&buf[..n]);
    }
    if size != file.size() || URL_SAFE_NO_PAD.encode(hash.finalize()) != expected {
        return Err(changed());
    }
    Ok(file.header().clone())
}

pub(super) fn pack(name: String, source: Option<FileSource>, previous: Option<Header>) -> AppResult<File> {
    let mut tar = Builder::new(tempfile::tempfile()?);
    let mut header = Header::new_gnu();
    header.set_mtime(chrono::Utc::now().timestamp() as u64);
    header.set_uid(0);
    header.set_gid(0);
    if let Some(source) = source {
        header.set_mode(0o644);
        if let Some(old) = previous {
            header.set_mode(old.mode()? & 0o777);
            header.set_uid(old.uid()?);
            header.set_gid(old.gid()?);
        }
        let size = source.size()?;
        header.set_size(size);
        // Local source files may change while the user is uploading them.
        let mut reader = source.reader().take(size);
        tar.append_data(&mut header, name, &mut reader)?;
        if reader.limit() != 0 {
            return Err(AppError::validation("files.upload"));
        }
    } else {
        header.set_entry_type(EntryType::Directory);
        header.set_size(0);
        header.set_mode(0o755);
        tar.append_data(&mut header, name, io::empty())?;
    }
    let mut file = tar.into_inner()?;
    file.rewind()?;
    Ok(file)
}

// A seekable, anonymous spool lets the app stream the exact
// payload (including the original directory tar) after releasing the helper.
pub(super) fn download(reader: &mut dyn Read, mut name: String, gzip: bool) -> AppResult<FileDownload> {
    let mut file = tempfile::tempfile()?;
    let size = if gzip {
        let mut encoder = GzEncoder::new(&mut file, Compression::fast());
        io::copy(reader, &mut encoder)?;
        encoder.finish()?;
        let size = file.stream_position()?;
        file.rewind()?;
        size
    } else {
        let total = io::copy(reader, &mut file)?;
        file.rewind()?;
        let (kind, offset, size) = {
            let mut tar = Archive::new(&mut file);
            let entry = tar.entries()?.next().ok_or_else(invalid)??;
            (entry.header().entry_type(), entry.raw_file_position(), entry.size())
        };
        if kind.is_dir() {
            name.push_str(".tar");
            file.rewind()?;
            total
        } else if kind.is_file() && total.saturating_sub(offset) >= size {
            file.seek(SeekFrom::Start(offset))?;
            size
        } else {
            return Err(AppError::validation("files.not_file"));
        }
    };
    Ok(FileDownload {
        file,
        info: FileTransferResult { file_name: name, size },
    })
}

fn safe_relative(path: &[u8]) -> AppResult<&str> {
    let path = std::str::from_utf8(path).map_err(|_| invalid())?;
    if path.is_empty()
        || path.starts_with('/')
        || path.contains(['\0', '\\', ':'])
        || path.split('/').any(|x| x == "..")
    {
        return Err(invalid());
    }
    Ok(path)
}

// Rebuild from validated entries. Never pass unchecked PAX path overrides,
// device nodes, or trailing archives to the daemon.
pub(super) fn restore(source: FileSource) -> AppResult<File> {
    use io::BufRead;
    let mut reader = BufReader::new(source.reader());
    let raw: Box<dyn Read> = if reader.fill_buf()?.starts_with(&[0x1f, 0x8b]) {
        Box::new(MultiGzDecoder::new(reader))
    } else {
        Box::new(reader)
    };
    let mut input = Archive::new(raw);
    let mut out = Builder::new(tempfile::tempfile()?);
    let mut seen = false;
    for entry in input.entries().map_err(|_| invalid())? {
        let mut entry = entry.map_err(|_| invalid())?;
        let name = safe_relative(&entry.path_bytes())?.to_owned();
        let old = entry.header();
        let kind = old.entry_type();
        let mut h = Header::new_gnu();
        h.set_entry_type(kind);
        h.set_size(entry.size());
        h.set_mode(old.mode()? & 0o7777);
        h.set_uid(old.uid()?);
        h.set_gid(old.gid()?);
        h.set_mtime(old.mtime()?);
        if !kind.is_dir() && name.split('/').all(|s| s.is_empty() || s == ".") {
            return Err(invalid());
        }
        if kind.is_file() {
            let mut content = (&mut entry).take(h.size()?);
            out.append_data(&mut h, name, &mut content)?;
            if content.limit() != 0 {
                return Err(invalid());
            }
        } else if kind.is_dir() && entry.size() == 0 {
            out.append_data(&mut h, name, io::empty())?;
        } else if (kind.is_symlink() || kind.is_hard_link()) && entry.size() == 0 {
            let target = entry.link_name_bytes().ok_or_else(invalid)?;
            out.append_link(&mut h, name, safe_relative(&target)?)?;
        } else {
            return Err(invalid());
        }
        seen = true;
    }
    // Drain gzip to verify CRC and reject non-padding after the end marker.
    let mut raw = input.into_inner();
    let mut buf = [0; 8192];
    loop {
        let n = raw.read(&mut buf).map_err(|_| invalid())?;
        if n == 0 {
            break;
        }
        if buf[..n].iter().any(|&b| b != 0) {
            return Err(invalid());
        }
    }
    if !seen {
        return Err(invalid());
    }
    let mut file = out.into_inner()?;
    file.rewind()?;
    Ok(file)
}
