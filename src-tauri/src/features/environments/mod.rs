pub(crate) mod commands;
pub(crate) mod types;
use std::time::Duration;
use tokio::time::{Instant, timeout_at};
use uuid::Uuid;

use crate::db::{
    self,
    environments::{self, EnvironmentRow},
};
use crate::docker::client::map_bollard_error;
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
        daemon_config: local || ssh,
    }
}

pub async fn list_environments(ctx: &AppState) -> AppResult<Vec<EnvironmentSummary>> {
    let mut summaries = Vec::new();
    for row in environments::list(&ctx.db).await? {
        let env = row.decode(None)?;
        let capabilities = capabilities(&env);
        let connection_revision = ctx.runtime.connection_revision(&env.id);
        summaries.push(EnvironmentSummary {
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

fn validate(name: &str, connection: &EnvironmentConnection) -> AppResult<()> {
    let valid = match connection {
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
        } => {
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
        EnvironmentConnection::TcpTls { endpoint, .. } => {
            matches!(parse_docker_host(endpoint)?, DockerEndpoint::Tcp { .. })
        }
    };
    if name.trim().is_empty() || !valid {
        return Err(AppError::validation("environment.invalid_config"));
    }
    Ok(())
}

fn new_environment(input: EnvironmentInput) -> AppResult<Environment> {
    validate(&input.name, &input.connection)?;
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
        let env = new_environment(input)?;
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

/// Replace public fields, retaining existing secrets when omitted or empty.
pub async fn update_environment(ctx: &AppState, id: &str, input: EnvironmentInput) -> AppResult<bool> {
    let result = update_environment_inner(ctx, id, input).await;

    super::activity::audit(ctx, Some(id), "environment", Some(id), "update", &result).await;
    result
}

// An environment owns automation and credentials for exactly one target.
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
        (TcpTls { endpoint: a, .. }, TcpTls { endpoint: b, .. }) => {
            parse_docker_host(a)? == parse_docker_host(b)?
                && a.trim().starts_with("https://") == b.trim().starts_with("https://")
        }
        _ => false,
    })
}

fn resolve_edit(previous: &EnvironmentConnection, connection: &mut EnvironmentConnection) -> AppResult<()> {
    if !same_target(previous, connection)? {
        return Err(AppError::conflict("environment.target_locked"));
    }
    connection.inherit_secrets(previous);
    Ok(())
}

async fn update_environment_inner(ctx: &AppState, id: &str, input: EnvironmentInput) -> AppResult<bool> {
    validate(&input.name, &input.connection)?;
    let _deployment = ctx.runtime.deployments.acquire(id).await;
    let _session = ctx.runtime.sessions.acquire(id).await;
    let _guard = ctx.runtime.forward_changes.lock().await;
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    let old = environments::get(&mut *tx, id).await?.ok_or_else(missing)?;
    let mut connection = input.connection;
    let previous = old.clone().decode(Some(ctx.secrets.as_ref()))?.connection;
    resolve_edit(&previous, &mut connection)?;
    let changed = previous != connection;
    let env = Environment {
        id: id.into(),
        name: input.name.trim().into(),
        group_name: input.group_name,
        tags: input.tags,
        connection,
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
    tx.commit().await?;
    if !changed {
        return Ok(false);
    }
    ctx.runtime.connection_changed(id);
    ctx.transports.invalidate(id);
    ctx.ssh_pool.invalidate_environment(id);
    super::port_forward::environment_changed(ctx, rules, row.kind == "ssh").await?;
    Ok(true)
}

pub async fn delete_environment(ctx: &AppState, id: &str) -> AppResult<()> {
    let result = async {
        let _deployment = ctx.runtime.deployments.acquire(id).await;
        let _session = ctx.runtime.sessions.acquire(id).await;
        let _guard = ctx.runtime.forward_changes.lock().await;
        let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
        let rules = db::port_forwards::list(&mut *tx, id).await?;
        if !environments::delete(&mut *tx, id).await? {
            return Err(missing());
        }
        tx.commit().await?;
        ctx.runtime.environment_deleted(id);
        ctx.transports.invalidate(id);
        ctx.ssh_pool.invalidate_environment(id);
        super::port_forward::environment_changed(ctx, rules, false).await?;
        super::docker_events::release(ctx, id, super::docker_events::Consumer::All)?;
        Ok(())
    }
    .await;

    super::activity::audit(ctx, Some(id), "environment", Some(id), "delete", &result).await;
    result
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
    let env = new_environment(EnvironmentInput {
        name: "Local Docker".into(),
        group_name: None,
        tags: vec![],
        connection: EnvironmentConnection::Local {
            socket_path: Some(socket.path),
        },
    })?;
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
            let mut draft = new_environment(EnvironmentInput {
                name: "Connection test".into(),
                group_name: None,
                tags: vec![],
                connection,
            })?;
            if let Some(id) = id {
                let previous = get_environment(ctx, &id).await?;
                resolve_edit(&previous.connection, &mut draft.connection)?;
            }
            Ok(draft)
        }
    }
}

/// Always test the supplied configuration, even if the ID already has a pooled client.
pub async fn test_environment_connection(ctx: &AppState, env: &Environment) -> AppResult<Option<String>> {
    let deadline = Instant::now() + Duration::from_secs(12);
    let docker = timeout_at(deadline, async {
        let context = ctx.transports.build_for_test(env).await?;
        let docker = context.docker.docker().await?;
        let pong = docker.ping().await.map_err(map_bollard_error)?;
        if pong.trim() != "OK" {
            return Err(AppError::unavailable("docker.request_failed"));
        }
        Ok(docker)
    })
    .await
    .map_err(|_| AppError::timeout("docker.request_timeout").retryable(true))??;

    // Version lookup is best effort. Restricted daemons can allow /version but deny /info.
    let version = timeout_at(deadline, async {
        if let Ok(info) = docker.info().await
            && let Some(version) = info.server_version.filter(|v| !v.is_empty())
        {
            return Some(version);
        }
        docker.version().await.ok()?.version
    })
    .await;
    Ok(version.unwrap_or_default())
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
            assert_eq!(summaries[0].connection, config(field, None));
            assert_eq!(summaries[0].capabilities.host_shell, field != "client_key_pem");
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
                assert_eq!(error.code, "environment.target_locked");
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
            connection,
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
            "environment.target_locked"
        );
        let saved = EnvironmentConnectionTest::Saved { id: env.id.clone() };
        assert_eq!(environment_for_test(&ctx, saved).await?, env);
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
