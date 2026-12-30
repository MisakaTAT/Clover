use crate::events::LogFrame;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use std::time::Duration;

use crate::features::environments::types::*;
use crate::features::environments::*;
use crate::transport::*;
use crate::{AppResult, AppState, db};
use bollard::{BollardRequest, body_full};
use http_body_util::BodyExt;
use hyper::{Method, Request};
use rustls::{RootCertStore, ServerConfig, crypto::aws_lc_rs, server::WebPkiClientVerifier};
use serde_json::json;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio_rustls::TlsAcceptor;

#[path = "transport/dashboard.rs"]
mod dashboard;
use dashboard::dashboard_response;

#[derive(Default)]
struct Mock {
    deny_info: bool,
    deny_events: bool,
    connections: AtomicUsize,
    versions: AtomicUsize,
    samples: AtomicUsize,
}

async fn serve(stream: impl AsyncRead + AsyncWrite + Unpin, mock: Arc<Mock>) {
    mock.connections.fetch_add(1, Ordering::SeqCst);
    let mut socket = BufReader::new(stream);
    loop {
        let mut line = String::new();
        if !matches!(socket.read_line(&mut line).await, Ok(n) if n>0) {
            return;
        }
        let path = line.split_whitespace().nth(1).unwrap().to_string();
        assert!(path.starts_with('/'));
        let mut length = 0;
        loop {
            line.clear();
            if socket.read_line(&mut line).await.unwrap() == 0 {
                return;
            }
            if line == "\r\n" {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length: ") {
                length = value.trim().parse().unwrap();
            }
        }
        let mut payload = vec![0; length];
        socket.read_exact(&mut payload).await.unwrap();
        let body = if path.ends_with("/version") {
            assert_eq!(path, "/version");
            mock.versions.fetch_add(1, Ordering::SeqCst);
            r#"{"ApiVersion":"1.41","Version":"mock"}"#.to_owned()
        } else if path.ends_with("/events") && !mock.deny_events {
            socket
                .write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n")
                .await
                .unwrap();
            socket.flush().await.unwrap();
            // Keep the event stream open without sending a single event.
            let _ = socket.read_u8().await;
            return;
        } else if mock.deny_info && path.ends_with("/info") || mock.deny_events && path.ends_with("/events") {
            socket
                .write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                .await
                .unwrap();
            socket.flush().await.unwrap();
            continue;
        } else if let Some(body) = dashboard_response(&path, &payload) {
            body
        } else if path.contains("/stats?") {
            assert!(path.contains("one-shot=true"));
            let n = mock.samples.fetch_add(1, Ordering::SeqCst);
            let id = if path.contains("/other/") {
                "other"
            } else {
                "1234567890abcdef"
            };
            format!(
                "{}\n",
                json!({
                    "id": id,
                    "read": format!("2026-01-01T00:00:00.{}00Z", n * 4),
                    "cpu_stats":{"cpu_usage":{"total_usage":100+n*100},"system_cpu_usage":1000+n*800,"online_cpus":4},
                    "networks":{"eth0":{"rx_bytes":100+n*40,"tx_bytes":10}}
                })
            )
        } else if path.contains("/containers/test/exec") {
            let options: serde_json::Value = serde_json::from_slice(&payload).unwrap();
            assert_eq!(options["Tty"], true);
            assert_eq!(options["Cmd"], json!(["/bin/sh"]));
            r#"{"Id":"mock-exec"}"#.into()
        } else if path.contains("/exec/mock-exec/resize") {
            String::new()
        } else if path == "/exec/mock-exec/start" {
            let options: serde_json::Value = serde_json::from_slice(&payload).unwrap();
            assert_eq!(options["Tty"], true);
            socket
                .write_all(b"HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n")
                .await
                .unwrap();
            let mut input = [0; 3];
            socket.read_exact(&mut input).await.unwrap();
            socket.write_all(&input).await.unwrap();
            socket.shutdown().await.unwrap();
            return;
        } else if path.ends_with("/containers/test/json") {
            json!({"Config":{"Tty":true}}).to_string()
        } else if path.contains("/containers/test/logs") {
            "sample log\n".to_string()
        } else if path == "/exec" {
            assert_eq!(payload, b"{}");
            socket
                .write_all(b"HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\npty")
                .await
                .unwrap();
            return;
        } else {
            assert!(path.ends_with("/_ping") || path == "/_ping?q=1", "{path}");
            "OK".into()
        };
        socket
            .write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes())
            .await
            .unwrap();
        socket.flush().await.unwrap();
    }
}

async fn check_exec(ctx: &AppState, env: &Environment) -> AppResult<()> {
    use crate::{features::terminal::types::ContainerExecTerminalParams, features::terminal::*};
    let ctx = Arc::new(ctx.clone());
    use crate::features::terminal::types::{TerminalEvent, TerminalOutput};
    use crate::runtime::TerminalMsg;
    use tauri::ipc::{Channel, InvokeResponseBody};
    let (tx, mut events) = tokio::sync::mpsc::unbounded_channel();
    let output = Channel::new(move |payload| {
        let item = match payload {
            InvokeResponseBody::Json(json) => {
                TerminalOutput::Event(serde_json::from_str::<TerminalEvent>(&json).unwrap())
            }
            InvokeResponseBody::Raw(bytes) => TerminalOutput::Data(bytes),
        };
        tx.send(item).unwrap();
        Ok(())
    });
    if !matches!(env.connection, EnvironmentConnection::Ssh { .. }) {
        assert_eq!(
            open_terminal(&ctx, env.id.clone(), 80, 24, output.clone())
                .await
                .unwrap_err()
                .code,
            "terminal.host_requires_ssh"
        );
    }
    let id = open_container_exec_terminal(
        &ctx,
        env.id.clone(),
        ContainerExecTerminalParams {
            container_id: "test".into(),
            user: None,
            shell: String::new(),
            cols: 80,
            rows: 24,
        },
        output,
    )
    .await?;
    tokio::time::timeout(Duration::from_secs(5), async {
        assert!(matches!(
            events.recv().await,
            Some(TerminalOutput::Event(TerminalEvent::Ready))
        ));
        ctx.runtime
            .dispatch_terminal(&id, TerminalMsg::Resize { cols: 120, rows: 30 })
            .await
            .unwrap();
        ctx.runtime
            .dispatch_terminal(&id, TerminalMsg::Data(vec![255, 0, 1]))
            .await
            .unwrap();
        let mut bytes = vec![];
        loop {
            match events
                .recv()
                .await
                .expect("terminal channel ended before the closed event")
            {
                TerminalOutput::Data(chunk) => bytes.extend(chunk),
                TerminalOutput::Event(TerminalEvent::Closed) => break,
                other => panic!("unexpected event {other:?}"),
            }
        }
        assert_eq!(bytes, [255, 0, 1]);
    })
    .await
    .expect("exec session did not finish");
    assert!(
        ctx.runtime
            .dispatch_terminal(&id, TerminalMsg::Data(vec![42]))
            .await
            .is_err()
    );
    Ok(())
}

fn request() -> BollardRequest {
    Request::get("http://localhost/_ping?q=1")
        .body(body_full(bytes::Bytes::new()))
        .unwrap()
}

async fn context(dir: &tempfile::TempDir) -> AppResult<AppState> {
    AppState::for_test(dir.path(), [42; 32]).await
}

async fn create(ctx: &AppState, connection: EnvironmentConnection) -> AppResult<Environment> {
    create_environment(
        ctx,
        EnvironmentInput {
            name: "test".into(),
            connection,
            group_name: None,
            tags: vec![],
        },
    )
    .await
}

#[cfg(unix)]
#[tokio::test]
async fn local_pool_dedicated_and_hijack() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("d");
    let listener = tokio::net::UnixListener::bind(&path)?;
    let mock = Arc::new(Mock {
        deny_info: true,
        ..Default::default()
    });
    let state = mock.clone();
    let task = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(serve(stream, state.clone()));
        }
    });
    let local = LocalDockerTransport::new(DockerEndpoint::Unix {
        path: path.to_str().unwrap().into(),
    })?;
    for _ in 0..6 {
        let response = local.send_pooled(request()).await.unwrap();
        assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "OK");
    }
    let pooled = mock.connections.load(Ordering::SeqCst);
    assert!((1..=3).contains(&pooled), "expected pooled reuse, got {pooled}");
    for _ in 0..2 {
        let response = local.send_dedicated(request()).await.unwrap();
        assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "OK");
    }
    assert_eq!(mock.connections.load(Ordering::SeqCst), pooled + 2);
    let mut conn = local.open_hijack_json(Method::POST, "/exec", &json!({})).await?;
    let mut buf = [0; 3];
    assert_eq!(conn.read(&mut buf).await?, 3);
    assert_eq!(&buf, b"pty");
    assert_eq!(mock.connections.load(Ordering::SeqCst), pooled + 3);
    let ctx = context(&dir).await?;
    let env = create(
        &ctx,
        EnvironmentConnection::Local {
            socket_path: Some(path.to_string_lossy().into_owned()),
        },
    )
    .await?;
    assert_eq!(test_environment_connection(&ctx, &env).await?.as_deref(), Some("mock"));
    check_exec(&ctx, &env).await?;
    let ctx = Arc::new(ctx);
    let (tx, mut data) = tokio::sync::mpsc::unbounded_channel();
    let output = tauri::ipc::Channel::new(move |payload| {
        let tauri::ipc::InvokeResponseBody::Json(json) = payload else {
            panic!("log frame must be JSON")
        };
        tx.send(serde_json::from_str::<LogFrame>(&json).unwrap()).unwrap();
        Ok(())
    });
    let query = crate::features::containers::types::ContainerLogsQuery {
        tail: 20,
        timestamps: false,
        stdout: true,
        stderr: true,
        since: None,
        until: None,
    };
    crate::features::log_stream::start_log_stream_filtered(&ctx, env.id, "test".into(), query, output).await?;
    tokio::time::timeout(Duration::from_secs(5), async {
        let Some(LogFrame::Data { chunk, .. }) = data.recv().await else {
            panic!("missing chunk")
        };
        assert_eq!(chunk, "sample log\n");
        assert!(matches!(data.recv().await, Some(LogFrame::Done)));
    })
    .await
    .unwrap();
    task.abort();
    Ok(())
}

async fn headers_only(listener: &TcpListener) -> tokio::net::TcpStream {
    let (mut socket, _) = listener.accept().await.unwrap();
    let mut reader = BufReader::new(&mut socket);
    let mut line = String::new();
    while reader.read_line(&mut line).await.unwrap() != 0 && line != "\r\n" {
        line.clear();
    }
    socket
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n")
        .await
        .unwrap();
    socket
}

#[tokio::test]
async fn stalled_pooled_bodies_close_and_release_capacity_without_interrupting_streams() -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let endpoint = format!("tcp://{}", listener.local_addr()?);
    let mut transport = TcpTlsDockerTransport::new(parse_docker_host(&endpoint)?, false, None, None, None)?;
    transport.set_body_timeout(Duration::from_millis(100));
    tokio::time::timeout(Duration::from_secs(3), async {
        let (stream, mut dedicated) = tokio::join!(transport.send_dedicated(request()), headers_only(&listener));
        let mut pending = Vec::new();
        for _ in 0..8 {
            let (response, socket) = tokio::join!(transport.send_pooled(request()), headers_only(&listener));
            pending.push((response.unwrap(), socket));
        }
        for (response, mut socket) in pending {
            assert!(response.into_body().collect().await.is_err());
            assert_eq!(socket.read(&mut [0]).await.unwrap(), 0);
        }
        dedicated.write_all(b"OK").await.unwrap();
        assert_eq!(stream.unwrap().into_body().collect().await.unwrap().to_bytes(), "OK");
        let (next, mut socket) = tokio::join!(transport.send_pooled(request()), headers_only(&listener));
        socket.write_all(b"OK").await.unwrap();
        assert_eq!(next.unwrap().into_body().collect().await.unwrap().to_bytes(), "OK");
    })
    .await
    .expect("stalled connections should release their pool permits");
    Ok(())
}

#[tokio::test]
async fn pooled_requests_hold_capacity_until_response_bodies_finish() -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let endpoint = format!("tcp://{}", listener.local_addr()?);
    let transport = TcpTlsDockerTransport::new(parse_docker_host(&endpoint)?, false, None, None, None)?;
    let mut pending = Vec::new();
    for _ in 0..8 {
        let (response, socket) = tokio::join!(transport.send_pooled(request()), headers_only(&listener));
        pending.push((response.unwrap(), socket));
    }
    let next = transport.send_pooled(request());
    tokio::pin!(next);
    tokio::select! {
        result = &mut next => panic!("unexpected response: {result:?}"),
        _ = listener.accept() => panic!("opened a ninth pooled connection"),
        _ = tokio::time::sleep(Duration::from_millis(100)) => {}
    }
    let (response, mut socket) = pending.pop().unwrap();
    socket.write_all(b"OK").await?;
    response.into_body().collect().await.unwrap();
    let task = tokio::spawn(serve(socket, Arc::new(Mock::default())));
    let response = tokio::time::timeout(Duration::from_secs(3), next)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "OK");
    task.abort();
    Ok(())
}

#[tokio::test]
async fn pooled_requests_skip_a_busy_connection_without_replaying() -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let endpoint = format!("tcp://{}", listener.local_addr()?);
    let transport = Arc::new(TcpTlsDockerTransport::new(
        parse_docker_host(&endpoint)?,
        false,
        None,
        None,
        None,
    )?);
    let first = transport.clone();
    let slow = tokio::spawn(async move { first.send_pooled(request()).await });
    let (socket, _) = listener.accept().await?;
    let state = Arc::new(Mock::default());
    let mock = state.clone();
    let task = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(serve(stream, mock.clone()));
        }
    });
    // Leave the first request waiting for headers while the rotation wraps around.
    tokio::time::timeout(Duration::from_secs(3), async {
        for _ in 0..3 {
            let response = transport.send_pooled(request()).await.unwrap();
            assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "OK");
        }
    })
    .await
    .expect("idle slots should handle all three requests");
    assert!(state.connections.load(Ordering::SeqCst) <= 2);
    assert!(!slow.is_finished());
    tokio::spawn(serve(socket, state));
    assert!(slow.await.unwrap().unwrap().status().is_success());
    task.abort();
    Ok(())
}

#[tokio::test]
async fn events_connect_only_after_successful_headers_even_when_idle() -> AppResult<()> {
    use crate::events::{DockerStreamEvent, DockerStreamFrame, EventStreamStatus};
    use crate::features::docker_events::{Consumer, release, start_event_stream};
    for deny_events in [true, false] {
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(context(&dir).await?);
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let task = tokio::spawn(async move {
            let state = Arc::new(Mock {
                deny_events,
                ..Default::default()
            });
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(serve(stream, state.clone()));
            }
        });
        let env = create(
            &ctx,
            EnvironmentConnection::TcpTls {
                endpoint: format!("tcp://{addr}"),
                tls_verify: false,
                ca_cert_pem: None,
                client_cert_pem: None,
                client_key_pem: None,
            },
        )
        .await?;
        let mut rx = ctx.events.listen::<DockerStreamEvent>();
        let sub = start_event_stream(&ctx, env.id.clone()).await?;
        let outcome = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let frame = rx.recv().await.unwrap().frame;
                if !matches!(frame, DockerStreamFrame::Status(EventStreamStatus::Connecting)) {
                    break frame;
                }
            }
        })
        .await
        .expect("missing handshake outcome");
        if deny_events {
            assert!(matches!(outcome, DockerStreamFrame::Error(_)), "{outcome:?}");
        } else {
            assert!(
                matches!(outcome, DockerStreamFrame::Status(EventStreamStatus::Connected)),
                "{outcome:?}"
            );
        }
        release(&ctx, &env.id, Consumer::Subscription(&sub.subscription_id));
        task.abort();
    }
    Ok(())
}

#[tokio::test]
async fn registry_negotiation_invalidation_and_stats() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = context(&dir).await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let mock = Arc::new(Mock::default());
    let state = mock.clone();
    let task = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(serve(stream, state.clone()));
        }
    });
    let tcp = |scheme: &str| EnvironmentConnection::TcpTls {
        endpoint: format!("{scheme}://{addr}"),
        tls_verify: false,
        ca_cert_pem: None,
        client_cert_pem: None,
        client_key_pem: None,
    };
    let env = create(&ctx, tcp("tcp")).await?;
    assert_eq!(test_environment_connection(&ctx, &env).await?.as_deref(), Some("mock"));
    let id = &env.id;
    let a = ctx.environment_context(id).await?;
    assert!(Arc::ptr_eq(&a, &ctx.environment_context(id).await?));
    assert_eq!(
        a.executor.home_dir().await.unwrap_err().code,
        "environment.host_exec_unsupported"
    );
    assert_eq!(a.docker.api_version().await?.to_string(), "1.41");
    a.docker.docker().await?;
    let inline = a.docker.container_inline_stats("1234567890ab".into()).await?;
    assert_eq!(inline.container_id, "1234567890ab");
    assert!(inline.awaiting_delta);
    assert_eq!(inline.cpu_percent, None);
    let stats = a.docker.container_stats_point("1234567890abcdef").await?;
    assert!(!stats.awaiting_delta);
    assert_eq!(stats.cpu_percent, Some(50.0));
    assert_eq!((stats.rx_per_sec, stats.tx_per_sec), (Some(100.), Some(0.)));
    // Negotiation and two reads have filled the three HTTP pool slots.
    let connections = mock.connections.load(Ordering::SeqCst);
    let cold = a.docker.container_stats_point("other").await?;
    assert_eq!(mock.connections.load(Ordering::SeqCst), connections);
    assert!(cold.awaiting_delta);
    assert_eq!((cold.cpu_percent, cold.rx_per_sec), (None, None));
    assert_eq!(mock.samples.load(Ordering::SeqCst), 3);
    assert_eq!(mock.versions.load(Ordering::SeqCst), 2);

    let edit = |connection| EnvironmentInput {
        name: "renamed".into(),
        group_name: None,
        tags: vec![],
        connection,
    };
    assert!(!update_environment(&ctx, id, edit(tcp("tcp"))).await?);
    assert!(Arc::ptr_eq(&a, &ctx.environment_context(id).await?));
    assert_eq!(ctx.runtime.connection_revision(id), 0);
    let guard = ctx.runtime.deployments.acquire(id).await;
    let rename = update_environment(&ctx, id, edit(tcp("tcp")));
    tokio::pin!(rename);
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(10), &mut rename)
            .await
            .is_err()
    );
    drop(guard);
    assert!(!rename.await?);
    let mut moved = tcp("tcp");
    if let EnvironmentConnection::TcpTls { endpoint, .. } = &mut moved {
        *endpoint = "tcp://other:2375".into();
    }
    assert!(update_environment(&ctx, id, edit(moved)).await?);
    assert_eq!(ctx.runtime.connection_revision(id), 1);
    assert!(a.docker.api_version().await.is_err());
    update_environment(
        &ctx,
        id,
        EnvironmentInput {
            name: "updated".into(),
            group_name: None,
            tags: vec![],
            connection: tcp("http"),
        },
    )
    .await?;
    assert_eq!(ctx.runtime.connection_revision(id), 2);
    let b = ctx.environment_context(id).await?;
    assert!(!Arc::ptr_eq(&a, &b));
    assert!(a.docker.api_version().await.is_err());
    assert!(a.docker.transport.send_pooled(request()).await.is_err());
    assert!(a.docker.transport.send_dedicated(request()).await.is_err());
    b.docker.docker_streaming().await?;
    assert_eq!(mock.versions.load(Ordering::SeqCst), 3);
    delete_environment(&ctx, id).await?;
    assert!(b.docker.api_version().await.is_err());
    assert!(b.docker.transport.send_dedicated(request()).await.is_err());
    assert!(ctx.environment_context(id).await.is_err());
    task.abort();
    Ok(())
}

#[tokio::test]
async fn tls_custom_ca_client_certificate_and_verification_modes() {
    let server = rcgen::generate_simple_self_signed(vec!["127.0.0.1".into()]).unwrap();
    let client = rcgen::generate_simple_self_signed(vec!["client".into()]).unwrap();
    let provider = Arc::new(aws_lc_rs::default_provider());
    let mut roots = RootCertStore::empty();
    roots.add(client.cert.der().clone()).unwrap();
    let verifier = WebPkiClientVerifier::builder_with_provider(Arc::new(roots), provider.clone())
        .build()
        .unwrap();
    let config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_client_cert_verifier(verifier)
        .with_single_cert(
            vec![server.cert.der().clone()],
            rustls::pki_types::PrivatePkcs8KeyDer::from(server.signing_key.serialize_der()).into(),
        )
        .unwrap();
    let acceptor = TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("https://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            if let Ok(tls) = acceptor.accept(stream).await {
                tokio::spawn(serve(tls, Arc::default()));
            }
        }
    });
    let ca = server.cert.pem();
    let cert = client.cert.pem();
    let key = client.signing_key.serialize_pem();
    assert!(
        TcpTlsDockerTransport::new(
            parse_docker_host(&endpoint).unwrap(),
            true,
            Some(&ca),
            Some(&cert),
            None
        )
        .is_err()
    );
    for (verify, root, with_client, success) in [
        (true, &ca, true, true),
        (true, &cert, true, false),
        (true, &ca, false, false),
        (false, &cert, true, true),
    ] {
        let tls = TcpTlsDockerTransport::new(
            parse_docker_host(&endpoint).unwrap(),
            verify,
            Some(root),
            with_client.then_some(&cert),
            with_client.then_some(&key),
        )
        .unwrap();
        let response = tokio::time::timeout(Duration::from_secs(3), tls.send_dedicated(request()))
            .await
            .unwrap();
        assert_eq!(response.is_ok(), success, "{response:?}");
        if let Ok(response) = response {
            assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "OK");
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let ctx = context(&dir).await.unwrap();
    let env = create(
        &ctx,
        EnvironmentConnection::TcpTls {
            endpoint,
            tls_verify: true,
            ca_cert_pem: Some(ca),
            client_cert_pem: Some(cert),
            client_key_pem: Some(key),
        },
    )
    .await
    .unwrap();
    check_exec(&ctx, &env).await.unwrap();
    task.abort();
}

struct TestSshFactory;

#[async_trait::async_trait]
impl SshTransportFactory for TestSshFactory {
    async fn build(&self, env: &Environment) -> AppResult<EnvironmentContext> {
        assert!(matches!(
            &env.connection,
            EnvironmentConnection::Ssh {
                auth: SshAuthMethod::Agent,
                ..
            }
        ));
        Ok(EnvironmentContext::new(
            Arc::new(LocalDockerTransport::new(DockerEndpoint::Unix {
                path: "/unused".into(),
            })?),
            Arc::new(UnsupportedHostExecutor),
        ))
    }
}

#[tokio::test]
async fn ssh_is_injected_and_never_falls_back_to_local() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let mut ctx = context(&dir).await?;
    ctx.transports = Arc::new(TransportRegistry::new(TestSshFactory));
    let env = create(
        &ctx,
        EnvironmentConnection::Ssh {
            host: "localhost".into(),
            port: 22,
            username: "alice".into(),
            auth: SshAuthMethod::Agent,
            proxy_jump: None,
            docker_host_override: None,
            elevation: Default::default(),
            proxy: Default::default(),
        },
    )
    .await?;
    let injected = ctx.environment_context(&env.id).await?;
    assert_eq!(
        injected.executor.home_dir().await.unwrap_err().code,
        "environment.host_exec_unsupported"
    );
    assert!(Arc::ptr_eq(&injected, &ctx.environment_context(&env.id).await?));
    Ok(())
}

#[path = "transport/ssh.rs"]
mod ssh;

#[path = "transport/containers.rs"]
mod containers;
