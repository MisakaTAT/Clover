use super::{
    BoxedHijackIo, DockerConnector, DockerEndpoint, HttpTransport, detect::detect_local_sockets, parse_docker_host,
    tcp_tls::TcpConnector,
};
use crate::{AppError, AppResult};
use async_trait::async_trait;

pub enum LocalConnector {
    Socket(String),
    Tcp(TcpConnector),
}

pub type LocalDockerTransport = HttpTransport<LocalConnector>;

impl LocalDockerTransport {
    pub(crate) fn resolve_path(socket_path: Option<&str>) -> AppResult<String> {
        let detected;
        let path = match socket_path.map(str::trim).filter(|s| !s.is_empty()) {
            Some(path) => path,
            None => {
                detected = detect_local_sockets()
                    .into_iter()
                    .find(|s| s.accessible)
                    .ok_or_else(|| AppError::unavailable("docker.socket_open_failed"))?;
                &detected.path
            }
        };
        Ok(path.to_owned())
    }

    pub fn new(socket_path: Option<&str>) -> AppResult<Self> {
        let path = Self::resolve_path(socket_path)?;
        let path = path.as_str();
        let connector = if path.contains("://") {
            match parse_docker_host(path)? {
                DockerEndpoint::Unix { path } | DockerEndpoint::NamedPipe { path } => LocalConnector::Socket(path),
                DockerEndpoint::Tcp { .. } => LocalConnector::Tcp(TcpConnector::new(path, true, None, None, None)?),
            }
        } else {
            LocalConnector::Socket(path.into())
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
