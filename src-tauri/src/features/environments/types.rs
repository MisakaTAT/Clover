use serde::{Deserialize, Serialize};
use specta::Type;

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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SshAuthMethod {
    Password {
        #[serde(skip_serializing_if = "Option::is_none")]
        password: Option<String>,
    },
    KeyFile {
        key_path: String,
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
        connection: EnvironmentConnection,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CreateEnvironmentInput {
    pub name: String,
    pub group_name: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub connection: EnvironmentConnection,
}

/// Full replacement of public fields. An omitted or empty secret keeps its previous value.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct UpdateEnvironmentInput {
    pub name: String,
    pub group_name: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub connection: EnvironmentConnection,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct EnvironmentSummary {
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
