use sqlx::{FromRow, SqliteExecutor};

use crate::AppResult;

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct Stack {
    pub id: String,
    pub environment_id: String,
    pub name: String,
    pub source_type: String,
    pub working_dir: String,
    pub compose_file: String,
    pub compose_yaml: String,
    pub env_enc: Option<String>,
    pub source_meta_json: Option<String>,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn insert(db: impl SqliteExecutor<'_>, row: &Stack) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO stacks (
             id, environment_id, name, source_type, working_dir, compose_file, compose_yaml,
             env_enc, source_meta_json, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(&row.environment_id)
    .bind(&row.name)
    .bind(&row.source_type)
    .bind(&row.working_dir)
    .bind(&row.compose_file)
    .bind(&row.compose_yaml)
    .bind(&row.env_enc)
    .bind(&row.source_meta_json)
    .bind(&row.status)
    .bind(&row.created_at)
    .bind(&row.updated_at)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn get(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<Option<Stack>> {
    Ok(sqlx::query_as("SELECT * FROM stacks WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await?)
}

pub async fn identities(db: impl SqliteExecutor<'_>, environment_id: &str) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query_as("SELECT id, name FROM stacks WHERE environment_id = ?")
        .bind(environment_id)
        .fetch_all(db)
        .await?)
}

pub async fn list(db: impl SqliteExecutor<'_>, environment_id: &str) -> AppResult<Vec<Stack>> {
    Ok(
        sqlx::query_as("SELECT * FROM stacks WHERE environment_id = ? ORDER BY name, id")
            .bind(environment_id)
            .fetch_all(db)
            .await?,
    )
}

pub async fn update(db: impl SqliteExecutor<'_>, row: &Stack) -> AppResult<bool> {
    let result = sqlx::query(
        "UPDATE stacks SET
             environment_id = ?, name = ?, source_type = ?, working_dir = ?, compose_file = ?,
             compose_yaml = ?, env_enc = ?, source_meta_json = ?, status = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&row.environment_id)
    .bind(&row.name)
    .bind(&row.source_type)
    .bind(&row.working_dir)
    .bind(&row.compose_file)
    .bind(&row.compose_yaml)
    .bind(&row.env_enc)
    .bind(&row.source_meta_json)
    .bind(&row.status)
    .bind(&row.updated_at)
    .bind(&row.id)
    .execute(db)
    .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn delete(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<bool> {
    let result = sqlx::query("DELETE FROM stacks WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn count(db: impl SqliteExecutor<'_>, env_id: &str) -> AppResult<i64> {
    Ok(sqlx::query_scalar("SELECT COUNT(*) FROM stacks WHERE environment_id=?")
        .bind(env_id)
        .fetch_one(db)
        .await?)
}
