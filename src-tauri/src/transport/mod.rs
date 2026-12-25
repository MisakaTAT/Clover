use std::sync::Arc;

use async_trait::async_trait;
use bollard::{BollardRequest, errors::Error as BollardError};
use hyper::{Method, Response, body::Incoming, http::uri::Authority};
use serde_json::Value;

use crate::{AppError, AppResult};

pub mod detect;
pub mod executor;
pub mod hijack;
mod http;
pub mod local;
pub(crate) mod proxy_dial;
mod registry;
pub mod ssh;
pub mod tcp_tls;

pub use executor::{HostExecutor, LocalHostExecutor, UnsupportedHostExecutor};
pub use hijack::{BoxedHijackIo, DockerHijackConnection};
pub use http::{DockerConnector, HttpTransport};
pub use local::LocalDockerTransport;
pub use registry::{EnvironmentContext, SshTransportFactory, TransportRegistry};
pub use ssh::DefaultSshTransportFactory;
pub use tcp_tls::TcpTlsDockerTransport;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DockerEndpoint {
    Unix { path: String },
    Tcp { host: String, port: u16, tls: bool },
    NamedPipe { path: String },
}

pub fn parse_docker_host(raw: &str) -> AppResult<DockerEndpoint> {
    let raw = raw.trim();
    if raw == "fd://" {
        return Ok(DockerEndpoint::Unix {
            path: "/var/run/docker.sock".into(),
        });
    }
    if let Some(path) = raw.strip_prefix("unix://") {
        if path.trim().is_empty() {
            return Err(AppError::validation("docker.socket_path_empty"));
        }
        return Ok(DockerEndpoint::Unix {
            path: path.trim().into(),
        });
    }
    if let Some(path) = raw.strip_prefix("npipe://") {
        let path = path.replace('/', r"\");
        if path.strip_prefix(r"\\.\pipe\").is_none_or(str::is_empty) {
            return Err(AppError::validation("docker.host_unsupported").param("raw", raw));
        }
        return Ok(DockerEndpoint::NamedPipe { path });
    }
    let (scheme, target) = raw.split_once("://").unwrap_or_default();
    let default_port = match scheme {
        "tcp" => None,
        "http" => Some(80),
        "https" => Some(443),
        _ => return Err(AppError::validation("docker.host_unsupported").param("raw", raw)),
    };
    let target = target.strip_suffix('/').unwrap_or(target);
    let invalid = || AppError::validation("docker.tcp_host_invalid").param("raw", raw);
    if target.contains('@') || target.is_empty() {
        return Err(invalid());
    }
    let authority = target.parse::<Authority>().map_err(|_| invalid())?;
    let host = authority.host();
    let port = if target.len() == host.len() {
        default_port.ok_or_else(invalid)?
    } else {
        authority
            .port_u16()
            .filter(|p| *p != 0)
            .ok_or_else(|| AppError::validation("docker.tcp_port_invalid").param("raw", raw))?
    };
    let host = match host {
        "" | "0.0.0.0" => "127.0.0.1",
        "[::]" => "::1",
        h => h.trim_matches(['[', ']']),
    };
    Ok(DockerEndpoint::Tcp {
        host: host.into(),
        port,
        tls: scheme == "https",
    })
}

pub type DockerResponse = Result<Response<Incoming>, BollardError>;

#[async_trait]
pub trait DockerTransport: Send + Sync {
    async fn send_pooled(&self, request: BollardRequest) -> DockerResponse;
    async fn send_dedicated(&self, request: BollardRequest) -> DockerResponse;
    async fn open_hijack_json(&self, method: Method, path: &str, body: &Value) -> AppResult<DockerHijackConnection>;
    fn invalidate(&self);
}

pub type SharedTransport = Arc<dyn DockerTransport>;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoint_schemes() {
        use DockerEndpoint::*;
        assert_eq!(
            parse_docker_host("unix:///tmp/docker.sock").unwrap(),
            Unix {
                path: "/tmp/docker.sock".into()
            }
        );
        assert_eq!(
            parse_docker_host("fd://").unwrap(),
            Unix {
                path: "/var/run/docker.sock".into()
            }
        );
        assert_eq!(
            parse_docker_host("npipe:////./pipe/docker_engine").unwrap(),
            NamedPipe {
                path: r"\\.\pipe\docker_engine".into()
            }
        );
        for (raw, host, port) in [
            ("tcp://[::1]:2375", "::1", 2375),
            ("tcp://0.0.0.0:2375", "127.0.0.1", 2375),
            ("http://example.com/", "example.com", 80),
            ("https://example.com", "example.com", 443),
            ("https://localhost:2376", "localhost", 2376),
        ] {
            assert_eq!(
                parse_docker_host(raw).unwrap(),
                Tcp {
                    host: host.into(),
                    port,
                    tls: raw.starts_with("https://")
                }
            );
        }
        for raw in [
            "unix://",
            "npipe://",
            "tcp://host",
            "tcp://host:65536",
            "tcp://host:0",
            "http://a:b",
            "https://a/b",
            "ssh://host",
            "http://user@host",
        ] {
            assert!(parse_docker_host(raw).is_err(), "{raw}");
        }
    }
}
