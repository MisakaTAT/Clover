use sqlx::{FromRow, SqliteExecutor};

use crate::crypto::{SecretProvider, decrypt_string, encrypt_string};
use crate::features::environments::types::{Environment, EnvironmentConnection, SshAuthMethod};
use crate::{AppError, AppResult};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct EnvironmentRow {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub group_name: Option<String>,
    pub tags_json: String,
    pub config_json: String,
    pub secrets_enc: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn any(db: impl SqliteExecutor<'_>) -> AppResult<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM environments)")
        .fetch_one(db)
        .await?)
}

pub async fn next_order(db: impl SqliteExecutor<'_>) -> AppResult<i64> {
    Ok(
        sqlx::query_scalar("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM environments")
            .fetch_one(db)
            .await?,
    )
}

pub async fn insert(db: impl SqliteExecutor<'_>, row: &EnvironmentRow) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO environments (
             id, name, kind, group_name, tags_json, config_json, secrets_enc, sort_order,
             created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(&row.name)
    .bind(&row.kind)
    .bind(&row.group_name)
    .bind(&row.tags_json)
    .bind(&row.config_json)
    .bind(&row.secrets_enc)
    .bind(row.sort_order)
    .bind(&row.created_at)
    .bind(&row.updated_at)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn get(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<Option<EnvironmentRow>> {
    Ok(sqlx::query_as("SELECT * FROM environments WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await?)
}

pub async fn list(db: impl SqliteExecutor<'_>) -> AppResult<Vec<EnvironmentRow>> {
    Ok(sqlx::query_as("SELECT * FROM environments ORDER BY sort_order, id")
        .fetch_all(db)
        .await?)
}

pub async fn update(db: impl SqliteExecutor<'_>, row: &EnvironmentRow) -> AppResult<bool> {
    let result = sqlx::query(
        "UPDATE environments SET
             name = ?, kind = ?, group_name = ?, tags_json = ?, config_json = ?, secrets_enc = ?,
             sort_order = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&row.name)
    .bind(&row.kind)
    .bind(&row.group_name)
    .bind(&row.tags_json)
    .bind(&row.config_json)
    .bind(&row.secrets_enc)
    .bind(row.sort_order)
    .bind(&row.updated_at)
    .bind(&row.id)
    .execute(db)
    .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn delete(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<bool> {
    let result = sqlx::query("DELETE FROM environments WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(result.rows_affected() != 0)
}

/// Store a flat JSON object inside the encrypted envelope.
#[derive(Default, Serialize, Deserialize)]
struct Secrets {
    #[serde(skip_serializing_if = "Option::is_none")]
    password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    passphrase: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_key_pem: Option<String>,
}

impl EnvironmentConnection {
    fn kind(&self) -> &'static str {
        match self {
            Self::Local { .. } => "local",
            Self::Ssh { .. } => "ssh",
            Self::TcpTls { .. } => "tcp_tls",
        }
    }

    fn take_secrets(&mut self) -> Secrets {
        let mut secrets = Secrets::default();
        match self {
            Self::Ssh {
                auth: SshAuthMethod::Password { password },
                ..
            } => secrets.password = password.take(),
            Self::Ssh {
                auth: SshAuthMethod::KeyFile { passphrase, .. },
                ..
            } => secrets.passphrase = passphrase.take(),
            Self::TcpTls { client_key_pem, .. } => secrets.client_key_pem = client_key_pem.take(),
            _ => {}
        }
        secrets
    }

    pub(crate) fn inherit_secrets(&mut self, previous: &Self) {
        let mut secrets = Secrets::default();
        match previous {
            Self::Ssh {
                auth: SshAuthMethod::Password { password },
                ..
            } => secrets.password = password.clone(),
            Self::Ssh {
                auth: SshAuthMethod::KeyFile { passphrase, .. },
                ..
            } => secrets.passphrase = passphrase.clone(),
            Self::TcpTls { client_key_pem, .. } => secrets.client_key_pem = client_key_pem.clone(),
            _ => {}
        }
        self.fill_secrets(secrets);
    }

    fn fill_secrets(&mut self, secrets: Secrets) {
        fn fill(field: &mut Option<String>, previous: Option<String>) {
            if field.as_deref().is_none_or(|s| s.trim().is_empty()) {
                *field = previous;
            }
        }
        match self {
            Self::Ssh {
                auth: SshAuthMethod::Password { password },
                ..
            } => fill(password, secrets.password),
            Self::Ssh {
                auth: SshAuthMethod::KeyFile { passphrase, .. },
                ..
            } => fill(passphrase, secrets.passphrase),
            Self::TcpTls { client_key_pem, .. } => fill(client_key_pem, secrets.client_key_pem),
            _ => {}
        }
    }
}

impl EnvironmentRow {
    pub(crate) fn encode(mut env: Environment, sort_order: i64, provider: &dyn SecretProvider) -> AppResult<Self> {
        let secrets = env.connection.take_secrets();
        let secrets_enc =
            if secrets.password.is_some() || secrets.passphrase.is_some() || secrets.client_key_pem.is_some() {
                Some(encrypt_string(
                    &provider.master_key()?,
                    &serde_json::to_string(&secrets)?,
                )?)
            } else {
                None
            };
        Ok(Self {
            id: env.id,
            name: env.name,
            kind: env.connection.kind().into(),
            group_name: env.group_name,
            tags_json: serde_json::to_string(&env.tags)?,
            config_json: serde_json::to_string(&env.connection)?,
            secrets_enc,
            sort_order,
            created_at: env.created_at,
            updated_at: env.updated_at,
        })
    }

    fn restore_secrets(&self, connection: &mut EnvironmentConnection, provider: &dyn SecretProvider) -> AppResult<()> {
        if let Some(encoded) = &self.secrets_enc {
            let json = decrypt_string(&provider.master_key()?, encoded)?;
            connection.fill_secrets(serde_json::from_str(&json)?);
        }
        Ok(())
    }

    pub(crate) fn decode(self, provider: Option<&dyn SecretProvider>) -> AppResult<Environment> {
        let mut connection: EnvironmentConnection = serde_json::from_str(&self.config_json)?;
        if connection.kind() != self.kind {
            return Err(AppError::validation("environment.invalid_config"));
        }
        connection.take_secrets();
        if let Some(provider) = provider {
            self.restore_secrets(&mut connection, provider)?;
        }
        Ok(Environment {
            id: self.id,
            name: self.name,
            group_name: self.group_name,
            tags: serde_json::from_str(&self.tags_json)?,
            connection,
            created_at: self.created_at,
            updated_at: self.updated_at,
        })
    }
}
