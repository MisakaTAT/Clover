use crate::{
    AppError, AppResult,
    events::{ImageTaskFrame, ImageTransferProgress},
    utils::check_plain_file_name,
    utils::formatting::format_bytes_u64,
};
use bollard::query_parameters::ImportImageOptionsBuilder;
use futures_util::{Stream, StreamExt, TryStreamExt};
use std::{io::ErrorKind, path::Path};
use tauri::ipc::Channel;
use tokio::{fs::File, io::AsyncWriteExt};
use tokio_util::io::ReaderStream;

const REPORT_BYTES: u64 = 512 * 1024;

fn progress(output: &Channel<ImageTaskFrame>, bytes: u64, total: Option<u64>) {
    let _ = output.send(ImageTaskFrame::Transfer(ImageTransferProgress {
        transferred: format_bytes_u64(bytes),
        total: total.map(format_bytes_u64),
        percent: total
            .filter(|&n| n > 0)
            .map(|n| (bytes as f64 * 100.0 / n as f64).min(100.0)),
    }));
}

struct TransferProgress<F> {
    report: F,
    transferred: u64,
    emitted: u64,
}

impl<F: FnMut(u64)> TransferProgress<F> {
    fn new(mut report: F) -> Self {
        report(0);
        Self {
            report,
            transferred: 0,
            emitted: 0,
        }
    }
    fn advance(&mut self, size: usize, total: Option<u64>) {
        self.transferred += size as u64;
        if self.transferred - self.emitted >= REPORT_BYTES || total == Some(self.transferred) {
            self.emit();
        }
    }
    fn emit(&mut self) {
        self.emitted = self.transferred;
        (self.report)(self.transferred);
    }
}

pub(super) fn upload(
    file: File,
    total: u64,
    output: &Channel<ImageTaskFrame>,
) -> impl Stream<Item = std::io::Result<bytes::Bytes>> + Send + 'static + use<> {
    let output = output.clone();
    let mut meter = TransferProgress::new(move |bytes| progress(&output, bytes, Some(total)));
    ReaderStream::with_capacity(file, 64 * 1024).inspect_ok(move |chunk| meter.advance(chunk.len(), Some(total)))
}

pub(super) async fn export_image(
    client: &crate::docker::client::DockerClient,
    image_id: &str,
    directory: &str,
    file_name: &str,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let directory = Path::new(directory.trim());
    ensure_export_directory(directory).await?;
    check_plain_file_name(file_name.trim(), "image.export_file_name_invalid")?;
    let destination = directory.join(ensure_tar_extension(file_name.trim()));
    if tokio::fs::try_exists(&destination).await? {
        return Err(AppError::conflict("image.export_exists"));
    }
    let total = client
        .docker()
        .await?
        .inspect_image(image_id, None::<bollard::query_parameters::InspectImageOptions>)
        .await?
        .size
        .and_then(|n| u64::try_from(n).ok());
    let streaming = client.docker_streaming().await?;
    let stream = streaming
        .export_image(image_id, None::<bollard::query_parameters::ExportImageOptions>)
        .map_err(AppError::from);
    save_archive(&destination, stream, |bytes| progress(output, bytes, total)).await
}

async fn save_archive(
    path: &Path,
    mut stream: impl Stream<Item = AppResult<bytes::Bytes>> + Unpin,
    report: impl FnMut(u64),
) -> AppResult<()> {
    // Dropping this future on cancellation also removes the incomplete archive.
    let (file, temp) = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))
        .map_err(export_error)?
        .into_parts();
    let mut file = File::from_std(file);
    let mut meter = TransferProgress::new(report);
    while let Some(chunk) = stream.next().await {
        let bytes = chunk?;
        file.write_all(&bytes)
            .await
            .map_err(|e| AppError::internal("image.export_write_failed").with_source(e))?;
        meter.advance(bytes.len(), None);
    }
    file.flush()
        .await
        .map_err(|e| AppError::internal("image.export_flush_failed").with_source(e))?;
    drop(file);
    temp.persist_noclobber(path).map_err(|e| export_error(e.error))?;
    meter.emit();
    Ok(())
}

fn export_error(error: std::io::Error) -> AppError {
    match error.kind() {
        ErrorKind::AlreadyExists => AppError::conflict("image.export_exists"),
        ErrorKind::PermissionDenied => AppError::permission("image.export_permission_denied"),
        _ => AppError::internal("image.export_open_failed").with_source(error),
    }
}

pub(super) async fn import_image(
    docker: &bollard::Docker,
    path: &str,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let path = Path::new(path.trim());
    let file = File::open(path).await.map_err(|e| match e.kind() {
        ErrorKind::NotFound => AppError::validation("image.import_file_missing"),
        ErrorKind::PermissionDenied => AppError::permission("image.import_file_denied"),
        _ => AppError::internal("image.import_open_failed").with_source(e),
    })?;
    let metadata = file.metadata().await?;
    if !metadata.is_file() {
        return Err(AppError::validation("image.import_file_invalid"));
    }
    let mut stream = docker.import_image_stream(
        ImportImageOptionsBuilder::default().build(),
        upload(file, metadata.len(), output),
        None,
    );
    while let Some(event) = stream.next().await {
        let event = event?;
        if let Some(error) = event.error_detail {
            return Err(AppError::unavailable("image.import_failed").with_detail(error.message.unwrap_or_default()));
        }
        if let Some(text) = event.stream {
            let _ = output.send(ImageTaskFrame::Output(text));
        }
    }
    Ok(())
}

async fn ensure_export_directory(path: &Path) -> AppResult<()> {
    let metadata = tokio::fs::metadata(path).await.map_err(|error| match error.kind() {
        ErrorKind::NotFound => AppError::validation("image.export_dir_missing"),
        _ => export_error(error),
    })?;
    if !metadata.is_dir() {
        return Err(AppError::validation("image.export_dir_invalid"));
    }
    Ok(())
}

fn ensure_tar_extension(file_name: &str) -> String {
    if file_name.to_ascii_lowercase().ends_with(".tar") {
        file_name.to_string()
    } else {
        format!("{file_name}.tar")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_file_names_that_escape_the_directory() {
        assert!(check_plain_file_name("../evil", "image.export_file_name_invalid").is_err());
        assert!(check_plain_file_name("a/b", "image.export_file_name_invalid").is_err());
        assert!(check_plain_file_name("a\\b", "image.export_file_name_invalid").is_err());
        assert!(check_plain_file_name("", "image.export_file_name_invalid").is_err());
        assert!(check_plain_file_name("..", "image.export_file_name_invalid").is_err());
    }

    #[test]
    fn accepts_plain_file_names() {
        assert!(check_plain_file_name("nginx.tar", "image.export_file_name_invalid").is_ok());
        assert!(check_plain_file_name("my image 1", "image.export_file_name_invalid").is_ok());
        assert_eq!(ensure_tar_extension("nginx"), "nginx.tar");
        assert_eq!(ensure_tar_extension("nginx.tar"), "nginx.tar");
    }

    #[tokio::test]
    async fn cancelled_export_leaves_no_partial_file() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("app.tar");
        let mut pending = Box::pin(save_archive(&dest, futures_util::stream::pending(), |_| {}));
        assert!(futures_util::poll!(&mut pending).is_pending());
        drop(pending);
        assert_eq!(dir.path().read_dir().unwrap().count(), 0);
    }

    #[tokio::test]
    async fn export_never_overwrites_an_existing_archive() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("app.tar");
        let write = |data| {
            save_archive(
                &dest,
                futures_util::stream::iter([Ok(bytes::Bytes::from_static(data))]),
                |_| {},
            )
        };
        write(b"first").await.unwrap();
        assert_eq!(write(b"second").await.unwrap_err().code, "image.export_exists");
        assert_eq!(std::fs::read(dest).unwrap(), b"first");
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }
}
