pub(crate) mod commands;
pub(crate) mod host_os;
pub(crate) mod types;
use uuid::Uuid;

use crate::config::timeouts::CONNECTION_TEST_TIMEOUT;
use crate::db::{
    self,
    environments::{self, EnvironmentRow},
};
use crate::features::environments::types::*;
use crate::transport::{DockerEndpoint, parse_docker_host};
use crate::{AppError, AppResult, AppState};

pub use crate::ssh::list_ssh_config_hosts;
pub use crate::transport::detect::detect_local_sockets;

fn capabilities(env: &Environment) -> EnvironmentCapabilities {
    let ssh = matches!(env.connection, EnvironmentConnection::Ssh { .. });
    let local = matches!(env.connection, EnvironmentConnection::Local { .. });
    EnvironmentCapabilities {
        host_shell: local || ssh,
        port_forward: ssh,
        daemon_config: ssh || (local && cfg!(target_os = "linux")),
    }
}

pub async fn list_environments(ctx: &AppState) -> AppResult<Vec<EnvironmentSummary>> {
    let mut summaries = Vec::new();
    for row in environments::list(&ctx.db).await? {
        let host_os = row.host_os();
        let env = row.decode(None)?;
        let capabilities = capabilities(&env);
        let connection_revision = ctx.runtime.connection_revision(&env.id);
        summaries.push(EnvironmentSummary {
            host_os,
            id: env.id,
            name: env.name,
            group_name: env.group_name,
            tags: env.tags,
            connection: env.connection,
            created_at: env.created_at,
            updated_at: env.updated_at,
            capabilities,
            connection_revision,
        });
    }
    Ok(summaries)
}

fn missing() -> AppError {
    AppError::not_found("environment.not_found")
}

/// Internal connection configuration, including decrypted credentials. Use summaries for UI lists.
pub async fn get_environment(ctx: &AppState, id: &str) -> AppResult<Environment> {
    environments::get(&ctx.db, id)
        .await?
        .ok_or_else(missing)?
        .decode(Some(ctx.secrets.as_ref()))
}

pub(super) fn validate(input: &mut EnvironmentInput, previous: Option<&EnvironmentConnection>) -> AppResult<bool> {
    let mut target_changed = false;
    if let Some(previous) = previous {
        target_changed = !same_target(previous, &input.connection)?;
        if !target_changed {
            input.connection.inherit_secrets(previous);
        }
    }
    input.connection.normalize_secrets();
    let valid = match &input.connection {
        EnvironmentConnection::Local { socket_path } => {
            if let Some(path) = socket_path
                && path.contains("://")
            {
                parse_docker_host(path)?;
            }
            true
        }
        EnvironmentConnection::Ssh {
            host,
            port,
            username,
            auth,
            proxy_jump,
            docker_host_override,
            elevation,
            proxy,
        } => {
            if proxy.mode == SshProxyMode::Manual {
                super::network_settings::ssh_proxy_url(proxy)?;
            }
            if let SshAuthMethod::Password { password: None } = auth {
                return Err(AppError::validation("ssh.password_required"));
            }
            if elevation.reuse_ssh_password && !matches!(auth, SshAuthMethod::Password { .. }) {
                return Err(AppError::validation("environment.invalid_config"));
            }
            if let Some(EnvironmentConnection::Ssh {
                auth: old_auth,
                elevation: old_elevation,
                ..
            }) = previous
            {
                if let SshAuthMethod::KeyFile {
                    key_path,
                    passphrase: None,
                    ..
                } = auth
                    && let SshAuthMethod::KeyFile {
                        key_path: old_path,
                        passphrase: Some(_),
                        ..
                    } = old_auth
                    && key_path == old_path
                {
                    return Err(AppError::validation("ssh.passphrase_required"));
                }
                if elevation.mode == SshElevationMode::Sudo
                    && !elevation.reuse_ssh_password
                    && elevation.password.is_none()
                    && old_elevation.password.is_some()
                {
                    return Err(AppError::validation("environment.sudo_password_required"));
                }
            }
            if let Some(spec) = proxy_jump.as_deref().filter(|s| !s.trim().is_empty()) {
                crate::ssh::parse_proxy_jump(spec)?;
            }
            if let Some(raw) = docker_host_override.as_deref().filter(|s| !s.trim().is_empty()) {
                crate::transport::ssh::remote_endpoint(raw)?;
            }
            !host.trim().is_empty()
                && *port != 0
                && !username.trim().is_empty()
                && !matches!(auth, SshAuthMethod::KeyFile { key_path, .. } if key_path.trim().is_empty())
        }
        EnvironmentConnection::TcpTls {
            endpoint,
            client_cert_pem,
            client_key_pem,
            ..
        } => {
            if client_cert_pem.is_some() != client_key_pem.is_some() {
                return Err(AppError::validation("environment.client_key_pair_required"));
            }
            matches!(parse_docker_host(endpoint)?, DockerEndpoint::Tcp { .. })
        }
    };
    if input.name.trim().is_empty() || !valid {
        return Err(AppError::validation("environment.invalid_config"));
    }
    Ok(target_changed)
}

fn new_environment(mut input: EnvironmentInput, previous: Option<&EnvironmentConnection>) -> AppResult<Environment> {
    validate(&mut input, previous)?;
    let now = db::now();
    let id = Uuid::new_v4().to_string();
    Ok(Environment {
        id,
        name: input.name.trim().into(),
        group_name: input.group_name,
        tags: input.tags,
        connection: input.connection,
        created_at: now.clone(),
        updated_at: now,
    })
}

pub async fn create_environment(ctx: &AppState, input: EnvironmentInput) -> AppResult<Environment> {
    let result = async {
        let env = new_environment(input, None)?;
        let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
        let order = environments::next_order(&mut *tx).await?;
        let row = EnvironmentRow::encode(env.clone(), order, ctx.secrets.as_ref())?;
        environments::insert(&mut *tx, &row).await?;
        tx.commit().await?;
        Ok(env)
    }
    .await;
    let id = result.as_ref().ok().map(|env| env.id.as_str());
    super::activity::audit(ctx, id, "environment", id, "create", &result).await;
    result
}

/// Omitted credentials can be reused only for the same target.
pub async fn update_environment(ctx: &AppState, id: &str, input: EnvironmentInput) -> AppResult<bool> {
    super::activity::audited(
        ctx,
        Some(id),
        "environment",
        Some(id),
        "update",
        update_environment_inner(ctx, id, input),
    )
    .await
}

fn same_target(old: &EnvironmentConnection, new: &EnvironmentConnection) -> AppResult<bool> {
    use EnvironmentConnection::*;
    Ok(match (old, new) {
        (Local { socket_path: a }, Local { socket_path: b }) => a == b,
        (
            Ssh {
                host,
                port,
                username,
                proxy_jump,
                docker_host_override,
                ..
            },
            Ssh {
                host: h,
                port: p,
                username: u,
                proxy_jump: j,
                docker_host_override: d,
                ..
            },
        ) => (host, port, username, proxy_jump, docker_host_override) == (h, p, u, j, d),
        (TcpTls { endpoint: a, .. }, TcpTls { endpoint: b, .. }) => parse_docker_host(a)? == parse_docker_host(b)?,
        _ => return Err(AppError::conflict("environment.kind_locked")),
    })
}

async fn update_environment_inner(ctx: &AppState, id: &str, mut input: EnvironmentInput) -> AppResult<bool> {
    let _deployment = ctx.runtime.deployments.acquire(id).await;
    let _session = ctx.runtime.sessions.acquire(id).await;
    let _guard = ctx.runtime.forward_changes.lock().await;
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    let old = environments::get(&mut *tx, id).await?.ok_or_else(missing)?;
    let previous = old.clone().decode(Some(ctx.secrets.as_ref()))?.connection;
    let target_changed = validate(&mut input, Some(&previous))?;
    let changed = previous != input.connection;
    let env = Environment {
        id: id.into(),
        name: input.name.trim().into(),
        group_name: input.group_name,
        tags: input.tags,
        connection: input.connection,
        created_at: old.created_at,
        updated_at: db::now(),
    };
    let row = EnvironmentRow::encode(env, old.sort_order, ctx.secrets.as_ref())?;
    let rules = if changed {
        db::port_forwards::list(&mut *tx, id).await?
    } else {
        Vec::new()
    };
    environments::update(&mut *tx, &row).await?;
    if target_changed {
        environments::set_host_os(&mut *tx, id, None).await?;
        ctx.runtime.image_changes.clear_environment(&mut tx, id).await?;
    }
    tx.commit().await?;
    if !changed {
        return Ok(false);
    }
    ctx.runtime.connection_changed(id);
    ctx.transports.invalidate(id);
    ctx.ssh_pool.invalidate_environment(id);
    super::docker_events::release(ctx, id, super::docker_events::Consumer::Watcher);
    super::port_forward::environment_changed(ctx, rules, row.kind == "ssh").await?;
    Ok(true)
}

pub async fn delete_environment(ctx: &AppState, id: &str) -> AppResult<()> {
    super::activity::audited(ctx, Some(id), "environment", Some(id), "delete", async {
        let _deployment = ctx.runtime.deployments.acquire(id).await;
        let _session = ctx.runtime.sessions.acquire(id).await;
        let _guard = ctx.runtime.forward_changes.lock().await;
        let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
        let rules = db::port_forwards::list(&mut *tx, id).await?;
        if !environments::delete(&mut *tx, id).await? {
            return Err(missing());
        }
        ctx.runtime.image_changes.clear_environment(&mut tx, id).await?;
        tx.commit().await?;
        ctx.runtime.environment_deleted(id);
        ctx.transports.invalidate(id);
        ctx.ssh_pool.invalidate_environment(id);
        super::port_forward::environment_changed(ctx, rules, false).await?;
        super::docker_events::release(ctx, id, super::docker_events::Consumer::All);
        Ok(())
    })
    .await
}

pub async fn ensure_default_local_environment(ctx: &AppState) -> AppResult<Option<Environment>> {
    if environments::any(&ctx.db).await? {
        return Ok(None);
    }
    let sockets = tokio::task::spawn_blocking(detect_local_sockets).await?;
    insert_default(ctx, sockets).await
}

async fn insert_default(ctx: &AppState, sockets: Vec<DetectedLocalSocket>) -> AppResult<Option<Environment>> {
    // A remote DOCKER_HOST must never grant local shell access by automatic enrollment.
    let Some(socket) = sockets.into_iter().find(|s| s.accessible && !s.path.contains("://")) else {
        return Ok(None);
    };
    let env = new_environment(
        EnvironmentInput {
            name: "Local Docker".into(),
            group_name: None,
            tags: vec![],
            connection: EnvironmentConnection::Local {
                socket_path: Some(socket.path),
            },
        },
        None,
    )?;
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    if environments::any(&mut *tx).await? {
        tx.commit().await?;
        return Ok(None);
    }
    let row = EnvironmentRow::encode(env.clone(), 0, ctx.secrets.as_ref())?;
    environments::insert(&mut *tx, &row).await?;
    tx.commit().await?;
    Ok(Some(env))
}

async fn environment_for_test(ctx: &AppState, input: EnvironmentConnectionTest) -> AppResult<Environment> {
    match input {
        EnvironmentConnectionTest::Saved { id } => get_environment(ctx, &id).await,
        EnvironmentConnectionTest::Draft { id, connection } => {
            let previous = match id {
                Some(id) => Some(get_environment(ctx, &id).await?.connection),
                None => None,
            };
            new_environment(
                EnvironmentInput {
                    name: "Connection test".into(),
                    group_name: None,
                    tags: vec![],
                    connection: *connection,
                },
                previous.as_ref(),
            )
        }
    }
}

/// Always test the supplied configuration, even if the ID already has a pooled client.
pub async fn test_environment_connection(ctx: &AppState, env: &Environment) -> AppResult<Option<String>> {
    let context = ctx.transports.build_for_test(env).await?;
    tokio::time::timeout(CONNECTION_TEST_TIMEOUT, async {
        Ok(context.docker.version().await?.version)
    })
    .await
    .map_err(|_| {
        AppError::timeout("docker.request_timeout")
            .with_detail(format!(
                "Docker connection test exceeded {} seconds",
                CONNECTION_TEST_TIMEOUT.as_secs()
            ))
            .retryable(true)
    })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::decrypt_string;

    async fn context(dir: &tempfile::TempDir) -> AppResult<AppState> {
        AppState::for_test(dir.path(), [13; 32]).await
    }

    fn ssh(auth: SshAuthMethod) -> EnvironmentConnection {
        EnvironmentConnection::Ssh {
            host: "localhost".into(),
            port: 2222,
            username: "alice".into(),
            auth,
            elevation: SshElevation::default(),
            proxy: SshProxy::default(),
            proxy_jump: Some("jump".into()),
            docker_host_override: Some("unix:///run/docker.sock".into()),
        }
    }

    fn config(field: &str, value: Option<&str>) -> EnvironmentConnection {
        let secret = value.map(str::to_owned);
        match field {
            "password" => ssh(SshAuthMethod::Password { password: secret }),
            "passphrase" => ssh(SshAuthMethod::KeyFile {
                key_path: "~/.ssh/key".into(),
                has_passphrase: secret.is_some(),
                passphrase: secret,
            }),
            _ => EnvironmentConnection::TcpTls {
                endpoint: "https://localhost:2376".into(),
                tls_verify: true,
                ca_cert_pem: None,
                client_cert_pem: Some("public".into()),
                client_key_pem: secret,
            },
        }
    }

    #[tokio::test]
    async fn host_os_follows_the_connection_target() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        let env = create_environment(&ctx, input(ssh(SshAuthMethod::Agent))).await?;
        let id = &env.id;
        let mut row = environments::get(&ctx.db, id).await?.unwrap();
        assert_eq!(row.host_os(), None);
        row.host_os_json = Some("invalid".into());
        assert_eq!(row.host_os(), None);
        let os = HostOsInfo {
            id: "ubuntu".into(),
            name: "Ubuntu 24.04".into(),
        };
        environments::set_host_os(&ctx.db, id, Some(&os)).await?;
        assert_eq!(
            environments::get(&ctx.db, id).await?.unwrap().host_os(),
            Some(os.clone())
        );
        let mut edit = input(env.connection);
        edit.name = "Renamed".into();
        edit.tags = vec!["prod".into()];
        update_environment(&ctx, id, edit.clone()).await?;
        assert_eq!(list_environments(&ctx).await?[0].host_os, Some(os));
        if let EnvironmentConnection::Ssh { host, .. } = &mut edit.connection {
            *host = "new-host".into();
        }
        update_environment(&ctx, id, edit).await?;
        assert_eq!(environments::get(&ctx.db, id).await?.unwrap().host_os_json, None);
        Ok(())
    }

    #[tokio::test]
    async fn encrypted_crud_keeps_only_matching_secrets() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        for field in ["password", "passphrase", "client_key_pem"] {
            let input = EnvironmentInput {
                name: "env".into(),
                group_name: Some("a".into()),
                tags: vec!["dev".into()],
                connection: config(field, Some("private-value")),
            };
            let env = create_environment(&ctx, input).await?;
            let id = &env.id;
            assert_eq!(get_environment(&ctx, id).await?, env);
            let row = environments::get(&ctx.db, id).await?.unwrap();
            assert!(!row.config_json.contains("private-value"));
            let cipher = row.secrets_enc.unwrap();
            assert!(!cipher.contains("private-value"));
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&decrypt_string(&[13; 32], &cipher)?)?,
                serde_json::json!({(field):"private-value"})
            );
            let summaries = list_environments(&ctx).await?;
            assert_eq!(summaries.len(), 1);
            let mut public = config(field, None);
            if let EnvironmentConnection::Ssh {
                auth: SshAuthMethod::KeyFile { has_passphrase, .. },
                ..
            } = &mut public
            {
                *has_passphrase = true;
            }
            assert!(summaries[0].connection == public);
            assert_eq!(summaries[0].capabilities.host_shell, field != "client_key_pem");
            assert_eq!(summaries[0].capabilities.daemon_config, field != "client_key_pem");
            assert!(!serde_json::to_string(&summaries)?.contains("private-value"));
            let update = |connection| EnvironmentInput {
                name: "new".into(),
                group_name: None,
                tags: vec![],
                connection,
            };
            for blank in [None, Some(""), Some("  ")] {
                update_environment(&ctx, id, update(config(field, blank))).await?;
                let current = get_environment(&ctx, id).await?;
                assert_eq!(current.name, "new");
                assert_eq!(current.created_at, env.created_at);
                assert_eq!(current.connection, env.connection);
            }
            let changed = config(field, Some("replacement"));
            update_environment(&ctx, id, update(changed.clone())).await?;
            assert_eq!(get_environment(&ctx, id).await?.connection, changed);
            if field == "client_key_pem" {
                let error = update_environment(&ctx, id, update(ssh(SshAuthMethod::Agent)))
                    .await
                    .unwrap_err();
                assert_eq!(error.code, "environment.kind_locked");
                assert_eq!(get_environment(&ctx, id).await?.connection, changed);
            } else {
                update_environment(&ctx, id, update(ssh(SshAuthMethod::Agent))).await?;
                assert!(environments::get(&ctx.db, id).await?.unwrap().secrets_enc.is_none());
            }
            delete_environment(&ctx, id).await?;
            assert_eq!(
                get_environment(&ctx, id).await.unwrap_err().code,
                "environment.not_found"
            );
            assert!(delete_environment(&ctx, id).await.is_err());
        }
        Ok(())
    }

    #[tokio::test]
    async fn connection_tests_resolve_drafts_without_persisting_them() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        let draft = |id: Option<&str>, connection| EnvironmentConnectionTest::Draft {
            id: id.map(str::to_owned),
            connection: Box::new(connection),
        };
        let connection = config("passphrase", Some("original"));
        let unsaved = environment_for_test(&ctx, draft(None, connection.clone())).await?;
        assert_eq!(unsaved.connection, connection);
        assert!(list_environments(&ctx).await?.is_empty());

        let env = create_environment(
            &ctx,
            EnvironmentInput {
                name: "test".into(),
                group_name: None,
                tags: vec![],
                connection,
            },
        )
        .await?;
        let edit = |connection| draft(Some(&env.id), connection);
        let unchanged = environment_for_test(&ctx, edit(config("passphrase", None))).await?;
        assert_eq!(unchanged.connection, env.connection);
        let changed = config("passphrase", Some("temporary"));
        let preview = environment_for_test(&ctx, edit(changed.clone())).await?;
        assert_eq!(preview.connection, changed);
        let other_target = edit(EnvironmentConnection::Local { socket_path: None });
        assert_eq!(
            environment_for_test(&ctx, other_target).await.unwrap_err().code,
            "environment.kind_locked"
        );
        let saved = EnvironmentConnectionTest::Saved { id: env.id.clone() };
        assert_eq!(environment_for_test(&ctx, saved).await?, env);
        Ok(())
    }

    fn input(connection: EnvironmentConnection) -> EnvironmentInput {
        EnvironmentInput {
            name: "test".into(),
            group_name: None,
            tags: vec![],
            connection,
        }
    }

    fn elevated(login: Option<&str>, sudo: Option<&str>) -> EnvironmentConnection {
        let mut connection = config("password", login);
        if let EnvironmentConnection::Ssh { elevation, .. } = &mut connection {
            elevation.mode = SshElevationMode::Sudo;
            elevation.password = sudo.map(str::to_owned);
        }
        connection
    }

    #[tokio::test]
    async fn ssh_target_edits_require_fresh_credentials_for_drafts_and_saves() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        let env = create_environment(&ctx, input(elevated(Some("old-login"), Some("old-sudo")))).await?;
        let id = &env.id;
        let draft = |connection| EnvironmentConnectionTest::Draft {
            id: Some(id.clone()),
            connection: Box::new(connection),
        };
        let mut rename = input(elevated(None, Some(" ")));
        rename.name = "renamed".into();
        rename.group_name = Some("group".into());
        let preview = environment_for_test(&ctx, draft(rename.connection.clone())).await?;
        assert!(preview.connection == env.connection);
        assert!(!update_environment(&ctx, id, rename).await?);
        let saved = get_environment(&ctx, id).await?;
        assert_eq!(saved.name, "renamed");
        assert_eq!(saved.group_name.as_deref(), Some("group"));
        assert!(saved.connection == env.connection);

        for revision in 0..5 {
            let previous = get_environment(&ctx, id).await?;
            let mut changed = list_environments(&ctx).await?.remove(0).connection;
            let EnvironmentConnection::Ssh {
                host,
                port,
                username,
                proxy_jump,
                docker_host_override,
                auth,
                elevation,
                ..
            } = &mut changed
            else {
                unreachable!()
            };
            match revision {
                0 => *host = "new-host".into(),
                1 => *port = 2022,
                2 => *username = "bob".into(),
                3 => *proxy_jump = None,
                _ => *docker_host_override = None,
            }
            elevation.has_password = false;
            let SshAuthMethod::Password { password } = auth else {
                unreachable!()
            };
            *password = Some(" ".into());
            for code in ["ssh.password_required", "environment.sudo_password_required"] {
                let preview = environment_for_test(&ctx, draft(changed.clone())).await;
                assert_eq!(preview.unwrap_err().code, code);
                let saved = update_environment(&ctx, id, input(changed.clone())).await;
                assert_eq!(saved.unwrap_err().code, code);
                if let EnvironmentConnection::Ssh {
                    auth: SshAuthMethod::Password { password },
                    ..
                } = &mut changed
                {
                    *password = Some(format!("login-{revision}"));
                }
            }
            if let EnvironmentConnection::Ssh { elevation, .. } = &mut changed {
                elevation.password = Some(format!("sudo-{revision}"));
            }
            let preview = environment_for_test(&ctx, draft(changed.clone())).await?;
            assert!(preview.connection.effective_sudo_password() == Some(format!("sudo-{revision}").as_str()));
            assert!(get_environment(&ctx, id).await? == previous);
            assert_eq!(ctx.runtime.connection_revision(id), revision);
            assert!(update_environment(&ctx, id, input(changed)).await?);
            assert_eq!(ctx.runtime.connection_revision(id), revision + 1);
            assert!(get_environment(&ctx, id).await?.connection == preview.connection);
        }
        Ok(())
    }

    #[test]
    fn ssh_proxy_edits_validate_credentials_against_the_saved_proxy() -> AppResult<()> {
        let mut connection = ssh(SshAuthMethod::Agent);
        let EnvironmentConnection::Ssh { proxy, .. } = &mut connection else {
            unreachable!()
        };
        proxy.mode = SshProxyMode::Manual;
        proxy.url = "socks5://127.0.0.1:7890".into();
        proxy.username = Some("user".into());
        proxy.password = Some("secret".into());
        let saved = new_environment(input(connection), None)?.connection;
        let mut draft = saved.clone();
        let EnvironmentConnection::Ssh { proxy, .. } = &mut draft else {
            unreachable!()
        };
        proxy.password = None;
        assert_eq!(new_environment(input(draft.clone()), Some(&saved))?.connection, saved);
        for (url, expected) in [
            ("http://other", "network_settings.password_required"),
            ("http://user@proxy", "network_settings.proxy_invalid"),
            ("socks4://proxy", "network_settings.proxy_invalid"),
        ] {
            let EnvironmentConnection::Ssh { proxy, .. } = &mut draft else {
                unreachable!()
            };
            proxy.url = url.into();
            assert_eq!(
                new_environment(input(draft.clone()), Some(&saved)).unwrap_err().code,
                expected
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn key_passphrase_is_bound_to_target_and_key_path() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        let env = create_environment(&ctx, input(config("passphrase", Some("private-value")))).await?;
        let mut moved = config("passphrase", None);
        if let EnvironmentConnection::Ssh { host, .. } = &mut moved {
            *host = "other".into();
        }
        let error = update_environment(&ctx, &env.id, input(moved)).await.unwrap_err();
        assert_eq!(error.code, "ssh.passphrase_required");
        let mut new_key = config("passphrase", None);
        if let EnvironmentConnection::Ssh {
            auth: SshAuthMethod::KeyFile { key_path, .. },
            ..
        } = &mut new_key
        {
            *key_path = "~/.ssh/other".into();
        }
        assert!(update_environment(&ctx, &env.id, input(new_key)).await?);
        assert!(
            environments::get(&ctx.db, &env.id)
                .await?
                .unwrap()
                .secrets_enc
                .is_none()
        );
        Ok(())
    }

    #[tokio::test]
    async fn local_and_tcp_targets_are_editable_and_tls_keys_stay_with_their_endpoint() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        let local = |path: &str| {
            input(EnvironmentConnection::Local {
                socket_path: Some(path.into()),
            })
        };
        let env = create_environment(&ctx, local("/old")).await?;
        assert!(update_environment(&ctx, &env.id, local("/new")).await?);
        let tls = create_environment(&ctx, input(config("client_key_pem", Some("old-key")))).await?;
        let mut moved = config("client_key_pem", None);
        if let EnvironmentConnection::TcpTls { endpoint, .. } = &mut moved {
            *endpoint = "https://other:2376".into();
        }
        let error = update_environment(&ctx, &tls.id, input(moved.clone()))
            .await
            .unwrap_err();
        assert_eq!(error.code, "environment.client_key_pair_required");
        if let EnvironmentConnection::TcpTls { client_key_pem, .. } = &mut moved {
            *client_key_pem = Some("replacement".into());
        }
        assert!(update_environment(&ctx, &tls.id, input(moved.clone())).await?);
        assert!(get_environment(&ctx, &tls.id).await?.connection == moved);
        Ok(())
    }

    #[tokio::test]
    async fn default_local_is_atomic_and_requires_an_accessible_socket() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = context(&dir).await?;
        let socket = |path: &str, accessible| DetectedLocalSocket {
            path: path.into(),
            exists: true,
            accessible,
            label: "mock".into(),
        };
        assert!(
            insert_default(
                &ctx,
                vec![socket("/missing", false), socket("tcp://localhost:2375", true)]
            )
            .await?
            .is_none()
        );
        let candidates = vec![socket("/missing", false), socket("/available", true)];
        let (a, b) = tokio::join!(
            insert_default(&ctx, candidates.clone()),
            insert_default(&ctx, candidates)
        );
        let (a, b) = (a?, b?);
        assert_ne!(a.is_some(), b.is_some());
        let env = a.or(b).unwrap();
        assert_eq!(env.name, "Local Docker");
        assert!(capabilities(&env).host_shell);
        assert_eq!(capabilities(&env).daemon_config, cfg!(target_os = "linux"));
        assert_eq!(
            env.connection,
            EnvironmentConnection::Local {
                socket_path: Some("/available".into())
            }
        );
        assert!(ensure_default_local_environment(&ctx).await?.is_none());
        assert_eq!(environments::list(&ctx.db).await?.len(), 1);
        Ok(())
    }
}
