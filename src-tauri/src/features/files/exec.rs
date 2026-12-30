use super::*;
use bollard::exec::CreateExecOptions;
use std::time::Duration;

const EXEC_READ_TIMEOUT: Duration = Duration::from_secs(90);

// Pass the path only as $1. Glob dotfiles explicitly and delimit fields with
// NUL so whitespace, quotes and newlines in names are not shell syntax.
const LIST: &str = r#"
cd "$1" || exit 1
[ -r . ] || exit 1
for f in ./* ./.[!.]* ./..?*; do
  [ -e "$f" ] || [ -L "$f" ] || continue
  meta=$(stat -c '%f %s %Y' "$f") || exit 1
  printf '%s\0%s\0' "$meta" "${f#./}"
  if [ -L "$f" ]; then readlink -n "$f" || exit 1; fi
  printf '\0'
done
"#;

fn failed() -> AppError {
    AppError::unavailable("files.exec")
}

impl Session {
    pub(super) async fn exec_list(&self, dir: &str) -> AppResult<Vec<FileEntry>> {
        let path = self.physical(dir);
        let bytes = self.exec(vec!["sh", "-c", LIST, "sh", &path]).await?;
        parse(&bytes, dir)
    }

    pub(super) async fn exec(&self, args: Vec<&str>) -> AppResult<Vec<u8>> {
        let exec = self
            .docker
            .create_exec(
                &self.id,
                CreateExecOptions {
                    cmd: Some(args),
                    attach_stdout: Some(true),
                    attach_stderr: Some(true),
                    ..Default::default()
                },
            )
            .await?;
        let mut socket = self
            .transport
            .open_hijack_json(
                hyper::Method::POST,
                &format!("/exec/{}/start", exec.id),
                &serde_json::json!({"Detach":false,"Tty":false}),
            )
            .await?;
        let mut bytes = Vec::new();
        let mut buf = [0; 8192];
        loop {
            let n = tokio::time::timeout(EXEC_READ_TIMEOUT, socket.read(&mut buf))
                .await
                .map_err(|_| {
                    AppError::timeout("docker.hijack_timeout")
                        .with_detail(format!(
                            "Container file command output was idle for {} seconds",
                            EXEC_READ_TIMEOUT.as_secs()
                        ))
                        .retryable(true)
                })??;
            if n == 0 {
                break;
            }
            bytes.try_reserve(n).map_err(std::io::Error::other)?;
            bytes.extend_from_slice(&buf[..n]);
        }
        let status = self.docker.inspect_exec(&exec.id).await?;
        if status.running == Some(true) || status.exit_code != Some(0) {
            return Err(failed());
        }
        // Docker multiplexes non-TTY output using an 8-byte header per frame.
        let mut read = 0;
        let mut written = 0;
        while read < bytes.len() {
            let (head, rest) = bytes[read..].split_at_checked(8).ok_or_else(failed)?;
            let len = u32::from_be_bytes(head[4..8].try_into().unwrap()) as usize;
            if len > rest.len() {
                return Err(failed());
            }
            read += 8;
            if head[0] == 1 {
                bytes.copy_within(read..read + len, written);
                written += len;
            }
            read += len;
        }
        bytes.truncate(written);
        Ok(bytes)
    }
}

fn parse(data: &[u8], dir: &str) -> AppResult<Vec<FileEntry>> {
    let mut entries = Vec::new();
    let mut fields = std::str::from_utf8(data).map_err(|_| failed())?.split_terminator('\0');
    while let Some(meta) = fields.next() {
        let mut parts = meta.split_whitespace();
        let bits = u32::from_str_radix(parts.next().ok_or_else(failed)?, 16).map_err(|_| failed())?;
        let size = parts.next().and_then(|x| x.parse().ok()).ok_or_else(failed)?;
        let time = parts.next().and_then(|x| x.parse().ok()).ok_or_else(failed)?;
        let name = fields.next().ok_or_else(failed)?;
        check_plain_file_name(name, "files.path")?;
        let link = fields.next().ok_or_else(failed)?;
        entries.push(FileEntry {
            name: name.into(),
            path: join(dir, name),
            kind: match bits & 0o170000 {
                0o100000 => FileEntryKind::File,
                0o040000 => FileEntryKind::Directory,
                0o120000 => FileEntryKind::Symlink,
                _ => FileEntryKind::Other,
            },
            size,
            mode: format!("{:04o}", bits & 0o7777),
            modified_at: timestamp(time),
            link_target: (!link.is_empty()).then(|| link.into()),
        });
    }
    Ok(entries)
}
