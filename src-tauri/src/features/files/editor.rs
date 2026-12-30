use super::{FileTarget, FileVersion, FileWriteInput, digest};
use crate::{AppError, AppResult, AppState};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::SystemTime,
};
use tokio::sync::Mutex;

pub(super) struct ExternalEditor {
    _dir: tempfile::TempDir,
    local_path: PathBuf,
    env: String,
    target: FileTarget,
    path: String,
    state: Mutex<SyncState>,
}

impl tauri::Resource for ExternalEditor {}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Revision {
    modified: SystemTime,
    size: u64,
}

struct SyncState {
    synced: FileVersion,
    revision: Option<Revision>,
    pending: Option<Revision>,
}

async fn revision(path: &Path) -> AppResult<Revision> {
    let metadata = tokio::fs::symlink_metadata(path).await?;
    if !metadata.is_file() {
        return Err(AppError::validation("files.not_file"));
    }
    Ok(Revision {
        modified: metadata.modified()?,
        size: metadata.len(),
    })
}

pub(super) fn pick_editor(app: &tauri::AppHandle) -> AppResult<Option<PathBuf>> {
    use tauri_plugin_dialog::DialogExt;
    let dialog = app.dialog().file();
    #[cfg(target_os = "macos")]
    let dialog = dialog
        .set_directory("/Applications")
        .add_filter("Applications", &["app"]);
    #[cfg(target_os = "windows")]
    let dialog = dialog.add_filter("Applications", &["exe"]);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let dialog = dialog.set_directory("/usr/bin");
    let Some(file) = dialog.blocking_pick_file() else {
        return Ok(None);
    };
    let path = file
        .into_path()
        .map_err(|_| AppError::validation("files.editor_unavailable"))?;
    if !path.is_absolute() {
        return Err(AppError::validation("files.editor_unavailable"));
    }
    Ok(Some(path))
}

fn launch(path: &Path, editor: Option<&Path>) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        let mut open = Command::new("/usr/bin/open");
        if let Some(app) = editor {
            open.arg("-a").arg(app);
        } else {
            open.arg("-t");
        }
        let status = open.arg(path).status()?;
        if !status.success() {
            return Err(std::io::Error::other(status.to_string()));
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut command = match editor {
            Some(executable) => Command::new(executable),
            #[cfg(target_os = "windows")]
            None => Command::new("notepad"),
            #[cfg(not(target_os = "windows"))]
            None => {
                // Open scripts as text, regardless of their filename association.
                let output = Command::new("xdg-mime")
                    .args(["query", "default", "text/plain"])
                    .output()?;
                let desktop = String::from_utf8_lossy(&output.stdout);
                if !output.status.success() || desktop.trim().is_empty() {
                    return Err(std::io::Error::other("No default text editor"));
                }
                let mut launcher = Command::new("gtk-launch");
                launcher.arg(desktop.trim());
                launcher
            }
        };
        let mut child = command.arg(path).spawn()?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    Ok(())
}

fn document_path(dir: &Path, remote: &str) -> AppResult<PathBuf> {
    let name = remote.rsplit('/').next().unwrap_or_default();
    crate::utils::check_plain_file_name(name, "files.path")?;
    #[cfg(windows)]
    if name.contains(':') || name.ends_with([' ', '.']) {
        return Err(AppError::validation("files.path"));
    }
    Ok(dir.join(name))
}

impl ExternalEditor {
    pub(super) fn open(
        env: String,
        target: FileTarget,
        input: FileWriteInput,
        editor: Option<&Path>,
    ) -> AppResult<Self> {
        let remote = super::normalize_posix_path(&input.path)?;
        let mut builder = tempfile::Builder::new();
        builder.prefix("clover-edit-");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(fs::Permissions::from_mode(0o700));
        }
        let dir = builder.tempdir()?;
        let path = document_path(dir.path(), &remote)?;
        fs::write(&path, &input.content)?;
        launch(&path, editor).map_err(|e| AppError::unavailable("files.editor_unavailable").with_source(e))?;
        Ok(Self {
            _dir: dir,
            local_path: path,
            env,
            target,
            path: remote,
            state: Mutex::new(SyncState {
                synced: input.version,
                revision: None,
                pending: None,
            }),
        })
    }

    pub(super) async fn sync(&self, ctx: &AppState, finish: bool) -> AppResult<Option<FileWriteInput>> {
        let mut state = self.state.lock().await;
        let path = &self.local_path;
        let current = revision(path).await?;
        // Editors may truncate and rewrite, or atomically replace the file. Wait for a stable revision.
        if !finish && (state.revision == Some(current) || state.pending.replace(current) != Some(current)) {
            return Ok(None);
        }
        let content = tokio::fs::read_to_string(path).await.map_err(|error| {
            if error.kind() == std::io::ErrorKind::InvalidData {
                AppError::validation("files.editor_text")
            } else {
                error.into()
            }
        })?;
        if content.contains('\0') || revision(path).await? != current {
            return Err(AppError::validation("files.editor_text"));
        }
        if digest(content.as_bytes()) == state.synced.sha256 {
            state.revision = Some(current);
            return Ok(None);
        }
        let input = FileWriteInput {
            path: self.path.clone(),
            content: content.clone(),
            version: state.synced.clone(),
        };
        state.synced = self.target.write(ctx, &self.env, input).await?;
        state.revision = Some(current);
        Ok(Some(FileWriteInput {
            content,
            path: self.path.clone(),
            version: state.synced.clone(),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_original_names_inside_the_session_directory() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        for name in ["compose.prod.yml", ".env", "Dockerfile", "服务 配置.json"] {
            let local = document_path(dir.path(), &format!("/etc/app/{name}"))?;
            assert_eq!(local, dir.path().join(name));
        }
        for bad in ["/etc/..", "/etc/.", "/etc/", r"/etc/..\escape"] {
            assert!(document_path(dir.path(), bad).is_err());
        }
        Ok(())
    }
}
