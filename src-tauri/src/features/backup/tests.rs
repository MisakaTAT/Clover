use super::*;
use serde_json::json;

const PASSPHRASE: &str = "backup passphrase";
const SSH_SECRET: &str = r#"{"v":1,"secret":"git-key","passphrase":"key-pass"}"#;

fn export_input(path: &str) -> ExportBackupInput {
    ExportBackupInput {
        file_path: path.into(),
        passphrase: PASSPHRASE.into(),
        categories: Category::all(),
        frontend_preferences: [("clover-theme".into(), "dark".into())].into(),
    }
}

#[tokio::test]
async fn accepts_large_valid_backups_and_rejects_non_regular_files() -> AppResult<()> {
    let temp = NamedTempFile::new_in(".")?.into_temp_path();
    let filename = temp.file_name().unwrap().to_str().unwrap();
    write_backup(
        export_input(filename),
        Payload {
            known_hosts: Some(Vec::new()),
            ..Default::default()
        },
    )?;
    read_backup(filename.into(), PASSPHRASE.into()).await?;
    // JSON whitespace keeps the envelope valid beyond the former 32 MiB cutoff.
    use std::io::Read;
    let mut file = File::options().append(true).open(&temp)?;
    std::io::copy(&mut std::io::repeat(b' ').take(32 << 20), &mut file)?;
    drop(file);
    read_backup(filename.into(), PASSPHRASE.into()).await?;
    let error = read_backup(".".into(), PASSPHRASE.into()).await.err().unwrap();
    assert_eq!(error.code, "backup.invalid_file");
    Ok(())
}

#[tokio::test]
async fn rejects_invalid_records_before_import_or_preview() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    let job = |name: &str, kind: &str, interval: u32, config: &str| {
        json!({
            "scheduled_jobs": [{"name":name,"job_type":kind,"interval_secs":interval,"config_json":config,"enabled":true}]
        })
    };
    let channel = |url: &str, event: &str| {
        json!({
            "notification_channels": [{"name":"hook","provider":"webhook","endpoint":url,"events":[event],"enabled":true}]
        })
    };
    let environment = |name: &str, connection| {
        json!({
            "environments": [{"id":"id","name":name,"connection":connection,"tags":[],"created_at":"","updated_at":"","sort_order":0}]
        })
    };
    let git_repository = |name: &str, url: &str, branch: &str, auth_type: &str, secret: Option<&str>| {
        json!({
            "git_repositories": [{
                "name": name,
                "url": url,
                "default_branch": branch,
                "auth_type": auth_type,
                "username": "git-user",
                "secret": secret
            }]
        })
    };
    let mut invalid_global_proxy = serde_json::to_value(crate::features::network_settings::NetworkSettings::default())?;
    invalid_global_proxy["mode"] = json!("manual");
    invalid_global_proxy["url"] = json!("ftp://proxy.example:7890");
    let mut invalid_module_proxy = serde_json::to_value(crate::features::network_settings::NetworkSettings::default())?;
    invalid_module_proxy["registries"]["mode"] = json!("manual");
    invalid_module_proxy["registries"]["url"] = json!("socks5://127.0.0.1:7890");
    invalid_module_proxy["registries"]["username"] = json!("proxy-user");
    for invalid_row in [
        job(" ", "activity_cleanup", 60, "{}"),
        job("test", "activity_cleanup", 0, "{}"),
        job("test", "unknown", 60, "{}"),
        job("test", "activity_cleanup", 60, r#"{"retention_days":0}"#),
        job("test", "activity_cleanup", 60, "broken"),
        job("test", "docker_prune", 60, "{}"),
        channel("file:///tmp/test", "image_update"),
        channel("https://example.test", "unknown"),
        environment(" ", json!({"kind":"local"})),
        environment(
            "ssh",
            json!({"kind":"ssh","host":"host","port":0,"username":"user","auth":{"type":"agent"}}),
        ),
        environment(
            "tls",
            json!({"kind":"tcp_tls","endpoint":"tcp://host:2376","tls_verify":true,"client_cert_pem":"cert"}),
        ),
        json!({"registries":[{"name":"invalid","server_address":"ftp://example.test","username":"user","password":"pass","is_default":false}]}),
        git_repository(" ", "https://example.org/repo.git", "main", "none", None),
        git_repository("repo", "ftp://example.org/repo.git", "main", "none", None),
        git_repository("repo", "https://example.org/repo.git", "bad branch", "none", None),
        git_repository("repo", "https://example.org/repo.git", "main", "https_token", None),
        git_repository(
            "repo",
            "https://example.org/repo.git",
            "main",
            "https_token",
            Some("token\u{0}"),
        ),
        json!({"network_settings": invalid_global_proxy}),
        json!({"network_settings": invalid_module_proxy}),
    ] {
        for strategy in [None, Some(BackupConflictStrategy::Overwrite)] {
            let payload = serde_json::from_value(invalid_row.clone())?;
            let error = Restore::apply(&ctx, payload, &Category::all(), strategy)
                .await
                .err()
                .unwrap();
            assert_eq!(error.code, "backup.invalid_file", "{invalid_row}");
        }
    }
    Ok(())
}

#[tokio::test]
async fn registry_conflicts_use_the_normalized_host() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    let payload = |address: &str| Payload {
        registries: Some(vec![SavedRegistry {
            name: "Hub".into(),
            server_address: address.into(),
            username: "user".into(),
            password: "pass".into(),
            is_default: true,
        }]),
        ..Default::default()
    };
    let selected = &[Category::Registries];
    let overwrite = Some(BackupConflictStrategy::Overwrite);
    Restore::apply(&ctx, payload("docker.io"), selected, overwrite).await?;
    let alias = "https://INDEX.DOCKER.IO/v1/";
    let preview = Restore::apply(&ctx, payload(alias), selected, None).await?;
    assert_eq!(preview.preview.categories[0].conflicts, 1);
    let skipped = Restore::apply(&ctx, payload(alias), selected, Some(BackupConflictStrategy::Skip)).await?;
    assert_eq!(skipped.result.skipped, 1);
    Restore::apply(&ctx, payload(alias), selected, overwrite).await?;
    let rows = db::registries::list(&ctx.db).await?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].server_address, "https://index.docker.io");
    Ok(())
}

#[tokio::test]
async fn overwriting_by_name_locks_kind_and_invalidates_the_original_connection() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    let target = environments::create_environment(
        &ctx,
        serde_json::from_value(json!({
            "name":"dev", "connection":{"kind":"ssh","host":"old","port":22,"username":"user","auth":{"type":"agent"}}
        }))?,
    )
    .await?;
    let payload = |connection| {
        let mut environment = target.clone();
        environment.id = "source".into();
        environment.connection = connection;
        Payload {
            environments: Some(vec![SavedEnvironment {
                environment,
                sort_order: 0,
                host_os: None,
            }]),
            ..Default::default()
        }
    };
    let selected = &[Category::Environments];
    let overwrite = Some(BackupConflictStrategy::Overwrite);
    let cache = ctx.runtime.host_os_cache(&target.id);
    let revision = ctx.runtime.connection_revision(&target.id);
    let local = environments::types::EnvironmentConnection::Local { socket_path: None };
    let error = Restore::apply(&ctx, payload(local), selected, overwrite)
        .await
        .err()
        .unwrap();
    assert_eq!(error.code, "environment.kind_locked");
    assert_eq!(ctx.runtime.connection_revision(&target.id), revision);
    assert_eq!(
        environments::get_environment(&ctx, &target.id).await?.connection,
        target.connection
    );
    let ssh =
        serde_json::from_value(json!({"kind":"ssh","host":"new","port":22,"username":"user","auth":{"type":"agent"}}))?;
    for locks in [&ctx.runtime.deployments, &ctx.runtime.sessions] {
        let _guard = locks.acquire(&target.id).await;
        let error = Restore::apply(&ctx, payload(target.connection.clone()), selected, overwrite)
            .await
            .err()
            .unwrap();
        assert_eq!(error.code, "backup.environment_busy");
        assert_eq!(ctx.runtime.connection_revision(&target.id), revision);
    }
    let restored = Restore::apply(&ctx, payload(ssh), selected, overwrite).await?;
    assert!(restored.result.imported_categories == [Category::Environments]);
    assert_eq!(restored.result.overwritten_env_ids, std::slice::from_ref(&target.id));
    assert_eq!(ctx.runtime.connection_revision(&target.id), revision + 1);
    assert!(!ctx.runtime.owns_host_os_cache(&target.id, &cache));
    Ok(())
}

#[tokio::test]
async fn failed_commit_removes_new_desktop_settings() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    let path = ctx.data_dir.join("app-settings.json");
    assert!(!path.exists());
    // Defer the constraint until COMMIT, after the settings file is written.
    sqlx::query("CREATE TABLE deferred_failure (ref TEXT REFERENCES environments(id) DEFERRABLE INITIALLY DEFERRED)")
        .execute(&ctx.db)
        .await?;
    sqlx::query("CREATE TRIGGER fail_commit AFTER INSERT ON ssh_known_hosts BEGIN INSERT INTO deferred_failure VALUES ('missing'); END")
        .execute(&ctx.db).await?;
    let data = Payload {
        known_hosts: Some(vec![KnownHost {
            host: "localhost".into(),
            port: 22,
            fingerprint: "fp".into(),
        }]),
        preferences: Some(Preferences {
            desktop_settings: json!({"close_to_tray":false}),
            frontend_preferences: Default::default(),
        }),
        ..Default::default()
    };
    let result = Restore::apply(&ctx, data, &Category::all(), Some(BackupConflictStrategy::Overwrite)).await;
    assert_eq!(result.err().unwrap().code, "db.constraint");
    assert!(!path.exists());
    assert!(db::known_hosts::get(&ctx.db, "localhost", 22).await?.is_none());
    Ok(())
}

#[tokio::test]
async fn migrates_all_credentials_and_job_links_between_machines() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let source = AppState::for_test(&dir.path().join("source"), [1; 32]).await?;
    let target = AppState::for_test(&dir.path().join("target"), [9; 32]).await?;
    let file = dir.path().join("test.clover-backup");
    let path = file.to_str().unwrap();
    let encrypted = |s| encrypt_string(&[1; 32], s);
    let env = crate::features::environments::create_environment(&source, serde_json::from_value(json!({
        "name":"dev","group_name":"office","tags":["dev"],"connection":{
            "kind":"ssh","host":"example.org","port":22,"username":"user","auth":{"type":"password","password":"env-pass"}
        }
    }))?).await?;
    sqlx::query("INSERT INTO registries VALUES('r','R','reg.test','alice',?,1,'','')")
        .bind(encrypted("registry-pass")?)
        .execute(&source.db)
        .await?;
    sqlx::query("INSERT INTO git_repositories VALUES('g','G','git@repo.test:org/name','main','ssh_key','git',?,'','')")
        .bind(encrypted(SSH_SECRET)?)
        .execute(&source.db)
        .await?;
    sqlx::query("INSERT INTO notification_channels VALUES('n','N','webhook',?,'[]',1,'','')")
        .bind(encrypted("https://example.test/webhook")?)
        .execute(&source.db)
        .await?;
    sqlx::query(
        "INSERT INTO scheduled_jobs(id,name,environment_id,job_type,interval_secs,created_at,updated_at)
         VALUES('j','job',?,'docker_prune',3600,'','')",
    )
    .bind(&env.id)
    .execute(&source.db)
    .await?;
    let mut network = serde_json::to_value(crate::features::network_settings::NetworkSettings::default())?;
    network["password_enc"] = json!(encrypted("global-pass")?);
    network["gitops"]["password_enc"] = json!(encrypted("module-pass")?);
    db::kv::set(&source.db, NETWORK, &network).await?;
    db::known_hosts::trust(&source.db, "example.org", 22, "fp").await?;
    export_config_backup(&source, export_input(path)).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(file.metadata()?.permissions().mode() & 0o777, 0o600);
    }
    let raw = std::fs::read_to_string(&file)?;
    assert!(!raw.contains("env-pass") && !raw.contains(PASSPHRASE));
    let preview = preview_config_backup(&target, path.into(), PASSPHRASE.into()).await?;
    assert_eq!(preview.categories.len(), 9);
    assert!(preview.categories.iter().all(|row| row.unavailable == 0));
    assert!(!db::environments::any(&target.db).await?);
    let result = import_config_backup(
        &target,
        ImportBackupInput {
            file_path: path.into(),
            passphrase: PASSPHRASE.into(),
            categories: Category::all(),
            strategy: BackupConflictStrategy::Overwrite,
        },
    )
    .await?;
    assert_eq!(result.frontend_preferences.unwrap()["clover-theme"], "dark");
    let rows = db::environments::list(&target.db).await?;
    let restored = rows[0].clone().decode(Some(target.secrets.as_ref()))?;
    assert_eq!(
        serde_json::to_value(restored.connection)?["auth"]["password"],
        "env-pass"
    );
    let job_id: String = sqlx::query_scalar("SELECT environment_id FROM scheduled_jobs")
        .fetch_one(&target.db)
        .await?;
    assert_eq!(job_id, restored.id);
    for (sql, expected) in [
        (
            "SELECT password_enc FROM registries WHERE is_default=1",
            "registry-pass",
        ),
        ("SELECT secret_enc FROM git_repositories", SSH_SECRET),
        (
            "SELECT endpoint_enc FROM notification_channels",
            "https://example.test/webhook",
        ),
    ] {
        let value: String = sqlx::query_scalar(sql).fetch_one(&target.db).await?;
        assert_eq!(decrypt_string(&[9; 32], &value)?, expected);
        assert!(decrypt_string(&[1; 32], &value).is_err());
    }
    let stored = db::kv::get(&target.db, NETWORK).await?.unwrap();
    assert!(!stored.to_string().contains("-pass"));
    assert_eq!(
        decrypt_string(&[9; 32], stored["password_enc"].as_str().unwrap())?,
        "global-pass"
    );
    assert_eq!(
        decrypt_string(&[9; 32], stored["gitops"]["password_enc"].as_str().unwrap())?,
        "module-pass"
    );
    assert_eq!(
        db::known_hosts::get(&target.db, "example.org", 22)
            .await?
            .unwrap()
            .fingerprint,
        "fp"
    );
    let logs = db::activity::list(&target.db, None, 10).await?;
    assert_eq!(logs[0].action, "import");
    assert!(logs[0].detail.is_none());
    Ok(())
}

#[tokio::test]
async fn jobs_only_resolve_by_name_or_skip_missing_environment() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    let payload = || Payload {
        scheduled_jobs: Some(vec![SavedJob {
            name: "scheduled prune".into(),
            environment_id: Some("original".into()),
            environment_name: Some("target".into()),
            job_type: "docker_prune".into(),
            interval_secs: 3600,
            config_json: "{}".into(),
            enabled: true,
        }]),
        ..Default::default()
    };
    let selected = &[Category::ScheduledJobs];
    let preview = Restore::apply(&ctx, payload(), selected, None).await?.preview;
    assert_eq!(preview.categories[0].unavailable, 1);
    let strategy = Some(BackupConflictStrategy::Skip);
    let skipped = Restore::apply(&ctx, payload(), selected, strategy).await?.result;
    assert_eq!((skipped.imported, skipped.skipped), (0, 1));
    let target = crate::features::environments::create_environment(
        &ctx,
        serde_json::from_value(json!({"name":"target", "connection":{"kind":"local"}}))?,
    )
    .await?;
    let saved = Restore::apply(&ctx, payload(), selected, strategy).await?.result;
    assert_eq!((saved.imported, saved.skipped), (1, 0));
    let jobs = crate::features::scheduler::list_scheduled_jobs(&ctx).await?;
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].environment_id.as_ref(), Some(&target.id));
    Ok(())
}

#[tokio::test]
async fn rejects_short_wrong_and_corrupted_backups() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    let file = dir.path().join("test.clover-backup");
    let path = file.to_str().unwrap();
    let mut input = export_input(path);
    input.passphrase = "四个汉字".into();
    assert_eq!(
        export_config_backup(&ctx, input).await.err().unwrap().code,
        "backup.passphrase_too_short"
    );
    assert!(!file.exists());
    export_config_backup(&ctx, export_input(path)).await?;
    let check = |s: &str| read_backup(path.into(), s.to_owned());
    assert_eq!(check("wrong").await.err().unwrap().code, "backup.invalid_passphrase");
    let mut envelope: Envelope = serde_json::from_slice(&std::fs::read(&file)?)?;
    let mut bytes = BASE64.decode(&envelope.payload).unwrap();
    bytes[12] ^= 1;
    envelope.payload = BASE64.encode(bytes);
    std::fs::write(&file, serde_json::to_vec(&envelope)?)?;
    assert_eq!(check(PASSPHRASE).await.err().unwrap().code, "backup.invalid_passphrase");
    envelope.payload.truncate(8);
    std::fs::write(&file, serde_json::to_vec(&envelope)?)?;
    assert_eq!(check(PASSPHRASE).await.err().unwrap().code, "backup.invalid_file");
    Ok(())
}

#[tokio::test]
async fn skip_overwrite_and_rollback() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let ctx = AppState::for_test(dir.path(), [1; 32]).await?;
    db::known_hosts::trust(&ctx.db, "example.org", 22, "old").await?;
    let data = || Payload {
        known_hosts: Some(vec![KnownHost {
            host: "example.org".into(),
            port: 22,
            fingerprint: "new".into(),
        }]),
        ..Default::default()
    };
    let mut broken = data();
    broken.appstore_sources = Some(vec![appstore::types::AppstoreSource {
        id: "..".into(),
        name: "bad".into(),
        repo_url: "url".into(),
        enabled: true,
    }]);
    assert!(
        Restore::apply(&ctx, broken, &Category::all(), Some(BackupConflictStrategy::Overwrite))
            .await
            .is_err()
    );
    for (strategy, expected, count) in [
        (BackupConflictStrategy::Skip, "old", 0),
        (BackupConflictStrategy::Overwrite, "new", 1),
    ] {
        let saved = Restore::apply(&ctx, data(), &Category::all(), Some(strategy)).await?;
        assert_eq!(saved.preview.categories[0].conflicts, 1);
        assert_eq!(saved.result.imported, count);
        assert_eq!(saved.result.skipped, 1 - count);
        assert_eq!(
            db::known_hosts::get(&ctx.db, "example.org", 22)
                .await?
                .unwrap()
                .fingerprint,
            expected
        );
    }
    Ok(())
}
