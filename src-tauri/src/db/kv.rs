use serde_json::Value;
use sqlx::SqliteExecutor;

use crate::AppResult;

pub async fn set(db: impl SqliteExecutor<'_>, key: &str, value: &Value) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO kv_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(key)
    .bind(value.to_string())
    .bind(super::now())
    .execute(db)
    .await?;
    Ok(())
}

pub async fn get(db: impl SqliteExecutor<'_>, key: &str) -> AppResult<Option<Value>> {
    let raw: Option<String> = sqlx::query_scalar("SELECT value_json FROM kv_settings WHERE key = ?")
        .bind(key)
        .fetch_optional(db)
        .await?;
    Ok(raw.as_deref().map(serde_json::from_str).transpose()?)
}
