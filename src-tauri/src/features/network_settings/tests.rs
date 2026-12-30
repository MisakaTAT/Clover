use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    time::{Duration, timeout},
};

const SOURCE: &str = "https://example.org/store.git";

#[tokio::test]
async fn proxy_changes_only_retire_inherited_ssh_transports() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    for mode in ["direct", "app_settings"] {
        let config = serde_json::json!({
            "kind": "ssh", "host": "localhost", "port": 22, "username": "user",
            "auth": {"type": "agent"}, "proxy": {"mode": mode}
        });
        sqlx::query(
            "INSERT INTO environments(id,name,kind,config_json,created_at,updated_at) VALUES (?,?,'ssh',?,'now','now')",
        )
        .bind(mode)
        .bind(mode)
        .bind(config.to_string())
        .execute(&ctx.db)
        .await?;
    }
    let inherited = ctx.environment_context("app_settings").await?;
    let direct = ctx.environment_context("direct").await?;
    let mut settings = NetworkSettings::default();
    settings.registries.mode = ModuleProxyMode::Direct;
    let mut settings = save(&ctx, settings, Default::default()).await?;
    assert!(Arc::ptr_eq(&inherited, &ctx.environment_context("app_settings").await?));
    settings.mode = ProxyMode::Direct;
    save(&ctx, settings, Default::default()).await?;
    assert!(!Arc::ptr_eq(
        &inherited,
        &ctx.environment_context("app_settings").await?
    ));
    assert!(Arc::ptr_eq(&direct, &ctx.environment_context("direct").await?));
    Ok(())
}

fn global_secret(value: String) -> ProxyPasswords {
    ProxyPasswords {
        global: Some(value),
        ..Default::default()
    }
}

async fn manual_routes(addr: &str) -> AppResult<GitProxy> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: format!("socks5://{addr}"),
        username: Some("name@example.org".into()),
        ..Default::default()
    };
    save(&ctx, settings, global_secret("example@:/%21".into())).await?;
    assert_eq!(load(&ctx).await?.url, format!("socks5://{addr}"));
    git_proxy(&ctx, ProxyScope::Appstore).await
}

fn system_routes(matcher: Matcher) -> GitProxy {
    GitProxy {
        matcher: Some(matcher),
        manual: None,
        bridges: HashMap::new(),
    }
}

fn bridge_endpoint(url: &str) -> (String, String) {
    let url = Url::parse(url).unwrap();
    assert_eq!(url.scheme(), "http");
    assert_eq!(url.username(), "clover");
    assert_eq!(url.host_str(), Some("127.0.0.1"));
    let token = url.password().unwrap();
    assert_eq!(uuid::Uuid::parse_str(token).unwrap().get_version_num(), 4);
    let auth = STANDARD.encode(format!("clover:{token}"));
    (
        format!("127.0.0.1:{}", url.port().unwrap()),
        format!("Proxy-Authorization: Basic {auth}\r\n"),
    )
}

#[tokio::test]
async fn appstore_routes_share_one_bridge_and_honor_bypass_rules() -> AppResult<()> {
    let mut routes = manual_routes("127.0.0.1:7890").await?;
    assert!(routes.for_source("https://store.local/repo.git").await?.is_none());
    assert!(routes.bridges.is_empty());
    let url = routes.for_source(SOURCE).await?.unwrap().url;
    bridge_endpoint(&url);
    assert_eq!(routes.for_source("http://other.example/git").await?.unwrap().url, url);
    assert_eq!(routes.bridges.len(), 1);
    let mut system = system_routes(
        Matcher::builder()
            .https("socks5h://127.0.0.1:1080")
            .http("socks4://127.0.0.1:1080")
            .build(),
    );
    bridge_endpoint(&system.for_source(SOURCE).await?.unwrap().url);
    assert_eq!(
        system.for_source("http://other.example/git").await.err().unwrap().code,
        "network_settings.git_proxy_unsupported"
    );
    Ok(())
}

#[tokio::test]
async fn bridge_authenticates_before_dialing_and_preserves_buffered_tunnel_data() -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let mut routes = manual_routes(&listener.local_addr()?.to_string()).await?;
    let (addr, auth) = bridge_endpoint(&routes.for_source(SOURCE).await?.unwrap().url);
    timeout(Duration::from_secs(4), async {
        for invalid in ["", "Proxy-Authorization: Basic wrong\r\n"] {
            let mut client = TcpStream::connect(&addr).await?;
            client
                .write_all(format!("CONNECT example.org:443 HTTP/1.1\r\n{invalid}\r\n").as_bytes())
                .await?;
            let mut response = String::new();
            client.read_to_string(&mut response).await?;
            assert!(response.starts_with("HTTP/1.1 407 Proxy Authentication Required\r\n"));
            assert!(response.contains("Proxy-Authenticate: Basic"));
        }
        assert!(timeout(Duration::from_millis(50), listener.accept()).await.is_err());
        let mut client = TcpStream::connect(&addr).await?;
        client
            .write_all(format!("CONNECT example.org:443 HTTP/1.1\r\n{auth}\r\nhello").as_bytes())
            .await?;
        let (mut upstream, _) = listener.accept().await?;
        let mut greeting = [0; 3];
        upstream.read_exact(&mut greeting).await?;
        assert_eq!(greeting, [5, 1, 2]);
        upstream.write_all(&[5, 2]).await?;
        assert_eq!(upstream.read_u8().await?, 1);
        for expected in ["name@example.org", "example@:/%21"] {
            let mut field = vec![0; upstream.read_u8().await? as usize];
            upstream.read_exact(&mut field).await?;
            assert_eq!(field, expected.as_bytes());
        }
        upstream.write_all(&[1, 0]).await?;
        let mut request = [0; 18];
        upstream.read_exact(&mut request).await?;
        assert_eq!(&request, b"\x05\x01\x00\x03\x0bexample.org\x01\xbb");
        upstream.write_all(b"\x05\x00\x00\x03\x03bnd\x00\x50world").await?;
        let mut message = [0; 5];
        upstream.read_exact(&mut message).await?;
        assert_eq!(&message, b"hello");
        let expected = b"HTTP/1.1 200 Connection Established\r\n\r\nworld";
        let mut reply = vec![0; expected.len()];
        client.read_exact(&mut reply).await?;
        assert_eq!(reply, expected);

        drop(routes);
        assert_eq!(client.read(&mut message).await?, 0);
        assert_eq!(upstream.read(&mut message).await?, 0);
        while TcpStream::connect(&addr).await.is_ok() {
            tokio::task::yield_now().await;
        }
        Ok::<_, std::io::Error>(())
    })
    .await
    .expect("bridge forwarding and cancellation")?;
    Ok(())
}

#[tokio::test]
async fn bridge_rewrites_http_and_handles_ip_literals_and_rejected_tunnels() -> AppResult<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let mut routes = system_routes(
        Matcher::builder()
            .all(format!("socks5h://{}", listener.local_addr()?))
            .build(),
    );
    let (addr, auth) = bridge_endpoint(&routes.for_source(SOURCE).await?.unwrap().url);
    timeout(Duration::from_secs(4), async {
        let mut client = TcpStream::connect(&addr).await?;
        let request = format!("POST http://192.0.2.1/repo?x=1 HTTP/1.1\r\n{auth}Proxy-Connection: keep-alive\r\nContent-Length: 4\r\n\r\ndata");
        client.write_all(request.as_bytes()).await?;
        let (mut proxy, _) = listener.accept().await?;
        let mut greeting = [0; 3];
        proxy.read_exact(&mut greeting).await?;
        assert_eq!(greeting, [5, 1, 0]);
        proxy.write_all(&[5, 0]).await?;
        let mut command = [0; 10];
        proxy.read_exact(&mut command).await?;
        assert_eq!(command, [5, 1, 0, 1, 192, 0, 2, 1, 0, 80]);
        proxy.write_all(&[5, 0, 0, 4]).await?;
        proxy.write_all(&[0; 18]).await?;
        let expected = b"POST /repo?x=1 HTTP/1.1\r\nHost: 192.0.2.1\r\nContent-Length: 4\r\nConnection: close\r\n\r\ndata";
        let mut rewritten = vec![0; expected.len()];
        proxy.read_exact(&mut rewritten).await?;
        assert_eq!(rewritten, expected);
        let mut client = TcpStream::connect(&addr).await?;
        client.write_all(format!("CONNECT [::1]:443 HTTP/1.1\r\n{auth}\r\n").as_bytes()).await?;
        let (mut proxy, _) = listener.accept().await?;
        proxy.read_exact(&mut greeting).await?;
        proxy.write_all(&[5, 0]).await?;
        let mut command = [0; 22];
        proxy.read_exact(&mut command).await?;
        assert_eq!(&command[..4], &[5, 1, 0, 4]);
        assert_eq!(&command[4..20], &std::net::Ipv6Addr::LOCALHOST.octets());
        assert_eq!(&command[20..], &443u16.to_be_bytes());
        proxy.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
        let mut response = String::new();
        client.read_to_string(&mut response).await?;
        assert!(response.starts_with("HTTP/1.1 502 Bad Gateway\r\n"));
        Ok::<_, std::io::Error>(())
    }).await.expect("HTTP and IPv6 requests")?;
    Ok(())
}

#[tokio::test]
async fn credentials_are_bound_to_the_proxy_and_cleared_when_disabled() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: "http://127.0.0.1:7890".into(),
        appstore: ModuleProxySettings {
            mode: ModuleProxyMode::Direct,
            ..Default::default()
        },
        username: Some("name@example.org".into()),
        ..Default::default()
    };
    let secret = "example@:/%21";
    let mut settings = save(&ctx, settings, global_secret(secret.into())).await?;
    let json = db::kv::get(&ctx.db, KEY).await?.unwrap();
    assert!(!json.to_string().contains(secret));
    assert!(serde_json::to_value(load(&ctx).await?)?.get("password_enc").is_none());
    let source = "https://example.org/store.git";
    assert!(
        git_proxy(&ctx, ProxyScope::Appstore)
            .await?
            .for_source(source)
            .await?
            .is_none()
    );
    settings.appstore.mode = ModuleProxyMode::Inherit;
    let mut settings = save(&ctx, settings, ProxyPasswords::default()).await?;
    let mut routes = git_proxy(&ctx, ProxyScope::Appstore).await?;
    assert!(
        routes
            .for_source(source)
            .await?
            .unwrap()
            .url
            .contains("name%40example.org:example%40%3A%2F%2521@")
    );
    assert!(routes.for_source("https://store.local/repo.git").await?.is_none());
    settings.url = "http://127.0.0.1:7891".into();
    assert_eq!(
        save(&ctx, settings, ProxyPasswords::default()).await.unwrap_err().code,
        "network_settings.password_required"
    );
    let mut settings = load(&ctx).await?;
    settings.username = Some("other".into());
    assert_eq!(
        save(&ctx, settings, ProxyPasswords::default()).await.unwrap_err().code,
        "network_settings.password_required"
    );
    let mut settings = load(&ctx).await?;
    settings.username = None;
    save(&ctx, settings, ProxyPasswords::default()).await?;
    assert!(stored(&ctx.db).await?.global.password_enc.is_none());
    Ok(())
}

#[tokio::test]
async fn test_uses_unsaved_proxy_auth_without_persisting() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let password = "demo@:/%21";
    let input = TestProxyInput {
        scope: ProxyScope::Notifications,
        mode: ProxyMode::Manual,
        url: format!("http://{}", listener.local_addr()?),
        username: Some("example".into()),
        password: Some(password.into()),
    };
    let relay = async {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert_ne!(reader.read_line(&mut headers).await.unwrap(), 0);
        }
        assert!(headers.starts_with("CONNECT registry-1.docker.io:443 "));
        let expected = format!("Basic {}", STANDARD.encode(format!("example:{password}")));
        assert!(
            headers
                .lines()
                .filter_map(|line| line.split_once(':'))
                .any(|(k, v)| k.eq_ignore_ascii_case("proxy-authorization") && v.trim() == expected)
        );
        stream
            .write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
    };
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(4), async {
        tokio::join!(test(&ctx, input), relay)
    })
    .await
    .expect("proxy request");
    let error = result.unwrap_err();
    assert_eq!(error.code, "network_settings.test_failed");
    let detail = error.detail.expect("proxy authentication error");
    assert!(detail.contains("proxy authorization required"));
    assert!(!detail.contains("example"));
    assert!(!detail.contains("demo"));
    assert!(db::kv::get(&ctx.db, KEY).await?.is_none());
    Ok(())
}

#[tokio::test]
async fn socks5_resolves_docker_hub_at_the_proxy() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let url = format!("socks5://{}", listener.local_addr()?);
    let user = "proxy-user";
    let secret = "proxy-secret";
    for authenticated in [false, true] {
        let settings = NetworkSettings {
            mode: ProxyMode::Manual,
            url: url.clone(),
            username: authenticated.then(|| user.into()),
            ..Default::default()
        };
        save(
            &ctx,
            settings,
            ProxyPasswords {
                global: authenticated.then(|| secret.into()),
                ..Default::default()
            },
        )
        .await?;
        let settings = load(&ctx).await?;
        assert_eq!(settings.url, url);
        let relay = async {
            let (mut stream, _) = listener.accept().await?;
            let mut greeting = [0; 3];
            stream.read_exact(&mut greeting).await?;
            let method = if authenticated { 0x02 } else { 0x00 };
            assert_eq!(greeting, [0x05, 0x01, method]);
            stream.write_all(&[0x05, method]).await?;
            if authenticated {
                assert_eq!(stream.read_u8().await?, 0x01);
                for expected in [user, secret] {
                    let mut field = vec![0; stream.read_u8().await? as usize];
                    stream.read_exact(&mut field).await?;
                    assert_eq!(field, expected.as_bytes());
                }
                stream.write_all(&[0x01, 0x00]).await?;
            }

            let mut connect = [0; 4];
            stream.read_exact(&mut connect).await?;
            assert_eq!(connect, [0x05, 0x01, 0x00, 0x03], "CONNECT must use a domain name");
            let mut host = vec![0; stream.read_u8().await? as usize];
            stream.read_exact(&mut host).await?;
            assert_eq!(host, b"registry-1.docker.io");
            assert_eq!(stream.read_u16().await?, 443);
            // Reply with host unreachable, so the test never needs Internet access or TLS.
            stream.write_all(&[0x05, 0x04, 0, 1, 0, 0, 0, 0, 0, 0]).await
        };
        let (result, response) = tokio::time::timeout(std::time::Duration::from_secs(4), async {
            tokio::join!(
                test(
                    &ctx,
                    TestProxyInput {
                        scope: ProxyScope::Global,
                        mode: settings.mode,
                        url: settings.url,
                        username: settings.username,
                        password: None
                    }
                ),
                relay
            )
        })
        .await
        .expect("SOCKS5 CONNECT request");
        response?;
        let error = result.unwrap_err();
        assert_eq!(error.code, "network_settings.test_failed");
        let detail = error.detail.expect("SOCKS5 failure reason");
        assert!(detail.contains("host unreachable"), "{detail}");
        assert!(!detail.contains(user));
        assert!(!detail.contains(secret));
    }
    Ok(())
}

#[tokio::test]
async fn socks_password_limit_uses_the_parsed_scheme() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: "SOCKS5://localhost:1080".into(),
        username: Some("user".into()),
        ..Default::default()
    };
    let error = save(&ctx, settings, global_secret("x".repeat(256))).await.unwrap_err();
    assert_eq!(error.code, "network_settings.password_invalid");
    Ok(())
}

#[test]
fn only_notifications_default_to_direct() {
    let settings = NetworkSettings::default();
    assert_eq!(settings.mode, ProxyMode::System);
    assert_eq!(settings.notifications.mode, ModuleProxyMode::Direct);
    for module in [
        settings.registries,
        settings.appstore,
        settings.app_update,
        settings.gitops,
    ] {
        assert_eq!(module.mode, ModuleProxyMode::Inherit);
    }
}

#[tokio::test]
async fn migration_keeps_global_credentials_and_converts_only_legacy_flags() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let sql = include_str!("../../../migrations/0002_network_settings_v2.sql");
    for enabled in [true, false] {
        let old = serde_json::json!({
            "mode":"manual", "url":"socks5://localhost:1080", "no_proxy":".local",
            "username":"user", "password_enc":"opaque ciphertext", "registries":enabled, "appstore":!enabled
        });
        db::kv::set(&ctx.db, KEY, &old).await?;
        sqlx::query(sql).execute(&ctx.db).await?;
        let migrated = db::kv::get(&ctx.db, KEY).await?.unwrap();
        for key in ["mode", "url", "username", "no_proxy", "password_enc"] {
            assert_eq!(migrated[key], old[key]);
        }
        for key in ["registries", "appstore", "app_update", "gitops", "notifications"] {
            let mode = match key {
                "registries" if !enabled => "direct",
                "appstore" if enabled => "direct",
                "notifications" => "direct",
                _ => "inherit",
            };
            assert_eq!(
                migrated[key],
                serde_json::json!({"mode":mode,"url":"","username":null,"password_enc":null})
            );
        }
        assert!(load(&ctx).await?.has_password);
        assert_eq!(sqlx::query(sql).execute(&ctx.db).await?.rows_affected(), 0);
    }
    Ok(())
}

#[tokio::test]
async fn every_module_resolves_its_own_mode_and_secrets() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let mut settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: "http://localhost:1234".into(),
        username: Some("user".into()),
        no_proxy: ".local".into(),
        ..Default::default()
    };
    let scopes = [
        ProxyScope::Registries,
        ProxyScope::Appstore,
        ProxyScope::AppUpdate,
        ProxyScope::Gitops,
        ProxyScope::Notifications,
    ];
    let secrets = ProxyPasswords {
        global: Some("master".into()),
        registries: Some("one".into()),
        appstore: Some("two".into()),
        app_update: Some("three".into()),
        gitops: Some("four".into()),
        notifications: Some("five".into()),
    };
    let set_mode = |settings: &mut NetworkSettings, mode| {
        for module in [
            &mut settings.registries,
            &mut settings.appstore,
            &mut settings.app_update,
            &mut settings.gitops,
            &mut settings.notifications,
        ] {
            module.mode = mode;
            module.url.clone_from(&settings.url);
            module.username.clone_from(&settings.username);
        }
    };
    set_mode(&mut settings, ModuleProxyMode::Manual);
    settings = save(&ctx, settings, secrets).await?;
    let json = db::kv::get(&ctx.db, KEY).await?;
    let public = serde_json::to_string(&settings)?;
    assert!(!public.contains("password_enc"));
    assert_eq!(public.matches("\"has_password\":true").count(), 6);
    settings = save(&ctx, settings, ProxyPasswords::default()).await?;
    assert_eq!(db::kv::get(&ctx.db, KEY).await?, json);
    for mode in [
        ModuleProxyMode::Inherit,
        ModuleProxyMode::Direct,
        ModuleProxyMode::Manual,
    ] {
        set_mode(&mut settings, mode);
        settings = save(&ctx, settings, ProxyPasswords::default()).await?;
        let record = stored(&ctx.db).await?;
        for (scope, secret) in scopes.into_iter().zip(["one", "two", "three", "four", "five"]) {
            let resolved = resolve_scope(&record, &ctx, scope)?;
            if mode == ModuleProxyMode::Direct {
                assert!(matches!(resolved, ResolvedProxy::Direct));
            } else {
                let ResolvedProxy::Manual { url, no_proxy } = resolved else {
                    panic!("missing proxy")
                };
                let expected = if mode == ModuleProxyMode::Inherit {
                    "master"
                } else {
                    secret
                };
                assert_eq!(url.password(), Some(expected));
                assert_eq!(no_proxy, ".local");
            }
        }
    }
    settings.gitops.username = None;
    let saved = save(&ctx, settings, ProxyPasswords::default()).await?;
    assert!(!saved.gitops.has_password && saved.appstore.has_password && saved.has_password);
    let input = TestProxyInput {
        scope: ProxyScope::Gitops,
        mode: ProxyMode::Manual,
        url: saved.url,
        username: saved.username,
        password: None,
    };
    assert_eq!(
        test(&ctx, input).await.unwrap_err().code,
        "network_settings.password_required"
    );
    save(&ctx, NetworkSettings::default(), ProxyPasswords::default()).await?;
    assert_eq!(load(&ctx).await?, NetworkSettings::default());
    assert_eq!(
        db::kv::get(&ctx.db, KEY).await?,
        Some(serde_json::to_value(StoredSettings::default())?)
    );
    Ok(())
}

#[tokio::test]
async fn gitops_bridges_only_http_sources_and_respects_global_bypass() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Direct,
        gitops: ModuleProxySettings {
            mode: ModuleProxyMode::Manual,
            url: "socks5h://127.0.0.1:1080".into(),
            ..Default::default()
        },
        ..Default::default()
    };
    save(&ctx, settings, ProxyPasswords::default()).await?;
    let mut routes = git_proxy(&ctx, ProxyScope::Gitops).await?;
    for url in [
        "ssh://git@example.org/store.git",
        "git@example.org:store.git",
        "file:///local",
        "https://store.local/repo",
    ] {
        assert!(routes.for_source(url).await?.is_none());
    }
    assert!(routes.bridges.is_empty());
    let route = routes.for_source(SOURCE).await?.unwrap();
    bridge_endpoint(&route.url);
    assert!(route.http_remote.is_none());
    let http = routes.for_source("http://example.org/store.git").await?.unwrap();
    assert!(http.http_remote.unwrap().starts_with("http://127.0.0.1:"));
    assert_eq!(route.url, http.url);
    assert!(
        git_proxy(&ctx, ProxyScope::Appstore)
            .await?
            .for_source(SOURCE)
            .await?
            .is_none()
    );
    Ok(())
}

#[tokio::test]
async fn system_preserves_the_client_proxy_and_direct_clears_it() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let origin = TcpListener::bind("127.0.0.1:0").await?;
    let relay = TcpListener::bind("127.0.0.1:0").await?;
    let target = format!("http://{}/v2/", origin.local_addr()?);
    for (mode, listener) in [(ProxyMode::System, &relay), (ProxyMode::Direct, &origin)] {
        let input = TestProxyInput {
            scope: ProxyScope::Global,
            mode,
            url: String::new(),
            username: None,
            password: None,
        };
        let builder = reqwest::Client::builder().proxy(Proxy::all(format!("http://{}", relay.local_addr()?)).unwrap());
        let respond = async {
            let (mut stream, _) = listener.accept().await?;
            let mut request = [0; 1024];
            assert!(stream.read(&mut request).await? > 0);
            stream
                .write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n")
                .await
        };
        let (probe, response) = timeout(Duration::from_secs(4), async {
            tokio::join!(test_endpoint(&ctx, input, builder, &target), respond)
        })
        .await
        .expect("local probe");
        probe?;
        response?;
    }
    Ok(())
}

#[tokio::test]
async fn ssh_follows_global_credentials_and_bypass_rules_on_each_dial() -> AppResult<()> {
    use crate::ssh::pool::ProxyDialer;
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: format!("http://{}", listener.local_addr()?),
        username: Some("a@b".into()),
        ..Default::default()
    };
    let mut settings = save(&ctx, settings, global_secret("p%21@:".into())).await?;
    let dialer = SshProxyDialer {
        db: ctx.db.clone(),
        secrets: ctx.secrets.clone(),
    };
    let proxy = SshProxy {
        mode: SshProxyMode::AppSettings,
        ..Default::default()
    };
    assert!(
        dialer
            .dial(&SshProxy::default(), "ssh-box.invalid", 22)
            .await?
            .is_none()
    );
    assert!(dialer.dial(&proxy, "ssh-box.local", 22).await?.is_none());
    let server = tokio::spawn(async move {
        let mut socket = BufReader::new(listener.accept().await.unwrap().0);
        let request = crate::transport::proxy_dial::read_head(&mut socket).await.unwrap();
        let auth = STANDARD.encode(["a@b", "p%21@:"].join(":"));
        let request = String::from_utf8(request).unwrap();
        assert!(request.starts_with("CONNECT ssh-box.invalid:22 HTTP/1.1\r\n"));
        assert!(request.contains(&format!("Proxy-Authorization: Basic {auth}\r\n")));
        socket.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
    });
    assert!(dialer.dial(&proxy, "ssh-box.invalid", 22).await?.is_some());
    server.await?;
    settings.mode = ProxyMode::Direct;
    save(&ctx, settings, Default::default()).await?;
    assert!(dialer.dial(&proxy, "ssh-box.invalid", 22).await?.is_none());
    Ok(())
}
