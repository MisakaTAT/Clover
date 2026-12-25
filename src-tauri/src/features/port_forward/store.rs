use crate::{
    AppError, AppResult,
    db::{now, port_forwards as db},
    features::port_forward::types::PortForwardRule,
};
use sqlx::{SqliteExecutor, SqlitePool};
use std::net::IpAddr;

pub(super) fn decode(row: db::PortForwardRule) -> AppResult<PortForwardRule> {
    let mut rule: PortForwardRule = serde_json::from_str(&row.rule_json)?;
    rule.id = row.id;
    rule.environment_id = row.environment_id;
    rule.auto_start = row.auto_start;
    Ok(rule)
}

pub(super) async fn snapshot(db: impl SqliteExecutor<'_>) -> AppResult<Vec<PortForwardRule>> {
    db::list_all(db).await?.into_iter().map(decode).collect()
}

fn conflicts(rule: &PortForwardRule, other: &PortForwardRule) -> bool {
    if rule.id == other.id || rule.local_port == 0 || rule.local_port != other.local_port {
        return false;
    }
    let (Ok(a), Ok(b)) = (
        rule.bind_address.parse::<IpAddr>(),
        other.bind_address.parse::<IpAddr>(),
    ) else {
        return false;
    };
    a == b || a.is_ipv4() == b.is_ipv4() && (a.is_unspecified() || b.is_unspecified())
}

pub(super) async fn save(pool: &SqlitePool, rule: &PortForwardRule, editing: bool) -> AppResult<()> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if rule.local_port != 0 && snapshot(&mut *tx).await?.iter().any(|r| conflicts(rule, r)) {
        return Err(AppError::conflict("port_forward.local_port_conflict").param("port", rule.local_port));
    }
    let row = db::PortForwardRule {
        id: rule.id.clone(),
        environment_id: rule.environment_id.clone(),
        auto_start: rule.auto_start,
        rule_json: serde_json::to_string(rule)?,
        created_at: now(),
        updated_at: now(),
    };
    if editing {
        if !db::update(&mut *tx, &row).await? {
            return Err(AppError::not_found("port_forward.not_found"));
        }
    } else {
        db::insert(&mut *tx, &row).await?;
    }
    tx.commit().await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    async fn insert(pool: &SqlitePool, rule: &PortForwardRule) -> AppResult<()> {
        save(pool, rule, false).await
    }
    fn sample(id: &str, local_port: u16) -> PortForwardRule {
        PortForwardRule {
            id: id.to_string(),
            environment_id: "srv".to_string(),
            target_kind: Default::default(),
            remote_host: None,
            container_id: "ctr".to_string(),
            container_name: "test".into(),
            auto_start: true,
            container_port: 80,
            local_port,
            bind_address: "127.0.0.1".to_string(),
        }
    }

    async fn store_in(dir: &std::path::Path) -> AppResult<SqlitePool> {
        let pool = crate::db::init_pool(dir).await?;
        sqlx::query("INSERT OR IGNORE INTO environments(id,name,kind,config_json,created_at,updated_at) VALUES ('srv','Test','ssh','{}','now','now')").execute(&pool).await?;
        Ok(pool)
    }
    #[tokio::test]
    async fn new_database_has_no_rules() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        assert!(snapshot(&store_in(dir.path()).await?).await?.is_empty());
        Ok(())
    }
    #[tokio::test]
    async fn mutate_swaps_snapshot_without_touching_previous() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let pool = store_in(dir.path()).await?;
        let before = snapshot(&pool).await?;
        insert(&pool, &sample("a", 8080)).await?;
        assert!(before.is_empty());
        let after = snapshot(&pool).await?;
        assert_eq!(after.len(), 1);
        let json: serde_json::Value = serde_json::from_str(&db::get(&pool, "a").await?.unwrap().rule_json)?;
        for key in ["id", "auto_start", "environment_id"] {
            assert!(json.get(key).is_none());
        }
        let mut changed = sample("a", 8080);
        changed.auto_start = false;
        save(&pool, &changed, true).await?;
        let mut other = sample("b", 8080);
        other.bind_address = "0.0.0.0".into();
        assert!(insert(&pool, &other).await.is_err());
        assert!(after[0].auto_start);
        assert!(!snapshot(&pool).await?[0].auto_start);
        Ok(())
    }
    #[tokio::test]
    async fn failed_edit_leaves_snapshot_unchanged() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let pool = store_in(dir.path()).await?;
        let (a, b) = tokio::join!(async { insert(&pool, &sample("a", 8080)).await }, async {
            insert(&pool, &sample("b", 8080)).await
        });
        assert_ne!(a.is_ok(), b.is_ok());
        assert_eq!(a.err().or(b.err()).unwrap().code, "port_forward.local_port_conflict");
        assert_eq!(snapshot(&pool).await?.len(), 1);
        Ok(())
    }
    #[tokio::test]
    async fn durable_mutation_round_trips_through_disk() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let pool = store_in(dir.path()).await?;
        insert(&pool, &sample("a", 8080)).await?;
        pool.close().await;
        let reloaded = crate::db::init_pool(dir.path()).await?;
        let rules = snapshot(&reloaded).await?;
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].local_port, 8080);
        Ok(())
    }
    #[tokio::test]
    async fn invalid_rule_json_returns_an_error() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let pool = store_in(dir.path()).await?;
        insert(&pool, &sample("a", 8080)).await?;
        sqlx::query("UPDATE port_forward_rules SET rule_json='{ not json'")
            .execute(&pool)
            .await?;
        assert!(snapshot(&pool).await.is_err());
        assert_eq!(db::get(&pool, "a").await?.unwrap().rule_json, "{ not json");
        Ok(())
    }

    #[test]
    fn old_rules_default_to_container_targets() -> AppResult<()> {
        let rule = decode(db::PortForwardRule {
            id: "old".into(), environment_id: "srv".into(), auto_start: true,
            rule_json: r#"{"container_id":"123456789abc","container_name":"db","container_port":5432,"local_port":0,"bind_address":"127.0.0.1"}"#.into(),
            created_at: now(), updated_at: now(),
        })?;
        assert_eq!(rule.target_kind, super::super::types::ForwardTargetKind::Container);
        assert!(rule.remote_host.is_none());
        assert_eq!(rule.container_port, 5432);
        assert!(rule.auto_start);
        Ok(())
    }
}
