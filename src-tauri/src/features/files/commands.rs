use super::editor::ExternalEditor;
use crate::{
    AppError, AppResult, AppState,
    features::files::types::*,
    features::files::{self, FileDownload, FileSource},
};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, Webview};
use tokio::io::AsyncWriteExt;

async fn open_source(app: &AppHandle, path: String) -> AppResult<(String, FileSource)> {
    let (parent, name) = super::local_file::checked_file_path(app, &path).await?;
    let file = tokio::fs::File::open(parent.join(name)).await?;
    if !file.metadata().await?.is_file() {
        return Err(AppError::validation("files.not_file"));
    }
    Ok((name.into(), FileSource::File(file.into_std().await)))
}

async fn save(app: &AppHandle, path: String, download: FileDownload) -> AppResult<FileTransferResult> {
    let (parent, name) = super::local_file::checked_file_path(app, &path).await?;
    let temp = tempfile::NamedTempFile::new_in(&parent)?;
    let mut out = tokio::fs::File::from_std(temp.reopen()?);
    let info = download.info.clone();
    let size = tokio::io::copy(&mut download.reader(), &mut out).await?;
    out.flush().await?;
    drop(out);
    if size != info.size {
        return Err(AppError::internal("files.write_failed"));
    }
    temp.persist(parent.join(name))
        .map_err(|e| AppError::internal("files.write_failed").with_source(e))?;
    Ok(info)
}

#[tauri::command]
pub async fn file_target_identity(
    env_id: String,
    target: FileTarget,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileTargetIdentity> {
    Ok(target.session(&ctx, &env_id).await?.identity)
}

#[tauri::command]
pub async fn list_files(
    env_id: String,
    target: FileTarget,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileList> {
    target.list(&ctx, &env_id, &path).await
}

#[tauri::command]
pub async fn read_file(
    env_id: String,
    target: FileTarget,
    path: String,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileReadResult> {
    target.read(&ctx, &env_id, &path).await
}

#[tauri::command]
pub async fn write_file(
    env_id: String,
    target: FileTarget,
    input: FileWriteInput,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileVersion> {
    target.write(&ctx, &env_id, input).await
}

#[tauri::command]
pub async fn open_external_editor(
    webview: Webview,
    env_id: String,
    target: FileTarget,
    input: FileWriteInput,
    choose_editor: bool,
) -> AppResult<Option<u32>> {
    let app = webview.app_handle().clone();
    let session = super::archive::blocking(move || {
        let editor = if choose_editor {
            let Some(path) = super::editor::pick_editor(&app)? else {
                return Ok(None);
            };
            Some(path)
        } else {
            None
        };
        ExternalEditor::open(env_id, target, input, editor.as_deref()).map(Some)
    })
    .await?;
    Ok(session.map(|editor| webview.resources_table().add(editor)))
}

#[tauri::command]
pub async fn sync_external_editor(
    webview: Webview,
    rid: u32,
    finish: bool,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<Option<FileWriteInput>> {
    let editor = webview
        .resources_table()
        .get::<ExternalEditor>(rid)
        .map_err(|_| AppError::not_found("files.editor_unavailable"))?;
    editor.sync(&ctx, finish).await
}

#[tauri::command]
pub async fn delete_path(
    env_id: String,
    target: FileTarget,
    path: String,
    identity: FileTargetIdentity,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    target.delete(&ctx, &env_id, &path, identity).await
}

#[tauri::command]
pub async fn mkdir(
    env_id: String,
    target: FileTarget,
    path: String,
    identity: FileTargetIdentity,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    target.mkdir(&ctx, &env_id, &path, identity).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn upload_file(
    env_id: String,
    target: FileTarget,
    dir_path: String,
    source: String,
    identity: FileTargetIdentity,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let (file_name, source) = open_source(&app, source).await?;
    target
        .upload(
            ctx.inner(),
            &env_id,
            &dir_path,
            (&file_name, source),
            identity,
            progress,
        )
        .await
}

#[tauri::command]
pub async fn download_file(
    env_id: String,
    target: FileTarget,
    path: String,
    destination: String,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<FileTransferResult> {
    save(
        &app,
        destination,
        target.download(ctx.inner(), &env_id, &path, progress).await?,
    )
    .await
}

#[tauri::command]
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
pub async fn restore_volume_archive(
    env_id: String,
    name: String,
    source: String,
    identity: FileTargetIdentity,
    progress: tauri::ipc::Channel<super::TransferProgress>,
    app: AppHandle,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let (_, source) = open_source(&app, source).await?;
    files::restore_volume(ctx.inner(), &env_id, &name, source, identity, progress).await
}

#[tauri::command]
pub async fn save_text_file(path: String, content: String, app: AppHandle) -> AppResult<()> {
    let (parent, name) = super::local_file::checked_file_path(&app, &path).await?;
    tokio::fs::write(parent.join(name), content)
        .await
        .map_err(|e| AppError::internal("files.write_failed").with_source(e))
}
