use std::path::Path;
use std::time::Duration;

use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};

use crate::{AppError, AppResult};

pub mod activity;
pub mod environments;
pub mod known_hosts;
pub mod kv;
pub mod port_forwards;
pub mod registries;
pub mod stacks;

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        match &error {
            sqlx::Error::RowNotFound => AppError::not_found("db.not_found"),
            sqlx::Error::Database(db) if db.is_unique_violation() || db.is_foreign_key_violation() => {
                AppError::conflict("db.constraint").with_source(error)
            }
            _ => AppError::internal("db.query_failed").with_source(error),
        }
    }
}

pub async fn init_pool(data_dir: &Path) -> AppResult<SqlitePool> {
    tokio::fs::create_dir_all(data_dir).await?;
    let options = SqliteConnectOptions::new()
        .filename(data_dir.join("app.db"))
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePool::connect_with(options).await?;
    migrate(&pool)
        .await
        .map_err(|e| AppError::internal("db.migration_failed").with_source(e))?;
    Ok(pool)
}

async fn migrate(pool: &SqlitePool) -> Result<(), sqlx::migrate::MigrateError> {
    use sqlx::{
        AssertSqlSafe, SqlSafeStr,
        migrate::{MigrateError, Migration},
    };

    let mut migrator = sqlx::migrate!("./migrations");
    match migrator.run(pool).await {
        Err(MigrateError::VersionMismatch(2)) => {
            // Early v2 installations used inherit for notifications. Validate that exact
            // migration with SQLx, preserving both its history and subsequent user edits.
            let v2 = migrator
                .migrations
                .to_mut()
                .iter_mut()
                .find(|m| m.version == 2)
                .ok_or(MigrateError::VersionMismatch(2))?;
            let original = v2.sql.as_str().replace(
                "'notifications', json_object('mode', 'direct'",
                "'notifications', json_object('mode', 'inherit'",
            );
            *v2 = Migration::new(
                v2.version,
                v2.description.clone(),
                v2.migration_type,
                AssertSqlSafe(original).into_sql_str(),
                v2.no_tx,
            );
            migrator.run(pool).await
        }
        result => result,
    }
}

pub(crate) fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[cfg(test)]
mod tests;
