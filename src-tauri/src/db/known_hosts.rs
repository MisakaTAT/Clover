use serde::{Deserialize, Serialize};
use specta::Type;
use sqlx::{FromRow, SqliteExecutor};

use crate::AppResult;

#[derive(Debug, Clone, PartialEq, FromRow, Serialize, Deserialize, Type)]
pub struct KnownHost {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
    pub updated_at: String,
}

fn normalize(host: &str) -> String {
    host.trim().to_lowercase()
}

pub async fn trust(db: impl SqliteExecutor<'_>, host: &str, port: u16, fingerprint: &str) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO ssh_known_hosts (host, port, fingerprint, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(host, port) DO UPDATE SET fingerprint = excluded.fingerprint, updated_at = excluded.updated_at",
    )
    .bind(normalize(host))
    .bind(port)
    .bind(fingerprint)
    .bind(super::now())
    .execute(db)
    .await?;
    Ok(())
}

pub async fn get(db: impl SqliteExecutor<'_>, host: &str, port: u16) -> AppResult<Option<KnownHost>> {
    Ok(
        sqlx::query_as("SELECT * FROM ssh_known_hosts WHERE host = ? AND port = ?")
            .bind(normalize(host))
            .bind(port)
            .fetch_optional(db)
            .await?,
    )
}

pub async fn list(db: impl SqliteExecutor<'_>) -> AppResult<Vec<KnownHost>> {
    Ok(sqlx::query_as("SELECT * FROM ssh_known_hosts ORDER BY host, port")
        .fetch_all(db)
        .await?)
}

pub async fn delete(db: impl SqliteExecutor<'_>, host: &str, port: u16) -> AppResult<bool> {
    let result = sqlx::query("DELETE FROM ssh_known_hosts WHERE host = ? AND port = ?")
        .bind(normalize(host))
        .bind(port)
        .execute(db)
        .await?;
    Ok(result.rows_affected() != 0)
}

pub async fn clear(db: impl SqliteExecutor<'_>) -> AppResult<u64> {
    Ok(sqlx::query("DELETE FROM ssh_known_hosts")
        .execute(db)
        .await?
        .rows_affected())
}
