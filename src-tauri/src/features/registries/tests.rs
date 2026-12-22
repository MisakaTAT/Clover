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
