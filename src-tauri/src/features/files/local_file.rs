use crate::{AppError, AppResult};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tokio::fs;

pub(super) async fn checked_file_path(app: &AppHandle, path: &str) -> AppResult<PathBuf> {
    let target = PathBuf::from(path);
    if !target.is_absolute() {
        return Err(AppError::validation("files.local_path_not_absolute"));
    }

    let Some(parent) = target.parent() else {
        return Err(AppError::validation("files.local_path_invalid"));
    };
    if !fs::try_exists(parent).await.unwrap_or(false) {
        return Err(AppError::validation("files.local_dir_missing"));
    }

    let parent = fs::canonicalize(parent).await?;
    let protected = [
        app.path().app_data_dir().ok(),
        app.path().app_local_data_dir().ok(),
        app.path().app_config_dir().ok(),
    ];
    if protected
        .iter()
        .flatten()
        .filter_map(|dir| dir.canonicalize().ok())
        .any(|dir| parent.starts_with(dir))
    {
        return Err(AppError::permission("files.local_path_forbidden"));
    }

    // 不跟随符号链接
    if let Ok(metadata) = fs::symlink_metadata(&target).await
        && metadata.file_type().is_symlink()
    {
        return Err(AppError::permission("files.local_path_symlink"));
    }

    let name = target
        .file_name()
        .ok_or_else(|| AppError::validation("files.local_path_invalid"))?;
    Ok(parent.join(name))
}
