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
    pub secret_keys_json: String,
    pub source_meta_json: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn insert(db: impl SqliteExecutor<'_>, row: &Stack) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO stacks (
             id, environment_id, name, source_type, working_dir, compose_file,
             secret_keys_json, source_meta_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(&row.environment_id)
    .bind(&row.name)
    .bind(&row.source_type)
    .bind(&row.working_dir)
    .bind(&row.compose_file)
    .bind(&row.secret_keys_json)
    .bind(&row.source_meta_json)
    .bind(&row.created_at)
    .bind(&row.updated_at)
    .execute(db)
    .await?;
    Ok(())
}

#[cfg(test)]
pub async fn get(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<Option<Stack>> {
    Ok(sqlx::query_as("SELECT * FROM stacks WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await?)
}

pub async fn find(db: impl SqliteExecutor<'_>, environment_id: &str, key: &str) -> AppResult<Option<Stack>> {
    Ok(
        sqlx::query_as("SELECT * FROM stacks WHERE environment_id = ? AND (id = ? OR name = ?)")
            .bind(environment_id)
            .bind(key)
            .bind(key)
            .fetch_optional(db)
            .await?,
    )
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
             secret_keys_json = ?, source_meta_json = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&row.environment_id)
    .bind(&row.name)
    .bind(&row.source_type)
    .bind(&row.working_dir)
    .bind(&row.compose_file)
    .bind(&row.secret_keys_json)
    .bind(&row.source_meta_json)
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
