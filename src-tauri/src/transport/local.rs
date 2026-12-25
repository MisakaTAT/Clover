use super::{
    BoxedHijackIo, DockerConnector, DockerEndpoint, HttpTransport, detect::detected_endpoints, parse_docker_host,
    tcp_tls::TcpConnector,
};
use crate::{AppError, AppResult};
use async_trait::async_trait;

pub enum LocalConnector {
    Socket(String),
    Tcp(TcpConnector),
}

pub type LocalDockerTransport = HttpTransport<LocalConnector>;

fn socket_host(path: &str) -> String {
    if cfg!(windows) {
        format!("npipe://{}", path.replace('\\', "/"))
    } else {
        format!("unix://{path}")
    }
}

impl LocalDockerTransport {
    pub(crate) fn resolve_host(socket_path: Option<&str>) -> AppResult<(String, DockerEndpoint)> {
        if let Some(path) = socket_path.map(str::trim).filter(|s| !s.is_empty()) {
            let host = if path.contains("://") {
                path.to_owned()
            } else {
                socket_host(path)
            };
            let endpoint = parse_docker_host(&host)?;
            return Ok((host, endpoint));
        }
        let (socket, endpoint) = detected_endpoints()
            .find(|(socket, _)| socket.accessible)
            .ok_or_else(|| AppError::unavailable("docker.socket_open_failed"))?;
        let host = match endpoint {
            DockerEndpoint::Tcp { .. } => socket.path,
            _ => socket_host(&socket.path),
        };
        Ok((host, endpoint))
    }

    pub fn new(endpoint: DockerEndpoint) -> AppResult<Self> {
        let connector = match endpoint {
            DockerEndpoint::Unix { path } | DockerEndpoint::NamedPipe { path } => LocalConnector::Socket(path),
            DockerEndpoint::Tcp { .. } => LocalConnector::Tcp(TcpConnector::new(endpoint, true, None, None, None)?),
        };
        Ok(Self::from_connector(connector))
    }
}

#[async_trait]
impl DockerConnector for LocalConnector {
    async fn connect(&self) -> AppResult<BoxedHijackIo> {
        let path = match self {
            Self::Socket(path) => path,
            Self::Tcp(tcp) => return tcp.connect().await,
        };
        #[cfg(unix)]
        let stream = tokio::net::UnixStream::connect(path).await;
        #[cfg(windows)]
        let stream = tokio::net::windows::named_pipe::ClientOptions::new().open(path);
        let stream = stream.map_err(|e| {
            AppError::unavailable("docker.socket_open_failed")
                .with_source(e)
                .retryable(true)
        })?;
        Ok(Box::pin(stream))
    }

    fn authority(&self) -> &str {
        match self {
            Self::Socket(_) => "localhost",
            Self::Tcp(tcp) => tcp.authority(),
        }
    }
}
