use super::*;
use crate::{
    error::{HOST_KEY_CHANGED, HOST_KEY_UNKNOWN},
    ssh::probe_host_key,
};
use russh::{
    Channel, ChannelId,
    keys::{Algorithm, HashAlg, PrivateKey},
    server::{self, Auth, Msg, Session},
};
use std::collections::HashMap;
use tokio::net::TcpStream;

#[derive(Clone)]
struct ServerState {
    port: u16,
    logins: Arc<AtomicUsize>,
    probes: Arc<AtomicUsize>,
    samples: Arc<AtomicUsize>,
    docker: Arc<Mock>,
}

struct Loopback {
    state: ServerState,
    sessions: HashMap<ChannelId, Channel<Msg>>,
}

impl server::Handler for Loopback {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        if user == "alice" && password == "test" {
            self.state.logins.fetch_add(1, Ordering::SeqCst);
            Ok(Auth::Accept)
        } else {
            Ok(Auth::reject())
        }
    }

    async fn channel_open_session(
        &mut self,
        channel: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        self.sessions.insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    async fn exec_request(&mut self, id: ChannelId, cmd: &[u8], session: &mut Session) -> Result<(), Self::Error> {
        session.channel_success(id)?;
        let channel = self.sessions.remove(&id).unwrap();
        let script = String::from_utf8_lossy(cmd);
        if script.contains("__CLOVER_STDIO_READY__") {
            assert!(!script.contains("\r\n"), "remote sudo scripts must use LF line endings");
            assert!(!script.contains("dGVzdA==") && !script.contains("only-on-stdin"));
            let askpass = script.contains(" clover askpass ");
            let docker = self.state.docker.clone();
            let script = script.into_owned();
            tokio::spawn(async move {
                let mut channel = channel;
                if askpass {
                    let mut auth = String::new();
                    BufReader::new(channel.make_reader())
                        .read_line(&mut auth)
                        .await
                        .unwrap();
                    let expected = if script.ends_with("'override'") {
                        "only-on-stdin"
                    } else {
                        "test"
                    };
                    assert!(auth.as_bytes() == crate::scripts::sudo_stdin(expected));
                }
                if script.ends_with("'/denied'") {
                    channel
                        .extended_data_bytes(1, "private diagnostic\n__ERR_")
                        .await
                        .unwrap();
                    let reason = if askpass {
                        "BAD_SUDO_PASSWORD__\n"
                    } else {
                        "SUDO_NONINTERACTIVE__\n"
                    };
                    channel.extended_data_bytes(1, reason).await.unwrap();
                    channel.exit_status(1).await.unwrap();
                    channel.close().await.unwrap();
                    return;
                }
                channel.data_bytes("__CLOVER_STDIO_").await.unwrap();
                if script.ends_with("'/prefixed'") {
                    channel
                        .data_bytes("READY__\nHTTP/1.1 101 Switching Protocols\r\n\r\npty")
                        .await
                        .unwrap();
                    let mut request = String::new();
                    BufReader::new(channel.make_reader())
                        .read_line(&mut request)
                        .await
                        .unwrap();
                    assert!(request.starts_with("POST /exec "));
                } else if script.contains(" stdio '/custom.sock'") {
                    channel.data_bytes("READY__\n").await.unwrap();
                    serve(channel.into_stream(), docker).await;
                } else {
                    let response = if script.contains("/etc/docker/daemon.json") {
                        "READY__\n{\"hosts\":[\"unix:///custom.sock\"]}"
                    } else {
                        "READY__\nelevated"
                    };
                    channel.data_bytes(response).await.unwrap();
                    channel.exit_status(0).await.unwrap();
                    channel.close().await.unwrap();
                }
            });
            return Ok(());
        }
        if cmd == b"close-without-status" {
            return session.close(id);
        }
        if cmd == b"wait-for-cancel" {
            return session.data(id, "started");
        }
        if cmd == b"test-output" {
            session.data(id, "out")?;
            session.extended_data(id, 1, "err")?;
            session.exit_status_request(id, 7)?;
        } else if String::from_utf8_lossy(cmd).contains("/proc/stat") {
            let script = String::from_utf8_lossy(cmd);
            assert!(!script.contains("sleep") && !script.contains("df "));
            assert!(script.contains("/proc/net/dev") && script.contains("/proc/net/route"));
            if self.state.samples.fetch_add(1, Ordering::SeqCst) == 0 {
                session.extended_data(id, 1, "sample failed")?;
                session.exit_status_request(id, 1)?;
            } else {
                session.data(
                    id,
                    "cpu 100 0 100 800 0 0 0 0\nMemTotal: 8000 kB\nMemAvailable: 3000 kB\nnet ens3 90 20\nroute4 ens3 00000000 0100000A 0003 0 0 10 00000000 0 0 0\n",
                )?;
                session.exit_status_request(id, 0)?;
            }
        } else if cmd == b"LC_ALL=C df -kP /" {
            session.data(id, "/dev/sda 2000 600 1400 30% /\n")?;
            session.exit_status_request(id, 0)?;
        } else {
            assert!(String::from_utf8_lossy(cmd).contains("/etc/docker/daemon.json"));
            self.state.probes.fetch_add(1, Ordering::SeqCst);
            session.data(id, r#"{"hosts":["unix:///custom.sock"]}"#)?;
            session.exit_status_request(id, 0)?;
        }
        session.eof(id)?;
        session.close(id)
    }

    async fn signal(&mut self, id: ChannelId, signal: russh::Sig, session: &mut Session) -> Result<(), Self::Error> {
        assert!(matches!(signal, russh::Sig::TERM));
        session.close(id)
    }

    async fn channel_open_direct_streamlocal(
        &mut self,
        channel: Channel<Msg>,
        path: &str,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        if path != "/custom.sock" {
            return Ok(());
        }
        tokio::spawn(serve(channel.into_stream(), self.state.docker.clone()));
        reply.accept().await;
        Ok(())
    }

    async fn channel_open_direct_tcpip(
        &mut self,
        channel: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        if !matches!(host, "127.0.0.1" | "destination") {
            return Ok(());
        }
        if port == 2375 {
            tokio::spawn(serve(channel.into_stream(), self.state.docker.clone()));
        } else if port == u32::from(self.state.port) {
            let mut stream = TcpStream::connect(("127.0.0.1", self.state.port)).await?;
            tokio::spawn(async move {
                let _ = tokio::io::copy_bidirectional(&mut stream, &mut channel.into_stream()).await;
            });
        } else {
            return Ok(());
        }
        reply.accept().await;
        Ok(())
    }
}

#[tokio::test]
async fn default_factory_verifies_each_hop_and_tunnels_docker() -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
    let mut config = server::Config::default();
    config.keys = vec![key];
    config.auth_rejection_time = Duration::ZERO;
    let config = Arc::new(config);
    let state = ServerState {
        port,
        logins: Arc::default(),
        probes: Arc::default(),
        samples: Arc::default(),
        docker: Arc::default(),
    };
    let server = state.clone();
    let task = tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let handler = Loopback {
                state: server.clone(),
                sessions: HashMap::new(),
            };
            let config = config.clone();
            tokio::spawn(async move {
                if let Ok(session) = server::run_stream(config, socket, handler).await {
                    let _ = session.await;
                }
            });
        }
    });
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [42; 32]).await?;
    let host = "127.0.0.1";
    let mut env = create(
        &ctx,
        EnvironmentConnection::Ssh {
            host: host.into(),
            port,
            username: "alice".into(),
            auth: SshAuthMethod::Password {
                password: Some("test".into()),
            },
            elevation: Default::default(),
            proxy: Default::default(),
            proxy_jump: None,
            docker_host_override: None,
        },
    )
    .await?;
    let remote = ctx.environment_context(&env.id).await?;
    let hosts = &ctx.ssh_pool.known_hosts;
    assert_eq!(probe_host_key(&ctx.ssh_pool, host, port, None).await?, fingerprint);
    assert!(hosts.pending(host, port).await.is_none());
    assert_eq!(
        test_environment_connection(&ctx, &env).await.unwrap_err().code,
        HOST_KEY_UNKNOWN
    );
    assert_eq!(hosts.pending(host, port).await.unwrap().fingerprint, fingerprint);
    hosts.trust(host, port, "different").await?;
    assert_eq!(
        test_environment_connection(&ctx, &env).await.unwrap_err().code,
        HOST_KEY_CHANGED
    );
    assert_eq!(state.logins.load(Ordering::SeqCst), 0);
    hosts.trust(host, port, &fingerprint).await?;
    let mut rejected = env.clone();
    if let EnvironmentConnection::Ssh { auth, .. } = &mut rejected.connection {
        *auth = SshAuthMethod::Password {
            password: Some("wrong".into()),
        };
    }
    let error = test_environment_connection(&ctx, &rejected).await.unwrap_err();
    assert_eq!(error.code, "ssh.auth_incomplete");
    let detail = error.detail.as_deref().unwrap_or_default();
    assert!(detail.contains("partial success: false"));
    assert!(detail.contains("remaining methods:"));
    let chunks = Arc::new(std::sync::Mutex::new(String::new()));
    let sink = chunks.clone();
    let output = remote
        .executor
        .run_command(
            "test-output",
            &[],
            Some(Box::new(move |chunk| sink.lock().unwrap().push_str(&chunk))),
            None,
        )
        .await?;
    assert_eq!(
        (output.stdout.as_str(), output.stderr.as_str(), output.exit_code),
        ("out", "err", 7)
    );
    assert_eq!(chunks.lock().unwrap().as_str(), "outerr");
    let (stop_tx, stop_rx) = tokio::sync::watch::channel(false);
    let disconnected = remote
        .executor
        .run_command("close-without-status", &[], None, Some(stop_rx.clone()))
        .await
        .unwrap_err();
    assert_eq!(disconnected.code, "ssh.disconnected");
    let on_chunk = Box::new(move |_: String| stop_tx.send(true).unwrap());
    let cancelled = remote
        .executor
        .run_command("wait-for-cancel", &[], Some(on_chunk), Some(stop_rx))
        .await
        .unwrap_err();
    assert_eq!(cancelled.code, "stack.cancel_unconfirmed");
    use crate::features::system::{get_host_disk_usage, get_host_metrics};
    let (first, second) = tokio::join!(get_host_metrics(&ctx, &env.id), get_host_metrics(&ctx, &env.id));
    for result in [first, second] {
        let error = result.unwrap_err();
        assert_eq!(error.code, "environment.command_failed");
        assert_eq!(error.detail.as_deref(), Some("sample failed"));
    }
    assert_eq!(state.samples.load(Ordering::SeqCst), 1);
    let (first, second) = tokio::join!(get_host_metrics(&ctx, &env.id), get_host_metrics(&ctx, &env.id));
    let metrics = first?.unwrap();
    assert_eq!(metrics.mem_percent, 62.5);
    assert_eq!(metrics.interfaces[0].name, "ens3");
    assert!(metrics.interfaces[0].is_default);
    assert_eq!(metrics.interfaces[0].history[0].rx_per_sec, None);
    assert_eq!(second?.unwrap().interfaces[0].history.len(), 1);
    assert_eq!(state.samples.load(Ordering::SeqCst), 2);
    let disk = get_host_disk_usage(&ctx, &env.id).await?.unwrap();
    assert_eq!(disk.percent, 30.);
    assert_eq!(state.docker.connections.load(Ordering::SeqCst), 0);
    assert_eq!(state.logins.load(Ordering::SeqCst), 1);

    let transport = &remote.docker.transport;
    for _ in 0..6 {
        transport
            .send_pooled(request())
            .await
            .unwrap()
            .into_body()
            .collect()
            .await
            .unwrap();
    }
    let pooled = state.docker.connections.load(Ordering::SeqCst);
    assert!((1..=3).contains(&pooled), "expected pooled reuse, got {pooled}");
    transport
        .send_dedicated(request())
        .await
        .unwrap()
        .into_body()
        .collect()
        .await
        .unwrap();
    let mut hijack = transport.open_hijack_json(Method::POST, "/exec", &json!({})).await?;
    let mut buf = [0; 3];
    assert_eq!(hijack.read(&mut buf).await?, 3);
    assert_eq!(&buf, b"pty");
    assert_eq!(state.docker.connections.load(Ordering::SeqCst), pooled + 2);
    assert_eq!(state.probes.load(Ordering::SeqCst), 1);
    assert_eq!(state.logins.load(Ordering::SeqCst), 1);

    check_exec(&ctx, &env).await?;
    // Exec negotiates the pooled environment once. The subsequent independent
    // connection test requests its own version.
    assert_eq!(state.docker.versions.load(Ordering::SeqCst), 1);

    // Testing the same ID and credentials must still perform a fresh handshake.
    hosts.forget(host, port).await?;
    assert_eq!(
        test_environment_connection(&ctx, &env).await.unwrap_err().code,
        HOST_KEY_UNKNOWN
    );
    hosts.trust(host, port, &fingerprint).await?;
    ctx.ssh_pool.invalidate_environment(&env.id);
    assert_eq!(remote.executor.exec("test-output").await?.exit_code, 7);
    assert_eq!(state.logins.load(Ordering::SeqCst), 2);

    let sudo_env = env.clone();
    // Two jump channels plus the destination, all looped back to this test server.
    if let EnvironmentConnection::Ssh {
        host: target,
        proxy_jump,
        docker_host_override,
        ..
    } = &mut env.connection
    {
        *target = "destination".into();
        *proxy_jump = Some(format!("alice@{host}:{port},alice@{host}:{port}"));
        *docker_host_override = Some("tcp://127.0.0.1:2375".into());
    }
    let inner = test_environment_connection(&ctx, &env).await.unwrap_err();
    assert_eq!(inner.code, HOST_KEY_UNKNOWN);
    assert_eq!(inner.params["host"], "destination");
    assert_eq!(state.logins.load(Ordering::SeqCst), 4);
    hosts.trust("destination", port, &fingerprint).await?;
    assert_eq!(test_environment_connection(&ctx, &env).await?.as_deref(), Some("mock"));
    assert_eq!(state.probes.load(Ordering::SeqCst), 1);
    assert_eq!(state.logins.load(Ordering::SeqCst), 7);
    assert_eq!(state.docker.versions.load(Ordering::SeqCst), 2);
    check_sudo_transport(&ctx, sudo_env).await?;
    check_proxied_jump(&ctx, &mut env, port, &fingerprint).await?;
    task.abort();
    Ok(())
}

async fn check_proxied_jump(ctx: &AppState, env: &mut Environment, port: u16, fingerprint: &str) -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let EnvironmentConnection::Ssh { proxy, proxy_jump, .. } = &mut env.connection else {
        unreachable!()
    };
    proxy.mode = SshProxyMode::Manual;
    proxy.url = format!("http://{}", listener.local_addr()?);
    *proxy_jump = Some("alice@ssh-gateway.invalid:2222".into());
    ctx.ssh_pool
        .known_hosts
        .trust("ssh-gateway.invalid", 2222, fingerprint)
        .await?;
    let server = tokio::spawn(async move {
        // One tunnel per operation, only to the first hop.
        for _ in 0..2 {
            let mut peer = BufReader::new(listener.accept().await.unwrap().0);
            let head = proxy_dial::read_head(&mut peer).await.unwrap();
            assert!(head.starts_with(b"CONNECT ssh-gateway.invalid:2222 HTTP/1.1\r\n"));
            let mut ssh = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            peer.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
            tokio::spawn(async move {
                let _ = tokio::io::copy_bidirectional(&mut peer, &mut ssh).await;
            });
        }
    });
    assert_eq!(
        probe_host_key(&ctx.ssh_pool, "destination", port, Some(&env.connection)).await?,
        fingerprint
    );
    assert_eq!(test_environment_connection(ctx, env).await?.as_deref(), Some("mock"));
    server.await?;
    Ok(())
}

async fn check_sudo_transport(ctx: &AppState, mut env: Environment) -> AppResult<()> {
    if let EnvironmentConnection::Ssh { elevation, .. } = &mut env.connection {
        elevation.mode = SshElevationMode::Sudo;
        elevation.reuse_ssh_password = true;
    }
    let elevated = ctx.transports.build(&env).await?;
    assert_eq!(elevated.executor.exec("test-output").await?.stdout, "out");
    let output = elevated
        .executor
        .run_docker_script("override", Some("only-on-stdin"), None, None)
        .await?;
    assert_eq!(output.checked()?, "elevated");
    let mut chunks = String::new();
    let compose = elevated
        .executor
        .exec_docker(
            "/project",
            None,
            &["docker", "compose", "up"],
            None,
            Box::new(|chunk| chunks.push_str(&chunk)),
        )
        .await?;
    assert_eq!(compose.checked()?, "elevated");
    assert_eq!(chunks, "elevated");
    assert_eq!(elevated.docker.version().await?.version.as_deref(), Some("mock"));
    let response = elevated.docker.transport.send_dedicated(request()).await?;
    assert_eq!(response.into_body().collect().await.unwrap().to_bytes(), "OK");
    for path in ["/custom.sock", "/prefixed"] {
        if let EnvironmentConnection::Ssh {
            docker_host_override, ..
        } = &mut env.connection
        {
            *docker_host_override = Some(format!("unix://{path}"));
        }
        let remote = ctx.transports.build(&env).await?;
        let mut hijack = remote
            .docker
            .transport
            .open_hijack_json(Method::POST, "/exec", &json!({}))
            .await?;
        let mut buf = [0; 3];
        assert_eq!(hijack.read(&mut buf).await?, 3);
        assert_eq!(&buf, b"pty");
    }
    for (reuse, code) in [
        (true, "system.sudo_password_invalid"),
        (false, "system.sudo_noninteractive_required"),
    ] {
        if let EnvironmentConnection::Ssh {
            elevation,
            docker_host_override,
            ..
        } = &mut env.connection
        {
            elevation.reuse_ssh_password = reuse;
            *docker_host_override = Some("unix:///denied".into());
        }
        let error = test_environment_connection(ctx, &env).await.unwrap_err();
        assert_eq!(error.code, code);
        assert!(error.detail.is_none());
    }
    if let EnvironmentConnection::Ssh {
        docker_host_override, ..
    } = &mut env.connection
    {
        *docker_host_override = Some("tcp://127.0.0.1:2375".into());
    }
    assert_eq!(test_environment_connection(ctx, &env).await?.as_deref(), Some("mock"));
    Ok(())
}
