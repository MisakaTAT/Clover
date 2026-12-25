use sqlx::{FromRow, SqliteExecutor};

use crate::crypto::{SecretProvider, decrypt_string, encrypt_string};
use crate::features::environments::types::{
    Environment, EnvironmentConnection, HostOsInfo, SshAuthMethod, SshElevationMode, SshProxyMode,
};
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
    pub host_os_json: Option<String>,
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

pub async fn set_host_os(db: impl SqliteExecutor<'_>, id: &str, host_os: Option<&HostOsInfo>) -> AppResult<()> {
    sqlx::query("UPDATE environments SET host_os_json = ? WHERE id = ?")
        .bind(host_os.map(serde_json::to_string).transpose()?)
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn delete(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<bool> {
    let result = sqlx::query("DELETE FROM environments WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(result.rows_affected() != 0)
}

/// Store a flat JSON object inside the encrypted envelope.
#[derive(Default, PartialEq, Serialize, Deserialize)]
struct Secrets {
    #[serde(skip_serializing_if = "Option::is_none")]
    password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    passphrase: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sudo_password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    proxy_password: Option<String>,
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

    pub(crate) fn normalize_secrets(&mut self) {
        fn clear_blank(value: &mut Option<String>) {
            if value.as_deref().is_some_and(|s| s.trim().is_empty()) {
                *value = None;
            }
        }
        match self {
            Self::Ssh {
                auth, elevation, proxy, ..
            } => {
                match auth {
                    SshAuthMethod::Password { password } => clear_blank(password),
                    SshAuthMethod::KeyFile {
                        passphrase,
                        has_passphrase,
                        ..
                    } => {
                        clear_blank(passphrase);
                        *has_passphrase = passphrase.is_some();
                    }
                    SshAuthMethod::Agent => {}
                }
                if elevation.mode == SshElevationMode::None || elevation.reuse_ssh_password {
                    elevation.password = None;
                }
                clear_blank(&mut elevation.password);
                elevation.has_password = elevation.password.is_some();
                if proxy.mode != SshProxyMode::Manual {
                    proxy.url.clear();
                    proxy.username = None;
                }
                proxy.url = proxy.url.trim().to_owned();
                proxy.username = proxy
                    .username
                    .as_deref()
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned);
                if proxy.username.is_none() || proxy.password.as_deref() == Some("") {
                    proxy.password = None;
                }
                proxy.has_password = proxy.password.is_some();
            }
            Self::TcpTls {
                client_cert_pem,
                client_key_pem,
                ..
            } => {
                clear_blank(client_cert_pem);
                clear_blank(client_key_pem);
            }
            Self::Local { .. } => {}
        }
    }

    fn take_secrets(&mut self) -> Secrets {
        self.normalize_secrets();
        let mut secrets = Secrets::default();
        match self {
            Self::Ssh {
                auth, elevation, proxy, ..
            } => {
                match auth {
                    SshAuthMethod::Password { password } => secrets.password = password.take(),
                    SshAuthMethod::KeyFile { passphrase, .. } => secrets.passphrase = passphrase.take(),
                    SshAuthMethod::Agent => {}
                }
                secrets.sudo_password = elevation.password.take();
                secrets.proxy_password = proxy.password.take();
            }
            Self::TcpTls { client_key_pem, .. } => secrets.client_key_pem = client_key_pem.take(),
            Self::Local { .. } => {}
        }
        secrets
    }

    pub(crate) fn inherit_secrets(&mut self, previous: &Self) {
        fn inherit(field: &mut Option<String>, saved: &Option<String>) {
            if field.as_deref().is_none_or(|s| s.trim().is_empty()) {
                field.clone_from(saved);
            }
        }
        match (self, previous) {
            (
                Self::Ssh {
                    auth, elevation, proxy, ..
                },
                Self::Ssh {
                    auth: saved,
                    elevation: old,
                    proxy: saved_proxy,
                    ..
                },
            ) => {
                match (auth, saved) {
                    (SshAuthMethod::Password { password }, SshAuthMethod::Password { password: old }) => {
                        inherit(password, old)
                    }
                    (
                        SshAuthMethod::KeyFile {
                            key_path, passphrase, ..
                        },
                        SshAuthMethod::KeyFile {
                            key_path: path,
                            passphrase: old,
                            ..
                        },
                    ) if key_path == path => inherit(passphrase, old),
                    _ => {}
                }
                if elevation.mode == SshElevationMode::Sudo && !elevation.reuse_ssh_password {
                    inherit(&mut elevation.password, &old.password);
                }
                if proxy.mode == SshProxyMode::Manual
                    && saved_proxy.mode == SshProxyMode::Manual
                    && proxy.url.trim() == saved_proxy.url
                    && proxy.username.as_deref().map(str::trim) == saved_proxy.username.as_deref()
                    && proxy.password.as_deref().is_none_or(str::is_empty)
                {
                    proxy.password.clone_from(&saved_proxy.password);
                }
            }
            (
                Self::TcpTls { client_key_pem, .. },
                Self::TcpTls {
                    client_key_pem: old, ..
                },
            ) => inherit(client_key_pem, old),
            _ => {}
        }
    }

    fn set_secrets(&mut self, secrets: Secrets) {
        match self {
            Self::Ssh {
                auth, elevation, proxy, ..
            } => {
                match auth {
                    SshAuthMethod::Password { password } => *password = secrets.password,
                    SshAuthMethod::KeyFile { passphrase, .. } => *passphrase = secrets.passphrase,
                    SshAuthMethod::Agent => {}
                }
                elevation.password = secrets.sudo_password;
                proxy.password = secrets.proxy_password;
            }
            Self::TcpTls { client_key_pem, .. } => *client_key_pem = secrets.client_key_pem,
            Self::Local { .. } => {}
        }
    }
}

impl EnvironmentRow {
    pub fn host_os(&self) -> Option<HostOsInfo> {
        serde_json::from_str(self.host_os_json.as_deref()?).ok()
    }

    pub(crate) fn encode(mut env: Environment, sort_order: i64, provider: &dyn SecretProvider) -> AppResult<Self> {
        let secrets = env.connection.take_secrets();
        let secrets_enc = if secrets != Secrets::default() {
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
            host_os_json: None,
            sort_order,
            created_at: env.created_at,
            updated_at: env.updated_at,
        })
    }

    pub(crate) fn decode(self, provider: Option<&dyn SecretProvider>) -> AppResult<Environment> {
        let mut connection: EnvironmentConnection = serde_json::from_str(&self.config_json)?;
        if connection.kind() != self.kind {
            return Err(AppError::validation("environment.invalid_config"));
        }
        // Before elevation support, a key-file environment could encrypt only its passphrase.
        if let EnvironmentConnection::Ssh {
            auth: SshAuthMethod::KeyFile { has_passphrase, .. },
            elevation,
            proxy,
            ..
        } = &mut connection
            && !elevation.has_password
            && !proxy.has_password
        {
            *has_passphrase = self.secrets_enc.is_some();
        }
        let secrets = match (provider, self.secrets_enc) {
            (Some(provider), Some(encoded)) => {
                let json = decrypt_string(&provider.master_key()?, &encoded)?;
                serde_json::from_str(&json)?
            }
            _ => Secrets::default(),
        };
        connection.set_secrets(secrets);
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::environments::types::SshElevation;

    struct Keys;
    impl SecretProvider for Keys {
        fn master_key(&self) -> AppResult<[u8; 32]> {
            Ok([31; 32])
        }
    }

    fn environment(auth: SshAuthMethod, elevation: SshElevation) -> Environment {
        Environment {
            id: "id".into(),
            name: "ssh".into(),
            group_name: None,
            tags: vec![],
            connection: EnvironmentConnection::Ssh {
                host: "host".into(),
                port: 22,
                username: "alice".into(),
                auth,
                elevation,
                proxy: Default::default(),
                proxy_jump: None,
                docker_host_override: None,
            },
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn legacy_ssh_rows_default_to_no_elevation_and_report_saved_passphrases() -> AppResult<()> {
        let auth = SshAuthMethod::KeyFile {
            key_path: "key".into(),
            passphrase: Some("phrase".into()),
            has_passphrase: true,
        };
        let env = environment(auth, SshElevation::default());
        let mut row = EnvironmentRow::encode(env.clone(), 0, &Keys)?;
        row.config_json = serde_json::json!({
            "kind":"ssh", "host":"host", "port":22, "username":"alice",
            "auth": { "type":"key_file", "key_path":"key" }
        })
        .to_string();
        assert!(row.clone().decode(Some(&Keys))? == env);
        let public = row.decode(None)?;
        assert!(matches!(
            public.connection,
            EnvironmentConnection::Ssh {
                auth: SshAuthMethod::KeyFile {
                    has_passphrase: true,
                    passphrase: None,
                    ..
                },
                elevation: SshElevation {
                    mode: SshElevationMode::None,
                    has_password: false,
                    ..
                },
                ..
            }
        ));
        Ok(())
    }

    #[test]
    fn independent_sudo_password_is_encrypted_and_hidden_from_public_rows() -> AppResult<()> {
        let auth = SshAuthMethod::KeyFile {
            key_path: "key".into(),
            passphrase: None,
            has_passphrase: true,
        };
        let elevation = SshElevation {
            mode: SshElevationMode::Sudo,
            password: Some("sudo-secret".into()),
            ..Default::default()
        };
        let row = EnvironmentRow::encode(environment(auth, elevation), 0, &Keys)?;
        assert!(!row.config_json.contains("sudo-secret"));
        let cipher = row.secrets_enc.as_deref().unwrap();
        assert!(!cipher.contains("sudo-secret"));
        let secrets: Secrets = serde_json::from_str(&decrypt_string(&Keys.master_key()?, cipher)?)?;
        assert!(secrets.sudo_password.as_deref() == Some("sudo-secret"));
        let private = row.clone().decode(Some(&Keys))?;
        assert!(private.connection.effective_sudo_password() == Some("sudo-secret"));
        let public = row.decode(None)?;
        assert!(!serde_json::to_string(&public)?.contains("sudo-secret"));
        assert!(matches!(
            public.connection,
            EnvironmentConnection::Ssh {
                auth: SshAuthMethod::KeyFile {
                    has_passphrase: false,
                    ..
                },
                elevation: SshElevation {
                    has_password: true,
                    password: None,
                    ..
                },
                ..
            }
        ));
        Ok(())
    }

    #[test]
    fn proxy_secret_is_encrypted_redacted_and_bound_to_the_endpoint() -> AppResult<()> {
        let auth = SshAuthMethod::KeyFile {
            key_path: "key".into(),
            passphrase: None,
            has_passphrase: false,
        };
        let mut env = environment(auth, Default::default());
        let EnvironmentConnection::Ssh { proxy, .. } = &mut env.connection else {
            unreachable!()
        };
        proxy.mode = SshProxyMode::Manual;
        proxy.url = "socks5://proxy:1080".into();
        proxy.username = Some("alice".into());
        proxy.password = Some("proxy-secret".into());
        let row = EnvironmentRow::encode(env, 0, &Keys)?;
        assert!(!row.config_json.contains("proxy-secret"));
        let ciphertext = row.secrets_enc.as_deref().unwrap();
        assert!(!ciphertext.contains("proxy-secret"));
        let secrets: Secrets = serde_json::from_str(&decrypt_string(&Keys.master_key()?, ciphertext)?)?;
        assert_eq!(secrets.proxy_password.as_deref(), Some("proxy-secret"));
        let saved = row.clone().decode(Some(&Keys))?.connection;
        let public = row.decode(None)?.connection;
        let EnvironmentConnection::Ssh { proxy, auth, .. } = &public else {
            unreachable!()
        };
        assert!(proxy.has_password && proxy.password.is_none());
        assert!(matches!(
            auth,
            SshAuthMethod::KeyFile {
                has_passphrase: false,
                ..
            }
        ));
        assert!(!serde_json::to_string(&public)?.contains("proxy-secret"));
        let mut edit = public.clone();
        edit.inherit_secrets(&saved);
        assert_eq!(edit.take_secrets().proxy_password.as_deref(), Some("proxy-secret"));
        for change in ["url", "user", "disabled", "anonymous"] {
            let mut edit = public.clone();
            let EnvironmentConnection::Ssh { proxy, .. } = &mut edit else {
                unreachable!()
            };
            match change {
                "url" => proxy.url = "http://other".into(),
                "user" => proxy.username = Some("other".into()),
                "disabled" => {
                    proxy.mode = SshProxyMode::AppSettings;
                    proxy.password = Some("discard".into());
                }
                _ => {
                    proxy.username = None;
                    proxy.password = Some("discard".into());
                }
            }
            edit.inherit_secrets(&saved);
            assert!(edit.take_secrets().proxy_password.is_none());
        }
        Ok(())
    }

    #[test]
    fn disabling_sudo_or_reusing_login_discards_independent_password() -> AppResult<()> {
        for mode in [SshElevationMode::None, SshElevationMode::Sudo] {
            let auth = SshAuthMethod::Password {
                password: Some("login".into()),
            };
            let elevation = SshElevation {
                mode,
                reuse_ssh_password: mode == SshElevationMode::Sudo,
                password: Some("discard".into()),
                has_password: true,
            };
            let row = EnvironmentRow::encode(environment(auth, elevation), 0, &Keys)?;
            let env = row.decode(Some(&Keys))?;
            assert!(env.connection.effective_sudo_password() == (mode == SshElevationMode::Sudo).then_some("login"));
            assert!(matches!(
                env.connection,
                EnvironmentConnection::Ssh {
                    elevation: SshElevation {
                        has_password: false,
                        password: None,
                        ..
                    },
                    ..
                }
            ));
        }
        Ok(())
    }
}
