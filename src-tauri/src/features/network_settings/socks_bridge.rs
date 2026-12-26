use crate::transport::proxy_dial::{SocksProxy, read_head};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use hyper::Uri;
use std::{io, net::SocketAddr, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncWriteExt, BufReader, copy_bidirectional},
    net::{TcpListener, TcpStream},
    time::timeout,
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const SETUP_TIMEOUT: Duration = Duration::from_secs(12);
// libgit2 waits for a Basic challenge before sending credentials from the proxy URL.
const AUTH_REQUIRED: &[u8] = b"HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"Clover\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
const BAD_GATEWAY: &[u8] = b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n";
const BAD_REQUEST: &[u8] = b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n";
const ESTABLISHED: &[u8] = b"HTTP/1.1 200 Connection Established\r\n\r\n";

pub(super) struct SocksBridge {
    addr: SocketAddr,
    token: String,
    stop: CancellationToken,
}

impl SocksBridge {
    pub(super) async fn start(upstream: Arc<SocksProxy>) -> io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let token = Uuid::new_v4().to_string();
        let addr = listener.local_addr()?;
        let auth: Arc<str> = format!("Basic {}", STANDARD.encode(format!("clover:{token}"))).into();
        let stop = CancellationToken::new();
        tokio::spawn(serve(listener, upstream, auth, stop.clone()));
        Ok(Self { addr, token, stop })
    }

    pub(super) fn http_proxy_url(&self) -> String {
        format!("http://clover:{}@{}", self.token, self.addr)
    }

    // libgit2 2.0 connects directly to the remote for plain HTTP, even with ProxyOptions.
    pub(super) fn http_remote(&self, target: &Uri) -> Option<String> {
        if target.scheme_str() != Some("http") {
            return None;
        }
        Some(format!(
            "http://{}/_clover/{}{}",
            self.addr,
            target.authority()?,
            target.path_and_query()?
        ))
    }
}

impl Drop for SocksBridge {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

async fn serve(listener: TcpListener, upstream: Arc<SocksProxy>, auth: Arc<str>, stop: CancellationToken) {
    while let Some(accepted) = stop.run_until_cancelled(listener.accept()).await {
        let (client, _) = match accepted {
            Ok(connection) => connection,
            Err(error) => {
                log::warn!("Git proxy listener accept failed: {error}");
                break;
            }
        };
        let upstream = upstream.clone();
        let auth = auth.clone();
        let stop = stop.clone();
        tokio::spawn(async move {
            if let Some(Err(error)) = stop.run_until_cancelled(forward(client, &upstream, &auth)).await {
                log::debug!("Git proxy connection closed: {error}");
            }
        });
    }
}

struct Request {
    host: String,
    port: u16,
    http_head: Option<Vec<u8>>,
}

fn parse_request(head: &[u8], auth: &str, local: SocketAddr) -> Result<Request, &'static [u8]> {
    let mut headers = [httparse::EMPTY_HEADER; 128];
    let mut req = httparse::Request::new(&mut headers);
    if req.parse(head).map_err(|_| BAD_REQUEST)? != httparse::Status::Complete(head.len()) {
        return Err(BAD_REQUEST);
    }
    let mut credentials = req
        .headers
        .iter()
        .filter(|h| h.name.eq_ignore_ascii_case("Proxy-Authorization"));
    if credentials.next().map(|h| h.value) != Some(auth.as_bytes()) || credentials.next().is_some() {
        return Err(AUTH_REQUIRED);
    }
    let method = req.method.ok_or(BAD_REQUEST)?;
    let mut target = req.path.ok_or(BAD_REQUEST)?.parse::<Uri>().map_err(|_| BAD_REQUEST)?;
    if target.scheme_str() == Some("http") && target.authority().is_some_and(|a| a.as_str() == local.to_string()) {
        let origin = target
            .path_and_query()
            .ok_or(BAD_REQUEST)?
            .as_str()
            .strip_prefix("/_clover/")
            .ok_or(BAD_REQUEST)?;
        target = format!("http://{origin}").parse().map_err(|_| BAD_REQUEST)?;
    }
    let authority = target.authority().ok_or(BAD_REQUEST)?;
    let host = authority.host().trim_matches(['[', ']']).to_owned();
    if host.is_empty() || host.len() > 255 || authority.as_str().contains('@') {
        return Err(BAD_REQUEST);
    }
    if method == "CONNECT" {
        if target.scheme().is_some() || target.path_and_query().is_some() {
            return Err(BAD_REQUEST);
        }
        return Ok(Request {
            host,
            port: authority.port_u16().ok_or(BAD_REQUEST)?,
            http_head: None,
        });
    }
    if target.scheme_str() != Some("http") {
        return Err(BAD_REQUEST);
    }
    let path = target.path_and_query().ok_or(BAD_REQUEST)?;
    let version = req.version.ok_or(BAD_REQUEST)?;
    let mut rewritten = format!("{method} {path} HTTP/1.{version}\r\nHost: {authority}\r\n").into_bytes();
    for header in req.headers {
        if ["Proxy-Authorization", "Proxy-Connection", "Connection", "Host"]
            .iter()
            .any(|name| header.name.eq_ignore_ascii_case(name))
        {
            continue;
        }
        rewritten.extend_from_slice(header.name.as_bytes());
        rewritten.extend_from_slice(b": ");
        rewritten.extend_from_slice(header.value);
        rewritten.extend_from_slice(b"\r\n");
    }
    // Each subsequent Git request needs its own authenticated header rewrite.
    rewritten.extend_from_slice(b"Connection: close\r\n\r\n");
    Ok(Request {
        host,
        port: authority.port_u16().unwrap_or(80),
        http_head: Some(rewritten),
    })
}

async fn forward(client: TcpStream, upstream: &SocksProxy, auth: &str) -> io::Result<()> {
    let mut client = BufReader::new(client);
    let head = timeout(SETUP_TIMEOUT, read_head(&mut client)).await??;
    let request = match parse_request(&head, auth, client.get_ref().local_addr()?) {
        Ok(request) => request,
        Err(response) => return client.write_all(response).await,
    };
    let mut tunnel = match timeout(SETUP_TIMEOUT, upstream.connect(&request.host, request.port))
        .await
        .map_err(io::Error::from)
        .and_then(|result| result)
    {
        Ok(stream) => stream,
        Err(error) => {
            log::warn!("Git proxy upstream connection failed: {error}");
            return client.write_all(BAD_GATEWAY).await;
        }
    };
    if let Some(head) = request.http_head {
        tunnel.write_all(&head).await?;
    } else {
        client.write_all(ESTABLISHED).await?;
    }
    // Read through BufReader so bytes received with the headers are forwarded first.
    copy_bidirectional(&mut client, &mut tunnel).await?;
    Ok(())
}
