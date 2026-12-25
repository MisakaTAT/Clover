use super::*;

#[tokio::test]
async fn credentials_are_bound_to_the_proxy_and_cleared_when_disabled() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: "http://127.0.0.1:7890".into(),
        username: Some("name@example.org".into()),
        ..Default::default()
    };
    let secret = "example@:/%21";
    let mut settings = save(&ctx, settings, Some(secret.into())).await?;
    let json = db::kv::get(&ctx.db, KEY).await?.unwrap();
    assert!(!json.to_string().contains(secret));
    assert!(serde_json::to_value(load(&ctx).await?)?.get("password_enc").is_none());
    let source = "https://example.org/store.git";
    assert!(appstore_proxy(&ctx).await?.for_source(source)?.is_none());
    settings.appstore = true;
    let mut settings = save(&ctx, settings, None).await?;
    let routes = appstore_proxy(&ctx).await?;
    assert!(
        routes
            .for_source(source)?
            .unwrap()
            .contains("name%40example.org:example%40%3A%2F%2521@")
    );
    assert!(routes.for_source("https://store.local/repo.git")?.is_none());
    settings.url = "http://127.0.0.1:7891".into();
    assert_eq!(
        save(&ctx, settings, None).await.unwrap_err().code,
        "network_settings.password_required"
    );
    let mut settings = load(&ctx).await?;
    settings.username = Some("other".into());
    assert_eq!(
        save(&ctx, settings, None).await.unwrap_err().code,
        "network_settings.password_required"
    );
    let mut settings = load(&ctx).await?;
    settings.username = None;
    save(&ctx, settings, None).await?;
    assert!(stored(&ctx).await?.password_enc.is_none());
    Ok(())
}

#[tokio::test]
async fn test_uses_unsaved_proxy_auth_without_persisting() -> AppResult<()> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [7; 32]).await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let settings = NetworkSettings {
        mode: ProxyMode::Manual,
        url: format!("http://{}", listener.local_addr()?),
        username: Some("example".into()),
        no_proxy: "*".into(),
        ..Default::default()
    };
    let password = "demo@:/%21";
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
        tokio::join!(test(&ctx, settings, Some(password.into())), relay)
    })
    .await
    .expect("proxy request");
    assert_eq!(result.unwrap_err().code, "network_settings.test_failed");
    assert!(db::kv::get(&ctx.db, KEY).await?.is_none());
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
    let error = save(&ctx, settings, Some("x".repeat(256))).await.unwrap_err();
    assert_eq!(error.code, "network_settings.password_invalid");
    Ok(())
}
