use crate::config::timeouts::{DOCKER_HIJACK_ERROR_READ_TIMEOUT, DOCKER_HIJACK_HEAD_READ_TIMEOUT};
use std::pin::Pin;

use hyper::{Method, StatusCode, http::uri::PathAndQuery};
use serde::Serialize;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::time::timeout;

use crate::{AppError, AppResult, docker::client::docker_api_error};

pub trait HijackIo: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> HijackIo for T {}
pub type BoxedHijackIo = Pin<Box<dyn HijackIo>>;

pub struct DockerHijackConnection {
    io: BoxedHijackIo,
    pending: Vec<u8>,
}

impl DockerHijackConnection {
    pub async fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.pending.is_empty() {
            return self.io.read(buf).await;
        }
        let n = self.pending.len().min(buf.len());
        buf[..n].copy_from_slice(&self.pending[..n]);
        self.pending.drain(..n);
        Ok(n)
    }

    pub async fn write_all(&mut self, buf: &[u8]) -> std::io::Result<()> {
        self.io.write_all(buf).await?;
        self.io.flush().await
    }

    pub async fn shutdown(&mut self) -> std::io::Result<()> {
        self.io.shutdown().await
    }
}

pub(super) async fn open_with_host<T: Serialize>(
    mut io: BoxedHijackIo,
    method: Method,
    path: &str,
    body: &T,
    host: &str,
) -> AppResult<DockerHijackConnection> {
    let path = path
        .parse::<PathAndQuery>()
        .map_err(|_| AppError::validation("environment.invalid_config"))?;
    let body = serde_json::to_vec(body)?;
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: {}\r\n\r\n",
        body.len()
    );
    timeout(DOCKER_HIJACK_HEAD_READ_TIMEOUT, async {
        io.write_all(request.as_bytes()).await?;
        io.write_all(&body).await?;
        io.flush().await?;
        read_response(io).await
    })
    .await
    .map_err(|_| AppError::timeout("docker.hijack_timeout").retryable(true))?
}

const LIMIT: u64 = 64 * 1024;

async fn read_response(io: BoxedHijackIo) -> AppResult<DockerHijackConnection> {
    // Keep the reader outside Take so bytes read ahead survive the protocol switch.
    let mut reader = BufReader::new(io);
    let mut head = (&mut reader).take(LIMIT);
    let mut line = String::new();
    head.read_line(&mut line).await?;
    let status = line
        .split_whitespace()
        .nth(1)
        .and_then(|s| StatusCode::from_bytes(s.as_bytes()).ok())
        .ok_or_else(|| AppError::internal("docker.hijack_status_invalid"))?;
    let mut length = None;
    let mut chunked = false;
    loop {
        line.clear();
        if head.read_line(&mut line).await? == 0 {
            return Err(if head.limit() == 0 {
                AppError::internal("docker.hijack_head_too_large")
            } else {
                AppError::unavailable("docker.hijack_closed")
            });
        }
        if line == "\r\n" {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse::<u64>().ok();
            }
            if key.eq_ignore_ascii_case("transfer-encoding") {
                chunked = value.trim().eq_ignore_ascii_case("chunked");
            }
        }
    }
    if status == StatusCode::SWITCHING_PROTOCOLS || status.is_success() {
        let pending = reader.buffer().to_vec();
        return Ok(DockerHijackConnection {
            io: reader.into_inner(),
            pending,
        });
    }

    let mut body = Vec::new();
    let mut source = reader.take(length.unwrap_or(LIMIT).min(LIMIT));
    // Preserve the HTTP error even when a daemon omits framing or stalls mid-body.
    let _ = timeout(DOCKER_HIJACK_ERROR_READ_TIMEOUT, async {
        if chunked {
            loop {
                line.clear();
                source.read_line(&mut line).await?;
                let size = line.split(';').next().unwrap_or_default().trim();
                let Ok(size) = u64::from_str_radix(size, 16) else { break };
                if size == 0 {
                    break;
                }
                (&mut source).take(size).read_to_end(&mut body).await?;
                source.read_exact(&mut [0; 2]).await?;
            }
        } else {
            source.read_to_end(&mut body).await?;
        }
        Ok::<_, std::io::Error>(())
    })
    .await;
    let message = serde_json::from_slice::<serde_json::Value>(&body)
        .ok()
        .and_then(|value| value["message"].as_str().map(str::to_owned))
        .unwrap_or_else(|| String::from_utf8_lossy(&body).trim().to_owned());
    Err(docker_api_error(
        status.as_u16(),
        (!message.is_empty()).then_some(message),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::duplex;

    #[tokio::test]
    async fn upgrade_preserves_read_ahead_and_duplex_io() {
        let (client, mut server) = duplex(1024);
        let peer = tokio::spawn(async move {
            let mut request = vec![];
            while !request.ends_with(b"\r\n\r\n") {
                request.push(server.read_u8().await.unwrap());
            }
            let text = String::from_utf8(request).unwrap();
            assert!(text.starts_with("POST /exec/1/start HTTP/1.1\r\n"));
            assert!(text.contains("Connection: Upgrade\r\nUpgrade: tcp"));
            let mut payload = [0; 12];
            server.read_exact(&mut payload).await.unwrap();
            assert_eq!(&payload, br#"{"Tty":true}"#);
            server
                .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: tcp\r\n\r\nready")
                .await
                .unwrap();
            assert_eq!(server.read_u8().await.unwrap(), b'x');
            server.write_all(b"!").await.unwrap();
        });
        let mut conn = open_with_host(
            Box::pin(client),
            Method::POST,
            "/exec/1/start",
            &json!({"Tty":true}),
            "localhost",
        )
        .await
        .unwrap();
        let mut buf = [0; 3];
        assert_eq!(conn.read(&mut buf).await.unwrap(), 3);
        assert_eq!(&buf, b"rea");
        assert_eq!(conn.read(&mut buf).await.unwrap(), 2);
        assert_eq!(&buf[..2], b"dy");
        conn.write_all(b"x").await.unwrap();
        assert_eq!(conn.read(&mut buf).await.unwrap(), 1);
        assert_eq!(buf[0], b'!');
        peer.await.unwrap();
    }

    #[tokio::test]
    async fn finds_header_terminator_from_offset() -> AppResult<()> {
        let (client, mut server) = duplex(128);
        server.write_all(b"HTTP/1.1 200 OK\r\nA: b\r\n\r\nbody").await?;
        let mut io = read_response(Box::pin(client)).await?;
        let mut bytes = [0; 4];
        assert_eq!(io.read(&mut bytes).await?, 4);
        assert_eq!(&bytes, b"body");
        for truncated in [b"HTTP/1.1 200 OK\r\n".as_slice(), b"abc"] {
            let (client, mut server) = duplex(128);
            server.write_all(truncated).await?;
            server.shutdown().await?;
            assert!(read_response(Box::pin(client)).await.is_err());
        }
        Ok(())
    }
    #[tokio::test]
    async fn does_not_miss_terminator_spanning_reads() -> AppResult<()> {
        let (client, mut server) = duplex(1);
        let writer = tokio::spawn(async move { server.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await });
        read_response(Box::pin(client)).await?;
        writer.await??;
        Ok(())
    }

    #[tokio::test]
    async fn parses_docker_errors() {
        for response in [
            "Content-Length: 18\r\n\r\n{\"message\":\"gone\"}",
            "Transfer-Encoding: chunked\r\n\r\n12\r\n{\"message\":\"gone\"}\r\n0\r\n\r\n",
        ] {
            let (client, mut server) = duplex(1024);
            server
                .write_all(format!("HTTP/1.1 404 Not Found\r\n{response}").as_bytes())
                .await
                .unwrap();
            let err = open_with_host(Box::pin(client), Method::POST, "/exec", &json!({}), "localhost")
                .await
                .err()
                .unwrap();
            assert_eq!(err.kind, crate::AppErrorKind::NotFound);
            assert_eq!(err.detail.as_deref(), Some("gone"));
        }
    }
}
