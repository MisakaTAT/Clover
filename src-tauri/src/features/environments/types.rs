use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SshProxyMode {
    #[default]
    Direct,
    AppSettings,
    Manual,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SshProxy {
    #[serde(default)]
    pub mode: SshProxyMode,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default)]
    pub has_password: bool,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SshElevationMode {
    #[default]
    None,
    Sudo,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SshElevation {
    #[serde(default)]
    pub mode: SshElevationMode,
    #[serde(default)]
    pub reuse_ssh_password: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default)]
    pub has_password: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EnvironmentConnection {
    Local {
        socket_path: Option<String>,
    },
    Ssh {
        host: String,
        port: u16,
        username: String,
        auth: SshAuthMethod,
        #[serde(default)]
        elevation: SshElevation,
        #[serde(default)]
        proxy: SshProxy,
        proxy_jump: Option<String>,
        docker_host_override: Option<String>,
    },
    TcpTls {
        endpoint: String,
        tls_verify: bool,
        ca_cert_pem: Option<String>,
        client_cert_pem: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        client_key_pem: Option<String>,
    },
}

impl EnvironmentConnection {
    pub(crate) fn effective_sudo_password(&self) -> Option<&str> {
        let Self::Ssh { auth, elevation, .. } = self else {
            return None;
        };
        if elevation.mode != SshElevationMode::Sudo {
            return None;
        }
        if elevation.reuse_ssh_password
            && let SshAuthMethod::Password { password } = auth
        {
            return password.as_deref();
        }
        elevation.password.as_deref()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SshAuthMethod {
    Password {
        #[serde(skip_serializing_if = "Option::is_none")]
        password: Option<String>,
    },
    KeyFile {
        key_path: String,
        #[serde(default)]
        has_passphrase: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        passphrase: Option<String>,
    },
    Agent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Environment {
    pub id: String,
    pub name: String,
    pub group_name: Option<String>,
    pub tags: Vec<String>,
    pub connection: EnvironmentConnection,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct EnvironmentCapabilities {
    pub host_shell: bool,
    pub port_forward: bool,
    pub daemon_config: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct DetectedLocalSocket {
    pub path: String,
    pub label: String,
    pub exists: bool,
    pub accessible: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "source", rename_all = "snake_case")]
pub enum EnvironmentConnectionTest {
    Saved {
        id: String,
    },
    Draft {
        id: Option<String>,
        connection: Box<EnvironmentConnection>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct EnvironmentInput {
    pub name: String,
    pub group_name: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub connection: EnvironmentConnection,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct HostOsInfo {
    /// Normalized OS identifier used by the icon registry.
    pub id: String,
    /// Human-readable OS name, including the version when known.
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct EnvironmentSummary {
    pub host_os: Option<HostOsInfo>,
    pub id: String,
    pub name: String,
    pub group_name: Option<String>,
    pub tags: Vec<String>,
    /// Public configuration only, suitable for listing and editing.
    pub connection: EnvironmentConnection,
    pub capabilities: EnvironmentCapabilities,
    pub connection_revision: u32,
    pub created_at: String,
    pub updated_at: String,
}
