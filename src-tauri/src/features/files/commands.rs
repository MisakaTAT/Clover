use crate::{
    AppError, AppResult, AppState,
    features::files::types::*,
    features::files::{self, FileDownload, FileSource, FileTarget},
};
use std::sync::Arc;
use tauri::{AppHandle, State};
use tokio::io::AsyncWriteExt;

async fn open_source(app: &AppHandle, path: String) -> AppResult<(String, FileSource)> {
    let path = super::local_file::checked_file_path(app, &path).await?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::validation("files.path"))?;
    if !tokio::fs::metadata(&path).await?.is_file() {
        return Err(AppError::validation("files.not_file"));
    }
    Ok((
        name.into(),
        FileSource::File(tokio::fs::File::open(&path).await?.into_std().await),
    ))
}

async fn save(app: &AppHandle, path: String, download: FileDownload) -> AppResult<FileTransferResult> {
    let target = super::local_file::checked_file_path(app, &path).await?;
    let temp = tempfile::NamedTempFile::new_in(target.parent().ok_or_else(|| AppError::validation("files.path"))?)?;
    let mut out = tokio::fs::File::from_std(temp.reopen()?);
    let info = download.info.clone();
    let size = tokio::io::copy(&mut download.reader(), &mut out).await?;
    out.flush().await?;
    drop(out);
    if size != info.size {
        return Err(AppError::internal("files.write_failed"));
    }
    temp.persist(target)
        .map_err(|e| AppError::internal("files.write_failed").with_source(e))?;
    Ok(info)
}

#[tauri::command]
#[specta::specta]
pub async fn list_container_files(
    env_id: String,
    container_id: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<FileEntry>> {
    FileTarget::Container(container_id).list(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn read_container_file(
    env_id: String,
    container_id: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileReadResult> {
    FileTarget::Container(container_id).read(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn write_container_file(
    env_id: String,
    container_id: String,
    input: FileWriteInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    FileTarget::Container(container_id).write(&ctx, &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_container_path(
    env_id: String,
    container_id: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    FileTarget::Container(container_id).delete(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn mkdir_container_dir(
    env_id: String,
    container_id: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    FileTarget::Container(container_id).mkdir(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn upload_container_file(
    env_id: String,
    container_id: String,
    dir_path: String,
    source: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let (file_name, source) = open_source(&app, source).await?;
    FileTarget::Container(container_id)
        .upload(ctx.inner(), &env_id, &dir_path, &file_name, source, progress)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn download_container_file(
    env_id: String,
    container_id: String,
    path: String,
    destination: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileTransferResult> {
    save(
        &app,
        destination,
        FileTarget::Container(container_id)
            .download(ctx.inner(), &env_id, &path, progress)
            .await?,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_volume_files(
    env_id: String,
    name: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Vec<FileEntry>> {
    FileTarget::Volume(name).list(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn read_volume_file(
    env_id: String,
    name: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileReadResult> {
    FileTarget::Volume(name).read(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn write_volume_file(
    env_id: String,
    name: String,
    input: FileWriteInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    FileTarget::Volume(name).write(&ctx, &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_volume_path(
    env_id: String,
    name: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    FileTarget::Volume(name).delete(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn mkdir_volume_dir(
    env_id: String,
    name: String,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    FileTarget::Volume(name).mkdir(&ctx, &env_id, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn upload_volume_file(
    env_id: String,
    name: String,
    dir_path: String,
    source: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let (file_name, source) = open_source(&app, source).await?;
    FileTarget::Volume(name)
        .upload(ctx.inner(), &env_id, &dir_path, &file_name, source, progress)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn download_volume_file(
    env_id: String,
    name: String,
    path: String,
    destination: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileTransferResult> {
    save(
        &app,
        destination,
        FileTarget::Volume(name)
            .download(ctx.inner(), &env_id, &path, progress)
            .await?,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn backup_volume_tar_gz(
    env_id: String,
    name: String,
    destination: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileTransferResult> {
    save(
        &app,
        destination,
        files::backup_volume(ctx.inner(), &env_id, &name, progress).await?,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn restore_volume_archive(
    env_id: String,
    name: String,
    source: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let (_, source) = open_source(&app, source).await?;
    files::restore_volume(ctx.inner(), &env_id, &name, source, progress).await
}

#[tauri::command]
#[specta::specta]
pub async fn save_text_file(path: String, content: String, app: AppHandle) -> AppResult<()> {
    let target = super::local_file::checked_file_path(&app, &path).await?;
    tokio::fs::write(target, content)
        .await
        .map_err(|e| AppError::internal("files.write_failed").with_source(e))
}
