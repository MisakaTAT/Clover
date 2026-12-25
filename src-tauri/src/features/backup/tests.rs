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
