use super::{activity, invalid, validate_branch};
use crate::features::network_settings::{self, ProxyScope};
use crate::{AppError, AppResult, AppState, crypto, db, features::gitops::types::*};
use git2::{Cred, CredentialType, Direction, FetchOptions, ProxyOptions, Remote, RemoteCallbacks, Repository};
use std::path::Path;
use uuid::Uuid;

#[derive(sqlx::FromRow)]
struct Stored {
    #[sqlx(flatten)]
    summary: GitRepositorySummary,
    secret_enc: Option<String>,
}

async fn load(ctx: &AppState, id: &str) -> AppResult<Stored> {
    sqlx::query_as("SELECT * FROM git_repositories WHERE id=?")
        .bind(id)
        .fetch_optional(&ctx.db)
        .await?
        .ok_or_else(|| AppError::not_found("gitops.repository_missing"))
}

pub async fn list_git_repositories(ctx: &AppState) -> AppResult<Vec<GitRepositorySummary>> {
    Ok(sqlx::query_as(
        "SELECT id,name,url,default_branch,auth_type,username,created_at,updated_at
         FROM git_repositories ORDER BY name",
    )
    .fetch_all(&ctx.db)
    .await?)
}

pub async fn create_git_repository(ctx: &AppState, input: GitRepositoryInput) -> AppResult<GitRepositorySummary> {
    let id = Uuid::new_v4().to_string();
    activity::audited(
        ctx,
        None,
        "git_repository",
        Some(&id),
        "create",
        save(ctx, &id, input, false),
    )
    .await
}

pub async fn update_git_repository(
    ctx: &AppState,
    id: &str,
    input: GitRepositoryInput,
) -> AppResult<GitRepositorySummary> {
    let _guard = ctx.runtime.git_caches.acquire(id).await;
    activity::audited(
        ctx,
        None,
        "git_repository",
        Some(id),
        "update",
        save(ctx, id, input, true),
    )
    .await
}

fn valid_url(url: &str, auth: GitAuthType) -> bool {
    if url.chars().any(char::is_control) || url.contains(['?', '#']) {
        return false;
    }
    if auth == GitAuthType::None && Path::new(url).is_absolute() {
        return true;
    }
    if auth == GitAuthType::SshKey && !url.contains("://") {
        return url
            .split_once(':')
            .is_some_and(|(host, path)| !host.is_empty() && !host.contains(['/', ' ', '\\']) && !path.is_empty());
    }
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.password().is_some() || url.contains('\\') || !url.contains("://") {
        return false;
    }
    match (auth, parsed.scheme()) {
        (GitAuthType::None, "file") => parsed.to_file_path().is_ok(),
        (GitAuthType::None, "https" | "http") | (GitAuthType::HttpsToken, "https") => {
            parsed.username().is_empty() && parsed.host().is_some()
        }
        (GitAuthType::SshKey, "ssh") => parsed.host().is_some(),
        _ => false,
    }
}

async fn save(ctx: &AppState, id: &str, input: GitRepositoryInput, edit: bool) -> AppResult<GitRepositorySummary> {
    let name = input.name.trim();
    let url = input.url.trim();
    let username = input.username.as_deref().map(str::trim).filter(|s| !s.is_empty());
    if name.is_empty() || !valid_url(url, input.auth_type) || username.is_some_and(|u| u.chars().any(char::is_control))
    {
        return Err(invalid());
    }
    validate_branch(&input.default_branch)?;
    let old = if edit { Some(load(ctx, id).await?) } else { None };
    let now = db::now();
    let created_at = old
        .as_ref()
        .map_or_else(|| now.clone(), |r| r.summary.created_at.clone());
    let encrypted = if input.auth_type == GitAuthType::None {
        None
    } else if let Some(secret) = input.secret.filter(|s| !s.trim().is_empty() && !s.contains('\0')) {
        Some(crypto::encrypt_string(&ctx.secrets.master_key()?, &secret)?)
    } else {
        // Never send a saved credential to a replacement remote.
        Some(
            old.filter(|r| r.summary.auth_type == input.auth_type && r.summary.url == url)
                .and_then(|r| r.secret_enc)
                .ok_or_else(|| AppError::validation("gitops.secret_required"))?,
        )
    };
    let query = if edit {
        "UPDATE git_repositories SET name=?, url=?, default_branch=?, auth_type=?,
         username=?, secret_enc=?, updated_at=? WHERE id=?"
    } else {
        "INSERT INTO git_repositories(name,url,default_branch,auth_type,username,secret_enc,updated_at,id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?)"
    };
    let mut stmt = sqlx::query(query)
        .bind(name)
        .bind(url)
        .bind(&input.default_branch)
        .bind(input.auth_type)
        .bind(username)
        .bind(encrypted)
        .bind(&now)
        .bind(id);
    if !edit {
        stmt = stmt.bind(&now);
    }
    if stmt.execute(&ctx.db).await?.rows_affected() == 0 {
        return Err(AppError::not_found("gitops.repository_missing"));
    }
    Ok(GitRepositorySummary {
        id: id.to_owned(),
        name: name.to_owned(),
        url: url.to_owned(),
        default_branch: input.default_branch,
        auth_type: input.auth_type,
        username: username.map(str::to_owned),
        created_at,
        updated_at: now,
    })
}

pub async fn delete_git_repository(ctx: &AppState, id: &str) -> AppResult<()> {
    let _guard = ctx.runtime.git_caches.acquire(id).await;
    activity::audited(ctx, None, "git_repository", Some(id), "delete", async {
        let repo = load(ctx, id).await?;
        let removed = sqlx::query(
            "DELETE FROM git_repositories WHERE id=?
             AND NOT EXISTS (SELECT 1 FROM git_stack_bindings WHERE repository_id=?)",
        )
        .bind(id)
        .bind(id)
        .execute(&ctx.db)
        .await?;
        if removed.rows_affected() == 0 {
            return Err(AppError::conflict("gitops.repository_in_use"));
        }
        let root = ctx.data_dir.join("gitops_cache");
        if root.is_symlink() {
            return Ok(());
        }
        let dir = root.join(repo.summary.id);
        if let Err(e) = tokio::fs::remove_dir_all(dir).await
            && e.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!("Git cache cleanup failed: {}", e.kind());
        }
        Ok(())
    })
    .await
}

fn git_error(error: git2::Error) -> AppError {
    let failure = AppError::unavailable("gitops.remote_failed");
    let message = error.message();
    let lower = message.to_ascii_lowercase();
    if error.code() == git2::ErrorCode::Auth
        || message.contains(['@', '?', '\n', '\r'])
        || ["authorization", "password", "token", "private key", "credential"]
            .iter()
            .any(|key| lower.contains(key))
    {
        return failure;
    }
    failure.with_detail(message)
}

fn callbacks(repo: &GitRepositorySummary, secret: Option<String>) -> RemoteCallbacks<'static> {
    let mut cb = RemoteCallbacks::new();
    let username = repo.username.clone();
    let auth = repo.auth_type;
    let mut secret = secret;
    cb.credentials(move |_, user, allowed| {
        let fail = || git2::Error::from_str("credentials unavailable");
        let name = username
            .as_deref()
            .or(user)
            .unwrap_or(if auth == GitAuthType::SshKey { "git" } else { "oauth2" });
        if allowed.contains(CredentialType::USERNAME) {
            return Cred::username(name);
        }
        let value = secret.take().ok_or_else(fail)?;
        match auth {
            GitAuthType::HttpsToken if allowed.contains(CredentialType::USER_PASS_PLAINTEXT) => {
                Cred::userpass_plaintext(name, &value)
            }
            GitAuthType::SshKey if allowed.contains(CredentialType::SSH_MEMORY) => {
                Cred::ssh_key_from_memory(name, None, &format!("{}\n", value.trim_end()), None)
            }
            _ => Err(fail()),
        }
    });
    cb
}

async fn with_repo<T: Send + 'static>(
    ctx: &AppState,
    id: &str,
    work: impl FnOnce(&Repository, Remote<'_>, RemoteCallbacks<'static>, Option<ProxyOptions<'static>>) -> AppResult<T>
    + Send
    + 'static,
) -> AppResult<T> {
    let guard = ctx.runtime.git_caches.acquire(id).await;
    let stored = load(ctx, id).await?;
    let secret = stored
        .secret_enc
        .map(|enc| crypto::decrypt_string(&ctx.secrets.master_key()?, &enc))
        .transpose()?;
    let root = ctx.data_dir.join("gitops_cache");
    let mut proxies = network_settings::git_proxy(ctx, ProxyScope::Gitops).await?;
    let route = proxies.for_source(&stored.summary.url).await?;
    tokio::task::spawn_blocking(move || {
        let _proxies = proxies;
        let _guard = guard;
        let path = root.join(&stored.summary.id);
        if root.is_symlink() || path.is_symlink() {
            return Err(super::bad_path());
        }
        let repo = if path.exists() {
            Repository::open_bare(path)
        } else {
            Repository::init_bare(path)
        }
        .map_err(git_error)?;
        let endpoint = route.as_ref().and_then(|r| r.http_remote.as_deref());
        let remote = repo
            .remote_anonymous(endpoint.unwrap_or(&stored.summary.url))
            .map_err(git_error)?;
        if let Some(endpoint) = endpoint
            && remote.url().map_err(git_error)? != endpoint
        {
            return Err(AppError::validation("network_settings.git_proxy_unsupported"));
        }
        let mut proxy = None;
        if let Some(route) = &route {
            let mut opts = ProxyOptions::new();
            opts.url(&route.url)
                .map_err(|_| AppError::unavailable("gitops.remote_failed"))?;
            proxy = Some(opts);
        }
        let cb = callbacks(&stored.summary, secret);
        work(&repo, remote, cb, proxy).map_err(|mut error| {
            // libgit2 may include proxy credentials or the bridge token in transport errors.
            if route.is_some_and(|r| r.url.contains('@')) {
                error.detail = None;
            }
            error
        })
    })
    .await
    .map_err(|_| AppError::internal("gitops.remote_failed"))?
}

pub async fn test_git_repository(ctx: &AppState, id: &str) -> AppResult<GitRepositoryTestResult> {
    with_repo(ctx, id, |_, mut remote, cb, proxy| {
        let connection = remote
            .connect_auth(Direction::Fetch, Some(cb), proxy)
            .map_err(git_error)?;
        let branches = connection
            .list()
            .map_err(git_error)?
            .iter()
            .filter_map(|h| h.name().strip_prefix("refs/heads/").map(String::from))
            .collect();
        Ok(GitRepositoryTestResult {
            reachable: true,
            branches,
        })
    })
    .await
}

pub(super) struct Snapshot {
    pub commit: String,
    pub yaml: String,
    pub env: Option<String>,
}

// Read only regular blobs from the selected tree. No checkout, symlink traversal,
// submodule expansion, or dependency on another binding's working tree.
fn read_blob(repo: &Repository, tree: &git2::Tree<'_>, path: &str) -> AppResult<String> {
    let entry = tree
        .get_path(Path::new(path))
        .map_err(|_| AppError::not_found("gitops.file_missing"))?;
    if !matches!(entry.filemode(), 0o100644 | 0o100755) {
        return Err(super::bad_path());
    }
    let blob = repo.find_blob(entry.id()).map_err(git_error)?;
    std::str::from_utf8(blob.content())
        .map(str::to_owned)
        .map_err(|_| invalid())
}

pub(super) async fn fetch(ctx: &AppState, id: &str, source: UpdateGitStackBindingInput) -> AppResult<Snapshot> {
    super::validate(&source)?;
    with_repo(ctx, id, move |repo, mut remote, cb, proxy| {
        let mut opts = FetchOptions::new();
        if let Some(proxy) = proxy {
            opts.proxy_options(proxy);
        }
        opts.remote_callbacks(cb)
            .download_tags(git2::AutotagOption::None)
            .follow_redirects(git2::RemoteRedirect::None);
        let branch = format!("refs/heads/{}", source.branch);
        remote
            .fetch(&[&format!("+{branch}:refs/clover/snapshot")], Some(&mut opts), None)
            .map_err(git_error)?;
        let oid = remote
            .list()
            .map_err(git_error)?
            .iter()
            .find(|h| h.name() == branch)
            .ok_or_else(|| AppError::not_found("gitops.branch_missing"))?
            .oid();
        let tree = repo.find_commit(oid).and_then(|c| c.tree()).map_err(git_error)?;
        Ok(Snapshot {
            commit: oid.to_string(),
            yaml: read_blob(repo, &tree, &source.compose_path)?,
            env: source.env_path.map(|p| read_blob(repo, &tree, &p)).transpose()?,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn connection_test_and_fetch_use_the_gitops_bridge_and_redact_failures() -> AppResult<()> {
        use network_settings::{ModuleProxyMode, ModuleProxySettings, NetworkSettings, ProxyMode};
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };

        let root = tempfile::tempdir()?;
        let ctx = AppState::for_test(root.path(), [19; 32]).await?;
        let upstream = TcpListener::bind("127.0.0.1:0").await?;
        let settings = NetworkSettings {
            mode: ProxyMode::Direct,
            gitops: ModuleProxySettings {
                mode: ModuleProxyMode::Manual,
                url: format!("socks5://{}", upstream.local_addr()?),
                ..Default::default()
            },
            ..Default::default()
        };
        network_settings::save(&ctx, settings, Default::default()).await?;
        for (scheme, port) in [("http", 80), ("https", 443)] {
            let repo = create_git_repository(
                &ctx,
                GitRepositoryInput {
                    name: scheme.into(),
                    url: format!("{scheme}://store.invalid/repo.git"),
                    auth_type: GitAuthType::None,
                    username: None,
                    secret: None,
                    default_branch: "main".into(),
                },
            )
            .await?;
            let source = UpdateGitStackBindingInput {
                branch: "main".into(),
                compose_path: "compose.yaml".into(),
                env_path: None,
                auto_sync_interval_secs: None,
            };
            let git = async {
                let test_error = test_git_repository(&ctx, &repo.id).await.unwrap_err();
                let fetch_error = fetch(&ctx, &repo.id, source)
                    .await
                    .err()
                    .expect("SOCKS denied the tunnel");
                for error in [test_error, fetch_error] {
                    assert_eq!(error.code, "gitops.remote_failed");
                    assert!(error.detail.is_none());
                }
            };
            let reject = async {
                for _ in 0..2 {
                    let (mut socket, _) = upstream.accept().await?;
                    let mut buf = [0; 18];
                    socket.read_exact(&mut buf[..3]).await?;
                    assert_eq!(&buf[..3], &[5, 1, 0]);
                    socket.write_all(&[5, 0]).await?;
                    socket.read_exact(&mut buf).await?;
                    assert_eq!(&buf, b"\x05\x01\x00\x03\x0dstore.invalid");
                    assert_eq!(socket.read_u16().await?, port);
                    socket.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
                }
                Ok::<_, AppError>(())
            };
            let (_, result) =
                tokio::time::timeout(std::time::Duration::from_secs(6), async { tokio::join!(git, reject) })
                    .await
                    .expect("GitOPS reached the local SOCKS proxy");
            result?;
        }
        Ok(())
    }

    #[tokio::test]
    async fn encrypts_credentials_and_keeps_them_out_of_summaries_and_logs() -> AppResult<()> {
        let root = tempfile::tempdir()?;
        let key = [19; 32];
        let ctx = AppState::for_test(root.path(), key).await?;
        for (name, url, auth_type) in [
            ("https", "https://example.org/demo.git", GitAuthType::HttpsToken),
            ("ssh", "git@example.org:demo.git", GitAuthType::SshKey),
        ] {
            let secret = "fixture-private-value";
            let input = GitRepositoryInput {
                name: name.into(),
                url: url.into(),
                default_branch: "main".into(),
                auth_type,
                username: None,
                secret: Some(secret.into()),
            };
            let repo = create_git_repository(&ctx, input).await?;
            let before = load(&ctx, &repo.id).await?.secret_enc.unwrap();
            assert!(!before.contains(secret));
            assert_eq!(crypto::decrypt_string(&key, &before)?, secret);
            let edit = GitRepositoryInput {
                name: name.into(),
                url: url.into(),
                default_branch: "release".into(),
                auth_type,
                username: None,
                secret: None,
            };
            update_git_repository(&ctx, &repo.id, edit).await?;
            assert_eq!(load(&ctx, &repo.id).await?.secret_enc, Some(before));
            let public = serde_json::to_string(&list_git_repositories(&ctx).await?)?;
            assert!(!public.contains("secret") && !public.contains(secret));
            let events = db::activity::list(&ctx.db, None, 10).await?;
            assert!(
                events
                    .iter()
                    .all(|event| !event.detail.as_deref().unwrap_or_default().contains(secret))
            );
        }
        Ok(())
    }
}
