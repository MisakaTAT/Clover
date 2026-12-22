use sqlx::{FromRow, SqliteExecutor};

use crate::AppResult;

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct MetricSample {
    pub id: i64,
    pub environment_id: String,
    pub container_id: Option<String>,
    pub cpu_percent: f64,
    pub mem_used_bytes: i64,
    pub mem_limit_bytes: i64,
    pub net_rx_bytes: i64,
    pub net_tx_bytes: i64,
    pub blk_read_bytes: i64,
    pub blk_write_bytes: i64,
    pub sampled_at: i64,
}

/// SQLite assigns the id. The id on the input row is ignored.
pub async fn insert(db: impl SqliteExecutor<'_>, row: &MetricSample) -> AppResult<i64> {
    let result = sqlx::query(
        "INSERT INTO metric_samples (
             environment_id, container_id, cpu_percent, mem_used_bytes, mem_limit_bytes,
             net_rx_bytes, net_tx_bytes, blk_read_bytes, blk_write_bytes, sampled_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.environment_id)
    .bind(&row.container_id)
    .bind(row.cpu_percent)
    .bind(row.mem_used_bytes)
    .bind(row.mem_limit_bytes)
    .bind(row.net_rx_bytes)
    .bind(row.net_tx_bytes)
    .bind(row.blk_read_bytes)
    .bind(row.blk_write_bytes)
    .bind(row.sampled_at)
    .execute(db)
    .await?;
    Ok(result.last_insert_rowid())
}

pub async fn list(
    db: impl SqliteExecutor<'_>,
    environment_id: &str,
    container_id: Option<&str>,
    limit: u32,
) -> AppResult<Vec<MetricSample>> {
    Ok(sqlx::query_as(
        "SELECT * FROM metric_samples WHERE environment_id = ? AND container_id IS ?
         ORDER BY sampled_at DESC, id DESC LIMIT ?",
    )
    .bind(environment_id)
    .bind(container_id)
    .bind(limit)
    .fetch_all(db)
    .await?)
}

pub async fn trim_container(db: impl SqliteExecutor<'_>, env_id: &str, id: &str, keep: u32) -> AppResult<()> {
    trim(db, env_id, Some(id), keep).await
}

pub(crate) async fn trim(db: impl SqliteExecutor<'_>, env_id: &str, id: Option<&str>, keep: u32) -> AppResult<()> {
    sqlx::query(
        "DELETE FROM metric_samples WHERE id IN (
        SELECT id FROM metric_samples WHERE environment_id=? AND container_id IS ?
        ORDER BY sampled_at DESC,id DESC LIMIT -1 OFFSET ?)",
    )
    .bind(env_id)
    .bind(id)
    .bind(keep)
    .execute(db)
    .await?;
    Ok(())
}
