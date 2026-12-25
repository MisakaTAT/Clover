use crate::{AppError, AppResult};
use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tokio::fs;

pub(super) async fn checked_file_path<'a>(app: &AppHandle, path: &'a str) -> AppResult<(PathBuf, &'a str)> {
    let target = Path::new(path);
    if !target.is_absolute() {
        return Err(AppError::validation("files.local_path_not_absolute"));
    }

    let Some(parent) = target.parent() else {
        return Err(AppError::validation("files.local_path_invalid"));
    };
    let parent = fs::canonicalize(parent).await.map_err(|error| match error.kind() {
        ErrorKind::NotFound => AppError::validation("files.local_dir_missing"),
        _ => error.into(),
    })?;
    let paths = app.path();
    for dir in [paths.app_data_dir(), paths.app_local_data_dir(), paths.app_config_dir()] {
        let dir = dir.map_err(|error| AppError::internal("files.local_path_invalid").with_source(error))?;
        match fs::canonicalize(dir).await {
            Ok(dir) if parent.starts_with(&dir) => return Err(AppError::permission("files.local_path_forbidden")),
            Ok(_) => (),
            Err(error) if error.kind() == ErrorKind::NotFound => (),
            Err(error) => return Err(error.into()),
        }
    }

    // 不跟随符号链接
    if let Ok(metadata) = fs::symlink_metadata(target).await
        && metadata.file_type().is_symlink()
    {
        return Err(AppError::permission("files.local_path_symlink"));
    }

    let name = target
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::validation("files.local_path_invalid"))?;
    Ok((parent, name))
}
