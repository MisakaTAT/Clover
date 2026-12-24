use crate::{
    AppError, AppResult,
    docker::client::map_bollard_error,
    events::{ImageTaskFrame, ImageTransferProgress},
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

pub(super) fn upload(
    file: File,
    total: u64,
    output: &Channel<ImageTaskFrame>,
) -> impl Stream<Item = std::io::Result<bytes::Bytes>> + Send + 'static + use<> {
    let output = output.clone();
    let mut transferred = 0;
    let mut emitted = 0;
    progress(&output, 0, Some(total));
    ReaderStream::with_capacity(file, 64 * 1024).inspect_ok(move |chunk| {
        transferred += chunk.len() as u64;
        if transferred - emitted >= REPORT_BYTES || transferred == total {
            emitted = transferred;
            progress(&output, transferred, Some(total));
        }
    })
}

pub(super) async fn export_image(
    docker: &bollard::Docker,
    image_id: &str,
    directory: &str,
    file_name: &str,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let directory = Path::new(directory.trim());
    ensure_export_directory(directory)?;
    ensure_plain_file_name(file_name.trim())?;
    let destination = directory.join(ensure_tar_extension(file_name.trim()));
    if destination.try_exists()? {
        return Err(AppError::conflict("image.export_exists"));
    }
    let total = docker
        .inspect_image(image_id, None::<bollard::query_parameters::InspectImageOptions>)
        .await
        .map_err(map_bollard_error)?
        .size
        .and_then(|n| u64::try_from(n).ok());
    let stream = docker
        .export_image(image_id, None::<bollard::query_parameters::ExportImageOptions>)
        .map_err(map_bollard_error);
    save_archive(&destination, stream, |bytes| progress(output, bytes, total)).await
}

async fn save_archive(
    path: &Path,
    mut stream: impl Stream<Item = AppResult<bytes::Bytes>> + Unpin,
    mut report: impl FnMut(u64),
) -> AppResult<()> {
    // Dropping this future on cancellation also removes the incomplete archive.
    let (file, temp) = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))
        .map_err(export_error)?
        .into_parts();
    let mut file = File::from_std(file);
    let mut transferred = 0;
    let mut emitted = 0;
    report(0);
    while let Some(chunk) = stream.next().await {
        let bytes = chunk?;
        file.write_all(&bytes)
            .await
            .map_err(|e| AppError::internal("image.export_write_failed").with_source(e))?;
        transferred += bytes.len() as u64;
        if transferred - emitted >= REPORT_BYTES {
            emitted = transferred;
            report(transferred);
        }
    }
    file.flush()
        .await
        .map_err(|e| AppError::internal("image.export_flush_failed").with_source(e))?;
    drop(file);
    temp.persist_noclobber(path).map_err(|e| export_error(e.error))?;
    report(transferred);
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
    let total = ensure_import_file(path).await?;
    let file = File::open(path).await.map_err(|e| match e.kind() {
        ErrorKind::NotFound => AppError::validation("image.import_file_missing"),
        ErrorKind::PermissionDenied => AppError::permission("image.import_file_denied"),
        _ => AppError::internal("image.import_open_failed").with_source(e),
    })?;
    let mut stream = docker.import_image_stream(
        ImportImageOptionsBuilder::default().build(),
        upload(file, total, output),
        None,
    );
    while let Some(event) = stream.next().await {
        let event = event.map_err(map_bollard_error)?;
        if let Some(error) = event.error_detail {
            return Err(AppError::unavailable("image.import_failed").with_detail(error.message.unwrap_or_default()));
        }
        if let Some(text) = event.stream {
            let _ = output.send(ImageTaskFrame::Output(text));
        }
    }
    Ok(())
}

fn ensure_export_directory(path: &Path) -> AppResult<()> {
    if !path.exists() {
        return Err(AppError::validation("image.export_dir_missing"));
    }
    if !path.is_dir() {
        return Err(AppError::validation("image.export_dir_invalid"));
    }
    Ok(())
}

async fn ensure_import_file(path: &Path) -> AppResult<u64> {
    let metadata = tokio::fs::metadata(path).await.map_err(|e| match e.kind() {
        ErrorKind::NotFound => AppError::validation("image.import_file_missing"),
        ErrorKind::PermissionDenied => AppError::permission("image.import_file_denied"),
        _ => AppError::internal("image.import_stat_failed").with_source(e),
    })?;
    if !metadata.is_file() {
        return Err(AppError::validation("image.import_file_invalid"));
    }
    Ok(metadata.len())
}

/// 文件名是表单里的自由文本，必须挡住路径分隔符和 `..`，否则能写到所选目录之外。
fn ensure_plain_file_name(file_name: &str) -> AppResult<()> {
    let invalid = file_name.is_empty()
        || file_name == "."
        || file_name == ".."
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains('\0');
    if invalid {
        return Err(AppError::validation("image.export_file_name_invalid"));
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
        assert!(ensure_plain_file_name("../evil").is_err());
        assert!(ensure_plain_file_name("a/b").is_err());
        assert!(ensure_plain_file_name("a\\b").is_err());
        assert!(ensure_plain_file_name("").is_err());
        assert!(ensure_plain_file_name("..").is_err());
    }

    #[test]
    fn accepts_plain_file_names() {
        assert!(ensure_plain_file_name("nginx.tar").is_ok());
        assert!(ensure_plain_file_name("my image 1").is_ok());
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
