use super::{BoxedHijackIo, tcp_tls::tls_config};
use crate::{AppError, AppResult, config::timeouts::SSH_CONNECT_TIMEOUT};
use hyper::Uri;
use hyper_util::client::proxy::matcher::{Intercept, Matcher};
use reqwest::Url;
use rustls::pki_types::ServerName;
use std::{io, net::IpAddr, sync::Arc};
use tokio::{
    io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
    time::timeout,
};
use tokio_rustls::TlsConnector;

const MAX_HEADER: u64 = 16 * 1024;

fn invalid() -> AppError {
    AppError::validation("network_settings.proxy_invalid")
}

fn failed(error: io::Error) -> AppError {
    let failure = match error.kind() {
        io::ErrorKind::PermissionDenied => AppError::permission("ssh.proxy_failed"),
        _ => AppError::unavailable("ssh.proxy_failed").retryable(true),
    };
    failure.with_detail(error.to_string())
}

fn authority(host: &str, port: u16) -> AppResult<String> {
    let host = host.trim_matches(['[', ']']);
    if host.is_empty()
        || port == 0
        || host
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "@/?#[]".contains(c))
    {
        return Err(AppError::validation("ssh.address_invalid"));
    }
    if host.contains(':') {
        let ip = host
            .parse::<std::net::Ipv6Addr>()
            .map_err(|_| AppError::validation("ssh.address_invalid"))?;
        return Ok(format!("[{ip}]:{port}"));
    }
    Ok(format!("{host}:{port}"))
}

// A TCP tunnel follows the system HTTPS (CONNECT) proxy rules.
pub(crate) fn tunnel_target(host: &str, port: u16) -> AppResult<Uri> {
    Uri::builder()
        .scheme("https")
        .authority(authority(host, port)?)
        .path_and_query("/")
        .build()
        .map_err(|_| AppError::validation("ssh.address_invalid"))
}

pub(crate) async fn dial_via_proxy(proxy_url: &Url, target_host: &str, target_port: u16) -> AppResult<BoxedHijackIo> {
    // Matcher decodes URL userinfo once and supplies Basic or RFC 1929 credentials.
    let proxy = Matcher::builder()
        .all(proxy_url.as_str())
        .build()
        .intercept(&tunnel_target(target_host, target_port)?)
        .ok_or_else(invalid)?;
    dial_intercept(&proxy, target_host, target_port).await
}

pub(crate) async fn dial_intercept(proxy: &Intercept, host: &str, port: u16) -> AppResult<BoxedHijackIo> {
    let target = authority(host, port)?;
    let setup = async {
        match proxy.uri().scheme_str() {
            Some("socks5" | "socks5h") => {
                let upstream = SocksProxy::from_intercept(proxy)?;
                let stream = upstream
                    .connect(host.trim_matches(['[', ']']), port)
                    .await
                    .map_err(failed)?;
                Ok(Box::pin(stream) as BoxedHijackIo)
            }
            Some("http" | "https") => http_connect(proxy, &target).await,
            _ => Err(invalid()),
        }
    };
    timeout(SSH_CONNECT_TIMEOUT, setup).await.map_err(|_| {
        AppError::timeout("ssh.connect_timeout")
            .param("host", host)
            .param("port", port)
            .retryable(true)
    })?
}

async fn http_connect(proxy: &Intercept, target: &str) -> AppResult<BoxedHijackIo> {
    let uri = proxy.uri();
    let host = uri.host().ok_or_else(invalid)?.trim_matches(['[', ']']);
    let secure = uri.scheme_str() == Some("https");
    let port = uri.port_u16().unwrap_or(if secure { 443 } else { 80 });
    let socket = TcpStream::connect((host, port)).await.map_err(failed)?;
    let mut io: BoxedHijackIo = if secure {
        let name = ServerName::try_from(host.to_owned()).map_err(|_| invalid())?;
        let config = tokio::task::spawn_blocking(|| tls_config(true, None, None, None))
            .await?
            .map_err(|error| AppError::unavailable("ssh.proxy_failed").with_source(error))?;
        let connector = TlsConnector::from(Arc::new(config));
        Box::pin(connector.connect(name, socket).await.map_err(failed)?)
    } else {
        Box::pin(socket)
    };
    let mut head = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n").into_bytes();
    if let Some(auth) = proxy.basic_auth() {
        head.extend_from_slice(b"Proxy-Authorization: ");
        head.extend_from_slice(auth.as_bytes());
        head.extend_from_slice(b"\r\n");
    }
    head.extend_from_slice(b"\r\n");
    io.write_all(&head).await.map_err(failed)?;
    io.flush().await.map_err(failed)?;
    // Keep the buffered stream so a coalesced SSH banner is read before socket data.
    let mut stream = BufReader::new(io);
    let response = read_head(&mut stream).await.map_err(failed)?;
    let mut headers = [httparse::EMPTY_HEADER; 128];
    let mut parsed = httparse::Response::new(&mut headers);
    let parsed_status = parsed
        .parse(&response)
        .map_err(|error| AppError::unavailable("ssh.proxy_failed").with_source(error))?;
    if !parsed_status.is_complete() {
        return Err(AppError::unavailable("ssh.proxy_failed").with_detail("Incomplete HTTP CONNECT response"));
    }
    let malformed =
        || AppError::unavailable("ssh.proxy_failed").with_detail("HTTP CONNECT response has no status code");
    let code = parsed.code.ok_or_else(malformed)?;
    if !(200..300).contains(&code) {
        let failure = match code {
            401 | 407 => AppError::auth("ssh.proxy_failed"),
            403 => AppError::permission("ssh.proxy_failed"),
            _ => AppError::unavailable("ssh.proxy_failed"),
        };
        return Err(failure.with_detail(format!("HTTP {code}")));
    }
    Ok(Box::pin(stream))
}

pub(crate) async fn read_head(client: &mut (impl AsyncBufRead + Unpin)) -> io::Result<Vec<u8>> {
    let mut limited = client.take(MAX_HEADER);
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        if limited.read_until(b'\n', &mut head).await? == 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(head)
}

#[derive(PartialEq, Eq, Hash)]
pub(crate) struct SocksProxy {
    host: String,
    port: u16,
    auth: Option<Vec<u8>>,
}

impl SocksProxy {
    pub(crate) fn from_intercept(proxy: &Intercept) -> AppResult<Self> {
        let uri = proxy.uri();
        let host = uri.host().ok_or_else(invalid)?.trim_matches(['[', ']']).to_owned();
        // Matcher percent-decodes both fields once for SOCKS proxies.
        let auth = if let Some((user, pass)) = proxy.raw_auth() {
            let mut packet = vec![0x01];
            for field in [user, pass] {
                packet.push(u8::try_from(field.len()).map_err(|_| invalid())?);
                packet.extend_from_slice(field.as_bytes());
            }
            Some(packet)
        } else {
            None
        };
        Ok(Self {
            host,
            port: uri.port_u16().unwrap_or(1080),
            auth,
        })
    }

    pub(crate) async fn connect(&self, host: &str, port: u16) -> io::Result<TcpStream> {
        let mut stream = TcpStream::connect((self.host.as_str(), self.port)).await?;
        let method = if self.auth.is_some() { 0x02 } else { 0x00 };
        stream.write_all(&[0x05, 0x01, method]).await?;
        let mut response = [0; 2];
        stream.read_exact(&mut response).await?;
        if response != [0x05, method] {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "SOCKS5 authentication method rejected",
            ));
        }
        if let Some(auth) = &self.auth {
            stream.write_all(auth).await?;
            stream.read_exact(&mut response).await?;
            if response != [0x01, 0x00] {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "SOCKS5 authentication failed",
                ));
            }
        }

        let mut command = vec![0x05, 0x01, 0x00];
        match host.parse::<IpAddr>() {
            Ok(IpAddr::V4(ip)) => {
                command.push(0x01);
                command.extend_from_slice(&ip.octets());
            }
            Ok(IpAddr::V6(ip)) => {
                command.push(0x04);
                command.extend_from_slice(&ip.octets());
            }
            Err(_) => {
                let length = u8::try_from(host.len()).map_err(|_| io::ErrorKind::InvalidInput)?;
                command.extend_from_slice(&[0x03, length]);
                command.extend_from_slice(host.as_bytes());
            }
        }
        command.extend_from_slice(&port.to_be_bytes());
        stream.write_all(&command).await?;
        let mut reply = [0; 4];
        stream.read_exact(&mut reply).await?;
        if reply[0] != 0x05 || reply[2] != 0x00 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let address_len = match reply[3] {
            0x01 => 4,
            0x03 => stream.read_u8().await? as usize,
            0x04 => 16,
            _ => return Err(io::ErrorKind::InvalidData.into()),
        };
        stream.read_exact(&mut [0; 257][..address_len + 2]).await?;
        if reply[1] != 0 {
            return Err(io::Error::other(format!("SOCKS5 CONNECT rejected (code {})", reply[1])));
        }
        Ok(stream)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn socks_authenticates_and_sends_domain_to_proxy() -> AppResult<()> {
        for scheme in ["socks5", "socks5h"] {
            let listener = TcpListener::bind("127.0.0.1:0").await?;
            let url = Url::parse(&format!("{scheme}://a%40b:p%3A%25@{}", listener.local_addr()?)).unwrap();
            let server = tokio::spawn(async move {
                let (mut peer, _) = listener.accept().await.unwrap();
                let mut greeting = [0; 3];
                peer.read_exact(&mut greeting).await.unwrap();
                assert_eq!(greeting, [5, 1, 2]);
                peer.write_all(&[5, 2]).await.unwrap();
                let mut auth = [0; 9];
                peer.read_exact(&mut auth).await.unwrap();
                assert_eq!(&auth, b"\x01\x03a@b\x03p:%");
                peer.write_all(&[1, 0]).await.unwrap();
                let mut connect = [0; 18];
                peer.read_exact(&mut connect).await.unwrap();
                assert_eq!(&connect, b"\x05\x01\x00\x03\x0bexample.org\x00\x16");
                peer.write_all(b"\x05\x00\x00\x03\x03bnd\x12\x34SSH").await.unwrap();
            });
            let mut stream = dial_via_proxy(&url, "example.org", 22).await?;
            let mut banner = [0; 3];
            stream.read_exact(&mut banner).await?;
            assert_eq!(&banner, b"SSH");
            server.await?;
        }
        Ok(())
    }

    #[tokio::test]
    async fn http_connect_authenticates_and_preserves_the_ssh_banner() -> AppResult<()> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let mut url = Url::parse(&format!("http://{}", listener.local_addr()?)).unwrap();
        url.set_username("a@b").unwrap();
        url.set_password(Some("p:%25")).unwrap();
        let server = tokio::spawn(async move {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let head = read_head(&mut peer).await.unwrap();
            let auth = STANDARD.encode("a@b:p:%");
            assert_eq!(head, format!("CONNECT example.org:2222 HTTP/1.1\r\nHost: example.org:2222\r\nProxy-Authorization: Basic {auth}\r\n\r\n").as_bytes());
            peer.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\nSSH-2.0-mock\r\n")
                .await
                .unwrap();
            let mut line = String::new();
            peer.read_line(&mut line).await.unwrap();
            assert_eq!(line, "client\r\n");
        });
        let mut stream = BufReader::new(dial_via_proxy(&url, "example.org", 2222).await?);
        let mut line = String::new();
        stream.read_line(&mut line).await?;
        assert_eq!(line, "SSH-2.0-mock\r\n");
        stream.write_all(b"client\r\n").await?;
        server.await?;
        Ok(())
    }

    #[tokio::test]
    async fn http_rejection_exposes_only_status_and_brackets_ipv6() -> AppResult<()> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = Url::parse(&format!("http://{}", listener.local_addr()?)).unwrap();
        let server = tokio::spawn(async move {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let head = read_head(&mut peer).await.unwrap();
            assert!(head.starts_with(b"CONNECT [::1]:22 HTTP/1.1\r\n"));
            peer.write_all(b"HTTP/1.1 407 sensitive\r\nX-Error: sensitive\r\n\r\n")
                .await
                .unwrap();
        });
        let error = dial_via_proxy(&url, "::1", 22).await.err().unwrap();
        assert_eq!(error.code, "ssh.proxy_failed");
        assert_eq!(error.kind, crate::AppErrorKind::Auth);
        assert_eq!(error.detail.as_deref(), Some("HTTP 407"));
        server.await?;
        Ok(())
    }
}
