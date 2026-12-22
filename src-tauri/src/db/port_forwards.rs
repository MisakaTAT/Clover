use sqlx::{FromRow, SqliteExecutor};

use crate::AppResult;

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct PortForwardRule {
    pub id: String,
    pub environment_id: String,
    pub rule_json: String,
    pub auto_start: bool,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn insert(db: impl SqliteExecutor<'_>, row: &PortForwardRule) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO port_forward_rules (
             id, environment_id, rule_json, auto_start, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(&row.environment_id)
    .bind(&row.rule_json)
    .bind(row.auto_start)
    .bind(&row.created_at)
    .bind(&row.updated_at)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn get(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<Option<PortForwardRule>> {
    Ok(sqlx::query_as("SELECT * FROM port_forward_rules WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await?)
}

pub async fn list(db: impl SqliteExecutor<'_>, environment_id: &str) -> AppResult<Vec<PortForwardRule>> {
    Ok(
        sqlx::query_as("SELECT * FROM port_forward_rules WHERE environment_id = ? ORDER BY created_at, rowid")
            .bind(environment_id)
            .fetch_all(db)
            .await?,
    )
}

pub async fn update(db: impl SqliteExecutor<'_>, row: &PortForwardRule) -> AppResult<bool> {
    let result = sqlx::query(
        "UPDATE port_forward_rules SET
             environment_id = ?, rule_json = ?, auto_start = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&row.environment_id)
    .bind(&row.rule_json)
    .bind(row.auto_start)
    .bind(&row.updated_at)
    .bind(&row.id)
    .execute(db)
    .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn delete(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<bool> {
    let result = sqlx::query("DELETE FROM port_forward_rules WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn list_all(db: impl SqliteExecutor<'_>) -> AppResult<Vec<PortForwardRule>> {
    Ok(
        sqlx::query_as("SELECT * FROM port_forward_rules ORDER BY created_at, rowid")
            .fetch_all(db)
            .await?,
    )
}
