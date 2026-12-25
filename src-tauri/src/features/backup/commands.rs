use super::types::*;
use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn export_config_backup(
    ctx: State<'_, Arc<AppState>>,
    input: ExportBackupInput,
) -> AppResult<ExportBackupResult> {
    super::export_config_backup(&ctx, input).await
}

#[tauri::command]
pub async fn preview_config_backup(
    ctx: State<'_, Arc<AppState>>,
    file_path: String,
    passphrase: String,
) -> AppResult<BackupPreview> {
    super::preview_config_backup(&ctx, file_path, passphrase).await
}

#[tauri::command]
pub async fn import_config_backup(
    ctx: State<'_, Arc<AppState>>,
    input: ImportBackupInput,
) -> AppResult<BackupImportResult> {
    super::import_config_backup(&ctx, input).await
}
