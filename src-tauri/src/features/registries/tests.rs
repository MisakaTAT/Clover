use super::*;

#[test]
fn parses_docker_references() -> AppResult<()> {
    for (raw, host, repo, tag) in [
        ("nginx:latest", reference::HUB, "library/nginx", "latest"),
        ("docker.io/nginx", reference::HUB, "library/nginx", "latest"),
        ("myuser/app:v1", reference::HUB, "myuser/app", "v1"),
        ("ghcr.io/org/app:1.2", "ghcr.io", "org/app", "1.2"),
        ("localhost:5000/foo:bar", "localhost:5000", "foo", "bar"),
        ("localhost:5000/foo", "localhost:5000", "foo", "latest"),
        ("[::1]:5000/base@sha256:abc", "[::1]:5000", "base", "sha256:abc"),
    ] {
        let r = ImageReference::parse(raw)?;
        assert_eq!((r.host.as_str(), r.repo.as_str(), r.tag.as_str()), (host, repo, tag));
    }
    for bad in ["", "../app", "ghcr.io/a/../b", "alpine:", "repo?t=x", "https://host/a"] {
        assert!(ImageReference::parse(bad).is_err(), "{bad}");
    }
    Ok(())
}

fn input(server: &str, user: &str) -> CreateRegistryInput {
    CreateRegistryInput {
        name: user.into(),
        server_address: server.into(),
        username: user.into(),
        password: format!("{user}-secret"),
        is_default: true,
    }
}

#[tokio::test]
async fn registry_crud_keeps_encrypted_password_and_one_default() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let first = create_registry(&ctx, input("https://index.docker.io/v1/", "hub")).await?;
    let stored = registries::get(&ctx.db, &first.id).await?.unwrap();
    assert_ne!(stored.password_enc, "hub-secret");
    assert_eq!(crypto::decrypt_string(&[7; 32], &stored.password_enc)?, "hub-secret");
    assert!(!serde_json::to_string(&first)?.contains("password"));
    let second = create_registry(&ctx, input("GHCR.IO", "github")).await?;
    assert!(create_registry(&ctx, input("docker.io", "duplicate")).await.is_err());
    let rows = list_registries(&ctx).await?;
    assert!(rows[0].is_default && !rows[1].is_default);
    assert_eq!(rows[0].id, second.id);
    for password in [None, Some(String::new())] {
        update_registry(
            &ctx,
            first.id.clone(),
            UpdateRegistryInput {
                name: "edited".into(),
                server_address: "docker.io".into(),
                username: "hub".into(),
                password,
                is_default: true,
            },
        )
        .await?;
        assert_eq!(
            registries::get(&ctx.db, &first.id).await?.unwrap().password_enc,
            stored.password_enc
        );
    }
    let rows = list_registries(&ctx).await?;
    assert_eq!(rows[0].name, "edited");
    assert!(rows[0].is_default && !rows[1].is_default);
    for image in [
        "nginx",
        "docker.io/nginx",
        "index.docker.io/org/app:v1",
        "registry-1.docker.io/library/nginx",
    ] {
        let c = resolve_credentials_for_image(&ctx, image).await?.unwrap();
        assert_eq!(c.password.as_deref(), Some("hub-secret"));
        assert_eq!(c.serveraddress.as_deref(), Some(reference::HUB));
    }
    let github = resolve_credentials_for_image(&ctx, "ghcr.io/org/app").await?.unwrap();
    assert_eq!(github.username.as_deref(), Some("github"));
    assert!(
        resolve_credentials_for_image(&ctx, "ghcr.io:5000/org/app")
            .await?
            .is_none()
    );
    delete_registry(&ctx, first.id).await?;
    assert!(resolve_credentials_for_image(&ctx, "nginx").await?.is_none());
    assert_eq!(list_registries(&ctx).await?.len(), 1);
    let logs = db::activity::list(&ctx.db, None, 20).await?;
    assert_eq!(logs.len(), 6);
    assert_eq!(logs.iter().filter(|a| a.status == "error").count(), 1);
    assert!(
        logs.iter()
            .all(|log| !log.detail.as_deref().unwrap_or_default().contains("secret") && log.resource_type == "registry")
    );
    Ok(())
}

#[tokio::test]
async fn only_hub_credentials_use_lowercase_docker_ids() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    create_registry(&ctx, input("https://index.docker.io/v1/", "HubUser")).await?;
    create_registry(&ctx, input("localhost:5000", "TeamUser")).await?;
    let build = build_credentials(&ctx).await?;
    assert_eq!(build.len(), 2);
    let hub = &build["https://index.docker.io/v1/"];
    assert_eq!(hub.username.as_deref(), Some("hubuser"));
    assert_eq!(hub.password.as_deref(), Some("HubUser-secret"));
    let private = &build["localhost:5000"];
    assert_eq!(private.username.as_deref(), Some("TeamUser"));
    assert_eq!(private.password.as_deref(), Some("TeamUser-secret"));
    for (image, expected) in [
        ("nginx", "hubuser"),
        ("docker.io/library/nginx", "hubuser"),
        ("localhost:5000/team/app", "TeamUser"),
    ] {
        let auth = resolve_credentials_for_image(&ctx, image).await?.unwrap();
        assert_eq!(auth.username.as_deref(), Some(expected));
    }
    Ok(())
}

#[tokio::test]
async fn registry_proxy_routes_requests_and_rejects_invalid_settings() -> AppResult<()> {
    use crate::features::network_settings::{
        self as proxy, ModuleProxyMode, ModuleProxySettings, NetworkSettings, ProxyMode,
    };
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    assert_eq!(proxy::load(&ctx).await?, NetworkSettings::default());
    let origin = TcpListener::bind("127.0.0.1:0").await?;
    let relay = TcpListener::bind("127.0.0.1:0").await?;
    let url = format!("http://{}", relay.local_addr()?);
    let image = ImageReference::parse(&format!("{}/test:latest", origin.local_addr()?))?;
    for (settings, listener) in [
        (
            NetworkSettings {
                mode: ProxyMode::Manual,
                url: url.clone(),
                no_proxy: String::new(),
                ..Default::default()
            },
            &relay,
        ),
        (
            NetworkSettings {
                mode: ProxyMode::Manual,
                url: url.clone(),
                no_proxy: "127.0.0.1".into(),
                ..Default::default()
            },
            &origin,
        ),
        (
            NetworkSettings {
                mode: ProxyMode::Manual,
                url: "http://127.0.0.1:1".into(),
                no_proxy: String::new(),
                registries: ModuleProxySettings {
                    mode: ModuleProxyMode::Direct,
                    ..Default::default()
                },
                ..Default::default()
            },
            &origin,
        ),
        (
            NetworkSettings {
                mode: ProxyMode::Direct,
                registries: ModuleProxySettings {
                    mode: ModuleProxyMode::Manual,
                    url,
                    ..Default::default()
                },
                no_proxy: String::new(),
                ..Default::default()
            },
            &relay,
        ),
        (
            NetworkSettings {
                mode: ProxyMode::Direct,
                ..Default::default()
            },
            &origin,
        ),
    ] {
        proxy::save(&ctx, settings, Default::default()).await?;
        let registry = RegistryClient::new(&ctx).await?;
        let respond = async {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 2048];
            let size = stream.read(&mut request).await.unwrap();
            assert!(request[..size].starts_with(b"HEAD "));
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nDocker-Content-Digest: sha256:test\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
        };
        let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(3), async {
            tokio::join!(registry.digest(&ctx, &image), respond)
        })
        .await
        .expect("request should reach the expected listener");
        assert_eq!(result?.as_deref(), Some("sha256:test"));
    }
    for raw in [
        "",
        "proxy:123",
        "ftp://proxy:22",
        "http://proxy:0",
        "http://user:pass@proxy:8080",
        "https://host/path",
    ] {
        let settings = NetworkSettings {
            mode: ProxyMode::Manual,
            url: raw.into(),
            no_proxy: String::new(),
            ..Default::default()
        };
        assert_eq!(
            proxy::save(&ctx, settings, Default::default()).await.unwrap_err().code,
            "network_settings.proxy_invalid"
        );
    }
    assert_eq!(
        proxy::load(&ctx).await?,
        NetworkSettings {
            mode: ProxyMode::Direct,
            ..Default::default()
        }
    );
    Ok(())
}

#[tokio::test]
async fn registry_test_passes_through_token_service_errors() -> AppResult<()> {
    use crate::features::network_settings::{self, NetworkSettings, ProxyMode};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    network_settings::save(
        &ctx,
        NetworkSettings {
            mode: ProxyMode::Direct,
            ..Default::default()
        },
        Default::default(),
    )
    .await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let origin = format!("http://{}", listener.local_addr()?);
    let row = create_registry(&ctx, input(&origin, "alice")).await?;
    let serve = async {
        for reply in [
            format!(
                "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Bearer realm=\"{origin}/auth?key=private\"\r\nConnection: close\r\n\r\n"
            ),
            "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n{\"error_description\":\"Username must be lowercase\"}"
                .to_owned(),
        ] {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = [0; 2048];
            stream.read_exact(&mut buf[..4]).await.unwrap();
            stream.write_all(reply.as_bytes()).await.unwrap();
        }
    };
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        tokio::join!(test_registry_connection(&ctx, row.id), serve)
    })
    .await
    .expect("registry test should reach the token endpoint");
    let error = result.unwrap_err();
    assert_eq!(error.code, "registry.auth_failed");
    let detail = error.detail.as_deref().unwrap();
    assert!(detail.contains("HTTP 403") && detail.contains(&origin));
    assert!(detail.contains(r#"{"error_description":"Username must be lowercase"}"#));
    let payload = serde_json::to_string(&error)?;
    assert!(!payload.contains("private") && !payload.contains("alice-secret"));
    Ok(())
}

#[tokio::test]
#[ignore = "requires Docker Hub connectivity"]
async fn system_proxy_fetches_public_manifest() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let digest = RegistryClient::new(&ctx)
        .await?
        .digest(&ctx, &ImageReference::parse("nginx:latest")?)
        .await?;
    assert!(digest.is_some_and(|value| value.starts_with("sha256:")));
    Ok(())
}
