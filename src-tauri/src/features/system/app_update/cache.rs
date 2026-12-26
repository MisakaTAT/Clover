use std::{
    io::{self, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::Update;

pub(super) fn path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("updates").join("pending"))
}

pub(super) async fn clear(path: &Path) {
    if let Err(error) = tokio::fs::remove_file(path).await
        && error.kind() != io::ErrorKind::NotFound
    {
        log::warn!("unable to clear cached update package; error_kind={}", error.kind());
    }
}

// A single file is shared across channels. Only the signature from a fresh lookup can authorize reuse.
pub(super) async fn read(path: &Path, update: &Update) -> io::Result<Option<Vec<u8>>> {
    let bytes = match tokio::fs::read(path).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let update = update.clone();
    match tokio::task::spawn_blocking(move || update.verify(&bytes).map(|_| bytes)).await? {
        Ok(bytes) => Ok(Some(bytes)),
        Err(_) => {
            log::warn!("cached update package signature is invalid");
            clear(path).await;
            Ok(None)
        }
    }
}

pub(super) async fn write(path: PathBuf, bytes: Vec<u8>) -> io::Result<()> {
    tokio::task::spawn_blocking(move || {
        let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
        std::fs::create_dir_all(dir)?;
        let mut temp = tempfile::NamedTempFile::new_in(dir)?;
        temp.write_all(&bytes)?;
        temp.persist(path).map_err(|e| e.error)?;
        Ok(())
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn replaces_cached_package_and_only_removes_that_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("updates/pending");
        write(file.clone(), vec![1, 2, 3]).await.unwrap();
        write(file.clone(), vec![4]).await.unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), [4]);
        clear(&file).await;
        assert_eq!(file.parent().unwrap().read_dir().unwrap().count(), 0);
    }
}
