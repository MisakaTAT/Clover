use serde_json::json;
use tempfile::tempdir;

use super::*;
use crate::AppErrorKind;

fn environment(id: &str) -> environments::EnvironmentRow {
    environments::EnvironmentRow {
        id: id.into(),
        name: "Local".into(),
        kind: "local".into(),
        group_name: None,
        tags_json: "[]".into(),
        config_json: r#"{"kind":"local"}"#.into(),
        secrets_enc: None,
        sort_order: 0,
        created_at: now(),
        updated_at: now(),
    }
}

#[tokio::test]
async fn schema_is_persistent_and_connection_options_apply_across_pool() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    assert!(dir.path().join("app.db").is_file());
    let mut a = db.acquire().await?;
    let mut b = db.acquire().await?;
    for conn in [&mut *a, &mut *b] {
        assert_eq!(
            sqlx::query_scalar::<_, String>("PRAGMA journal_mode")
                .fetch_one(&mut *conn)
                .await?,
            "wal"
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
                .fetch_one(&mut *conn)
                .await?,
            1
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("PRAGMA busy_timeout")
                .fetch_one(conn)
                .await?,
            5000
        );
    }
    drop((a, b));
    let indexes: Vec<String> =
        sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name")
            .fetch_all(&db)
            .await?;
    assert_eq!(
        indexes,
        [
            "idx_activity_env_time",
            "idx_activity_time",
            "idx_metrics_lookup",
            "idx_vuln_scans_env_image"
        ]
    );
    kv::set(&db, "test", &json!(false)).await?;
    db.close().await;
    let db = init_pool(dir.path()).await?;
    assert_eq!(kv::get(&db, "test").await?, Some(json!(false)));
    Ok(())
}

#[tokio::test]
async fn environment_crud_preserves_order_and_rejects_duplicates() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    let mut item = environment("a");
    environments::insert(&db, &item).await?;
    assert_eq!(environments::get(&db, "a").await?.unwrap(), item);
    assert_eq!(
        environments::insert(&db, &item).await.unwrap_err().kind,
        AppErrorKind::Conflict
    );
    let other = environment("b");
    environments::insert(&db, &other).await?;
    item.sort_order = 2;
    item.group_name = Some("dev".into());
    item.tags_json = r#"["test"]"#.into();
    item.name = "renamed".into();
    assert!(environments::update(&db, &item).await?);
    assert_eq!(environments::list(&db).await?, [other, item]);
    assert!(environments::delete(&mut *db.acquire().await?, "a").await?);
    assert!(!environments::delete(&mut *db.acquire().await?, "a").await?);
    assert!(environments::get(&db, "a").await?.is_none());
    Ok(())
}

#[tokio::test]
async fn stack_and_forward_crud_respect_uniqueness_and_parent_lifetime() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    let mut stack = stacks::Stack {
        id: "s".into(),
        environment_id: "e".into(),
        name: "web".into(),
        source_type: "manual".into(),
        working_dir: "/apps".into(),
        compose_file: "compose.yaml".into(),
        compose_yaml: "services: {}".into(),
        env_enc: Some("encrypted".into()),
        source_meta_json: None,
        status: "unknown".into(),
        created_at: now(),
        updated_at: now(),
    };
    assert!(stacks::insert(&db, &stack).await.is_err());
    environments::insert(&db, &environment("e")).await?;
    stacks::insert(&db, &stack).await?;
    assert_eq!(stacks::get(&db, "s").await?.unwrap(), stack);
    let duplicate = stacks::Stack {
        id: "other".into(),
        ..stack.clone()
    };
    assert!(stacks::insert(&db, &duplicate).await.is_err());
    stack.status = "running".into();
    assert!(stacks::update(&db, &stack).await?);
    assert_eq!(stacks::list(&db, "e").await?, [stack.clone()]);
    assert!(stacks::delete(&db, "s").await?);
    stacks::insert(&db, &stack).await?;

    let mut rule = port_forwards::PortForwardRule {
        id: "r".into(),
        environment_id: "e".into(),
        rule_json: "{}".into(),
        auto_start: false,
        created_at: now(),
        updated_at: now(),
    };
    port_forwards::insert(&db, &rule).await?;
    assert_eq!(port_forwards::get(&db, "r").await?.unwrap(), rule);
    rule.auto_start = true;
    assert!(port_forwards::update(&db, &rule).await?);
    assert_eq!(port_forwards::list(&db, "e").await?, [rule.clone()]);
    assert!(port_forwards::delete(&db, "r").await?);
    port_forwards::insert(&db, &rule).await?;
    environments::delete(&mut *db.acquire().await?, "e").await?;
    assert!(port_forwards::get(&db, "r").await?.is_none());
    assert!(stacks::get(&db, "s").await?.is_none());
    Ok(())
}

#[tokio::test]
async fn registry_crud_and_unique_address() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    let mut row = registries::Registry {
        id: "registry".into(),
        name: "test".into(),
        server_address: "example.org".into(),
        username: "alice".into(),
        password_enc: "encrypted".into(),
        is_default: false,
        created_at: now(),
        updated_at: now(),
    };
    registries::insert(&db, &row).await?;
    assert_eq!(registries::get(&db, "registry").await?.unwrap(), row);
    let duplicate = registries::Registry {
        id: "second".into(),
        ..row.clone()
    };
    assert!(registries::insert(&db, &duplicate).await.is_err());
    row.is_default = true;
    assert!(registries::update(&db, &row).await?);
    assert_eq!(registries::list(&db).await?, [row]);
    assert!(registries::delete(&db, "registry").await?);
    assert!(registries::get(&db, "registry").await?.is_none());
    Ok(())
}

#[tokio::test]
async fn known_host_crud_normalizes_names_and_separates_ports() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    known_hosts::trust(&db, " Host ", 22, "old").await?;
    assert_eq!(known_hosts::get(&db, "HOST", 22).await?.unwrap().fingerprint, "old");
    known_hosts::trust(&db, "host", 22, "new").await?;
    known_hosts::trust(&db, "host", 2222, "other").await?;
    let hosts = known_hosts::list(&db).await?;
    assert_eq!(hosts.len(), 2);
    assert_eq!(hosts[0].fingerprint, "new");
    assert!(known_hosts::delete(&db, "HOST ", 22).await?);
    assert!(known_hosts::get(&db, "host", 22).await?.is_none());
    assert_eq!(known_hosts::get(&db, "host", 2222).await?.unwrap().fingerprint, "other");
    Ok(())
}

#[tokio::test]
async fn kv_upsert_preserves_json_types() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    kv::set(&db, "a", &json!(null)).await?;
    assert_eq!(kv::get(&db, "a").await?, Some(json!(null)));
    let value = json!({"sources":[1, "2", true]});
    kv::set(&db, "a", &value).await?;
    assert_eq!(kv::get(&db, "a").await?, Some(value));
    assert!(kv::get(&db, "missing").await?.is_none());
    Ok(())
}

#[tokio::test]
async fn activity_filters_and_limits_newest_first() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    let mut row = activity::ActivityLog {
        id: 0,
        environment_id: Some("e".into()),
        actor: "local".into(),
        resource_type: "stack".into(),
        resource_id: Some("s".into()),
        action: "start".into(),
        status: "ok".into(),
        detail: None,
        created_at: now(),
    };
    row.id = activity::insert(&db, &row).await?;
    assert_eq!(activity::list(&db, Some("e"), 1).await?, [row.clone()]);
    row.detail = Some("started".into());
    let second = activity::insert(&db, &row).await?;
    assert_eq!(activity::list(&db, Some("e"), 1).await?[0].id, second);
    assert!(activity::list(&db, None, 10).await?.is_empty());
    let entries = activity::list(&db, Some("e"), 2).await?;
    assert_eq!(entries[0].detail.as_deref(), Some("started"));
    assert_eq!(entries[1].detail, None);
    Ok(())
}

#[tokio::test]
async fn metrics_separates_host_and_container_samples() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    let mut row = metrics::MetricSample {
        id: 0,
        environment_id: "e".into(),
        container_id: None,
        cpu_percent: 0.5,
        mem_used_bytes: 12,
        mem_limit_bytes: 34,
        net_rx_bytes: 56,
        net_tx_bytes: 78,
        blk_read_bytes: 90,
        blk_write_bytes: 123,
        sampled_at: 1000,
    };
    row.id = metrics::insert(&db, &row).await?;
    let container = metrics::MetricSample {
        container_id: Some("c".into()),
        ..row.clone()
    };
    let id = metrics::insert(&db, &container).await?;
    metrics::insert(
        &db,
        &metrics::MetricSample {
            sampled_at: 990,
            ..container
        },
    )
    .await?;
    assert_eq!(metrics::list(&db, "e", Some("c"), 1).await?[0].id, id);
    assert_eq!(metrics::list(&db, "e", None, 10).await?, [row.clone()]);
    metrics::trim_container(&db, "e", "c", 1).await?;
    assert_eq!(metrics::list(&db, "e", Some("c"), 10).await?.len(), 1);
    assert_eq!(metrics::list(&db, "e", None, 10).await?, [row]);
    Ok(())
}

#[tokio::test]
async fn activity_cleanup_respects_retention_and_environment() -> AppResult<()> {
    let dir = tempdir()?;
    let db = init_pool(dir.path()).await?;
    sqlx::query(
        "INSERT INTO activity_logs(environment_id, resource_type, action, status, created_at) VALUES
            ('a', 'stack', 'start', 'ok', datetime('now', '-60 days')),
            ('a', 'stack', 'start', 'ok', datetime('now')),
            ('b', 'stack', 'start', 'ok', datetime('now', '-60 days'))",
    )
    .execute(&db)
    .await?;
    assert_eq!(activity::clear(&db, Some(30), Some("a")).await?, 1);
    assert_eq!(activity::list(&db, Some("a"), 10).await?.len(), 1);
    assert_eq!(activity::list(&db, Some("b"), 10).await?.len(), 1);
    assert_eq!(activity::clear(&db, Some(30), None).await?, 1);
    assert_eq!(activity::clear(&db, None, None).await?, 1);
    Ok(())
}
