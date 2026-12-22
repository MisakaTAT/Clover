use crate::{
    AppError, AppResult, AppState,
    docker::client::map_bollard_error,
    events::{ImageExportProgress, ImageImportProgress},
    utils::formatting::format_bytes_u64,
};
use bollard::{
    models::ImageSummary,
    query_parameters::{ImportImageOptionsBuilder, ListImagesOptions},
};
use futures_util::{Stream, StreamExt};
use log::{debug, info};
use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
};
use tokio::{
    fs::{File, OpenOptions},
    io::{AsyncRead, AsyncWriteExt, ReadBuf},
};

const EXPORT_PROGRESS_EMIT_BYTES: u64 = 512 * 1024;

async fn resolve_image_size_hint(
    client: &crate::docker::client::DockerClient,
    image_id: &str,
) -> AppResult<Option<u64>> {
    let api: Vec<ImageSummary> = client
        .docker()
        .await?
        .list_images(None::<ListImagesOptions>)
        .await
        .map_err(map_bollard_error)?;
    Ok(api
        .into_iter()
        .find(|img| img.id == image_id)
        .and_then(|img| u64::try_from(img.size).ok()))
}

async fn export_image_stream(
    ctx: Arc<AppState>,
    export_id: String,
    env_id: String,
    image_id: String,
) -> AppResult<impl Stream<Item = AppResult<bytes::Bytes>> + Unpin + Send + 'static> {
    let env = ctx.environment_context(&env_id).await?;
    let total = resolve_image_size_hint(&env.docker, &image_id).await?;
    let docker = env.docker.docker_streaming().await?;
    let mut stream = docker
        .export_image(&image_id)
        .map(|chunk| chunk.map_err(map_bollard_error));
    let mut transferred = 0_u64;
    let mut emitted = 0_u64;
    emit_export_progress(&ctx, &export_id, &image_id, 0, total);

    Ok(futures_util::stream::poll_fn(move |cx| {
        let chunk = match stream.poll_next_unpin(cx) {
            Poll::Pending => return Poll::Pending,
            Poll::Ready(chunk) => chunk,
        };
        if let Some(Ok(bytes)) = &chunk {
            transferred = transferred.saturating_add(bytes.len() as u64);
        }
        if chunk.is_none() || transferred - emitted >= EXPORT_PROGRESS_EMIT_BYTES {
            emitted = transferred;
            emit_export_progress(&ctx, &export_id, &image_id, transferred, total);
        }
        Poll::Ready(chunk)
    }))
}

pub async fn export_image(
    ctx: &Arc<AppState>,
    export_id: String,
    env_id: String,
    image_id: String,
    directory: String,
    file_name: String,
) -> AppResult<()> {
    let directory = directory.trim();
    let file_name = file_name.trim();

    let export_dir = PathBuf::from(directory);
    ensure_export_directory(&export_dir)?;

    ensure_plain_file_name(file_name)?;
    let export_name = ensure_tar_extension(file_name);
    let export_path = export_dir.join(&export_name);
    info!(
        target: "clover_lib::features::images",
        "exporting image; export_id={} env_id={} image_id={} path={}",
        export_id,
        env_id,
        image_id,
        export_path.display()
    );

    let mut stream = export_image_stream(ctx.clone(), export_id.clone(), env_id.clone(), image_id.clone()).await?;
    let mut file = create_export_file(&export_path).await?;
    let result = async {
        while let Some(chunk) = stream.next().await {
            file.write_all(&chunk?)
                .await
                .map_err(|e| AppError::internal("image.export_write_failed").with_source(e))?;
        }
        file.flush()
            .await
            .map_err(|e| AppError::internal("image.export_flush_failed").with_source(e))?;
        Ok::<(), AppError>(())
    }
    .await;

    if let Err(error) = result {
        drop(file);
        let _ = tokio::fs::remove_file(&export_path).await;
        return Err(error);
    }

    info!(
        target: "clover_lib::features::images",
        "exported image; export_id={} env_id={} image_id={} path={}",
        export_id,
        env_id,
        image_id,
        export_path.display()
    );
    Ok(())
}

pub async fn import_image(ctx: &Arc<AppState>, import_id: String, env_id: String, file_path: String) -> AppResult<()> {
    let result = import_image_inner(ctx, import_id.clone(), env_id.clone(), file_path).await;

    crate::features::activity::audit(ctx, Some(&env_id), "image", Some(&import_id), "import", &result).await;
    result
}

async fn import_image_inner(
    ctx: &Arc<AppState>,
    import_id: String,
    env_id: String,
    file_path: String,
) -> AppResult<()> {
    let file_path = file_path.trim();

    let import_path = PathBuf::from(file_path);
    let file_name = import_path
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| String::from("image archive"));

    let total_bytes = ensure_import_file(&import_path).await?;
    let env = ctx.environment_context(&env_id).await?;
    info!(
        target: "clover_lib::features::images",
        "importing image; import_id={} env_id={} path={}",
        import_id,
        env_id,
        import_path.display()
    );

    let file = File::open(&import_path).await.map_err(|e| match e.kind() {
        ErrorKind::NotFound => AppError::validation("image.import_file_missing"),
        ErrorKind::PermissionDenied => AppError::permission("image.import_file_denied"),
        _ => AppError::internal("image.import_open_failed").with_source(e),
    })?;

    emit_import_progress(ctx, &import_id, &file_name, 0, Some(total_bytes));
    let progress_ctx = ctx.clone();
    let progress_import_id = import_id.clone();
    let progress_file_name = file_name.clone();
    let progress_reader = ProgressReader::new(file, EXPORT_PROGRESS_EMIT_BYTES, move |transferred| {
        emit_import_progress(
            &progress_ctx,
            &progress_import_id,
            &progress_file_name,
            transferred,
            Some(total_bytes),
        );
    });

    let docker = env.docker.docker_streaming().await?;
    let mut stream = docker.import_image_stream(
        ImportImageOptionsBuilder::default().quiet(true).build(),
        tokio_util::io::ReaderStream::new(progress_reader),
        None,
    );
    let mut output = String::new();
    while let Some(item) = stream.next().await {
        match item {
            Ok(item) => output.push_str(&format!("{item:?}\n")),
            Err(error) => return Err(map_bollard_error(error)),
        }
    }
    let output = output.trim();
    if !output.is_empty() {
        debug!(
            target: "clover_lib::features::images",
            "image import output; import_id={} env_id={} output={}",
            import_id,
            env_id,
            output
        );
    }

    info!(
        target: "clover_lib::features::images",
        "imported image; import_id={} env_id={} path={}",
        import_id,
        env_id,
        import_path.display()
    );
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

async fn create_export_file(path: &Path) -> AppResult<tokio::fs::File> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .await
        .map_err(|e| match e.kind() {
            ErrorKind::AlreadyExists => AppError::conflict("image.export_exists"),
            ErrorKind::PermissionDenied => AppError::permission("image.export_permission_denied"),
            _ => AppError::internal("image.export_open_failed").with_source(e),
        })
}

fn emit_export_progress(
    ctx: &AppState,
    export_id: &str,
    image_id: &str,
    transferred_bytes: u64,
    total_bytes: Option<u64>,
) {
    ctx.events.emit(ImageExportProgress {
        export_id: export_id.to_string(),
        image_id: image_id.to_string(),
        transferred: format_bytes_u64(transferred_bytes),
        total: total_bytes.map(format_bytes_u64),
        percent: total_bytes.map(|total| {
            if total == 0 {
                0.0
            } else {
                ((transferred_bytes as f64 / total as f64) * 100.0).clamp(0.0, 100.0)
            }
        }),
    });
}

fn emit_import_progress(
    ctx: &AppState,
    import_id: &str,
    file_name: &str,
    transferred_bytes: u64,
    total_bytes: Option<u64>,
) {
    ctx.events.emit(ImageImportProgress {
        import_id: import_id.to_string(),
        file_name: file_name.to_string(),
        transferred: format_bytes_u64(transferred_bytes),
        total: total_bytes.map(format_bytes_u64),
        percent: total_bytes.map(|total| {
            if total == 0 {
                0.0
            } else {
                ((transferred_bytes as f64 / total as f64) * 100.0).clamp(0.0, 100.0)
            }
        }),
    });
}

struct ProgressReader<R, F> {
    inner: R,
    on_progress: F,
    transferred: u64,
    next_report_bytes: u64,
    report_every_bytes: u64,
    finished: bool,
}

impl<R, F> ProgressReader<R, F> {
    fn new(inner: R, report_every_bytes: u64, on_progress: F) -> Self {
        Self {
            inner,
            on_progress,
            transferred: 0,
            next_report_bytes: report_every_bytes,
            report_every_bytes,
            finished: false,
        }
    }
}

impl<R, F> AsyncRead for ProgressReader<R, F>
where
    R: AsyncRead + Unpin,
    F: FnMut(u64) + Unpin,
{
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let poll = Pin::new(&mut self.inner).poll_read(cx, buf);
        match poll {
            Poll::Ready(Ok(())) => {
                let filled = buf.filled().len();
                let read = filled.saturating_sub(before) as u64;
                if read == 0 {
                    if !self.finished {
                        self.finished = true;
                        let transferred = self.transferred;
                        let on_progress = &mut self.on_progress;
                        (on_progress)(transferred);
                    }
                    return Poll::Ready(Ok(()));
                }

                self.transferred = self.transferred.saturating_add(read);
                if self.transferred >= self.next_report_bytes {
                    self.next_report_bytes = self.transferred.saturating_add(self.report_every_bytes);
                    let transferred = self.transferred;
                    let on_progress = &mut self.on_progress;
                    (on_progress)(transferred);
                }
                Poll::Ready(Ok(()))
            }
            other => other,
        }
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
}
