use super::{Target, invalid, types::*};
use crate::{AppResult, db};
use sqlx::SqlitePool;
use uuid::Uuid;

pub(super) async fn list(pool: &SqlitePool) -> AppResult<Vec<NotificationChannelSummary>> {
    Ok(sqlx::query_as("SELECT id,name,provider,events_json AS events,enabled,created_at,updated_at FROM notification_channels ORDER BY name")
        .fetch_all(pool)
        .await?)
}

pub(super) async fn save(
    pool: &SqlitePool,
    id: Option<&str>,
    input: &UpdateNotificationChannelInput,
    endpoint: Option<String>,
) -> AppResult<NotificationChannelSummary> {
    let now = db::now();
    let events = serde_json::to_string(&input.events)?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let id = if let Some(id) = id {
        sqlx::query("UPDATE notification_channels SET name=?,provider=?,endpoint_enc=COALESCE(?,endpoint_enc),events_json=?,enabled=?,updated_at=? WHERE id=?")
            .bind(input.name.trim()).bind(&input.provider).bind(endpoint).bind(events).bind(input.enabled).bind(now).bind(id).execute(&mut *tx).await?;
        id.to_owned()
    } else {
        let id = Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO notification_channels(id,name,provider,endpoint_enc,events_json,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
            .bind(&id).bind(input.name.trim()).bind(&input.provider).bind(endpoint.ok_or_else(invalid)?).bind(events).bind(input.enabled).bind(&now).bind(&now).execute(&mut *tx).await?;
        id
    };
    let row = sqlx::query_as("SELECT id,name,provider,events_json AS events,enabled,created_at,updated_at FROM notification_channels WHERE id=?")
        .bind(&id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(row)
}

pub(super) async fn delete(pool: &SqlitePool, id: &str) -> AppResult<()> {
    sqlx::query("DELETE FROM notification_channels WHERE id=? RETURNING id")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(())
}

pub(super) async fn target(pool: &SqlitePool, id: &str) -> AppResult<Target> {
    let target: Target = sqlx::query_as("SELECT id,provider,endpoint_enc FROM notification_channels WHERE id=?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(target)
}

pub(super) async fn subscribed(pool: &SqlitePool, event: &str) -> AppResult<Vec<Target>> {
    let targets = sqlx::query_as::<_, Target>(
        "SELECT id,provider,endpoint_enc FROM notification_channels
            WHERE enabled=1 AND EXISTS(SELECT 1 FROM json_each(events_json) WHERE value=?)",
    )
    .bind(event)
    .fetch_all(pool)
    .await?;
    Ok(targets)
}

pub(super) async fn watched_environments(pool: &SqlitePool) -> AppResult<Vec<String>> {
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM environments WHERE EXISTS(
            SELECT 1 FROM notification_channels,json_each(events_json)
            WHERE enabled=1 AND value IN ('container_exit','container_unhealthy'))",
    )
    .fetch_all(pool)
    .await?;
    Ok(ids)
}
