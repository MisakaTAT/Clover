use sqlx::{FromRow, SqliteExecutor};

use crate::AppResult;

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct Registry {
    pub id: String,
    pub name: String,
    pub server_address: String,
    pub username: String,
    pub password_enc: String,
    pub is_default: bool,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn insert(db: impl SqliteExecutor<'_>, row: &Registry) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO registries (
             id, name, server_address, username, password_enc, is_default, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(&row.name)
    .bind(&row.server_address)
    .bind(&row.username)
    .bind(&row.password_enc)
    .bind(row.is_default)
    .bind(&row.created_at)
    .bind(&row.updated_at)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn get(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<Option<Registry>> {
    Ok(sqlx::query_as("SELECT * FROM registries WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await?)
}

pub async fn list(db: impl SqliteExecutor<'_>) -> AppResult<Vec<Registry>> {
    Ok(
        sqlx::query_as("SELECT * FROM registries ORDER BY is_default DESC, name, id")
            .fetch_all(db)
            .await?,
    )
}

pub async fn update(db: impl SqliteExecutor<'_>, row: &Registry) -> AppResult<bool> {
    let result = sqlx::query(
        "UPDATE registries SET
             name = ?, server_address = ?, username = ?, password_enc = ?, is_default = ?,
             updated_at = ?
         WHERE id = ?",
    )
    .bind(&row.name)
    .bind(&row.server_address)
    .bind(&row.username)
    .bind(&row.password_enc)
    .bind(row.is_default)
    .bind(&row.updated_at)
    .bind(&row.id)
    .execute(db)
    .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn delete(db: impl SqliteExecutor<'_>, id: &str) -> AppResult<bool> {
    let result = sqlx::query("DELETE FROM registries WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn clear_default(db: impl SqliteExecutor<'_>) -> AppResult<()> {
    sqlx::query("UPDATE registries SET is_default = 0, updated_at = ? WHERE is_default = 1")
        .bind(super::now())
        .execute(db)
        .await?;
    Ok(())
}
