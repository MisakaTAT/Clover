use crate::features::activity::types::{ActivityLogPage, ActivityLogQuery};
use sqlx::{FromRow, SqliteExecutor};
use sqlx::{QueryBuilder, Sqlite, SqlitePool};

use crate::AppResult;

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct ActivityLog {
    pub id: i64,
    pub environment_id: Option<String>,
    pub actor: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub action: String,
    pub status: String,
    pub detail: Option<String>,
    pub created_at: String,
}

/// SQLite assigns the id. The id on the input row is ignored.
pub async fn insert(db: impl SqliteExecutor<'_>, row: &ActivityLog) -> AppResult<i64> {
    let result = sqlx::query(
        "INSERT INTO activity_logs (
             environment_id, actor, resource_type, resource_id, action, status, detail, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.environment_id)
    .bind(&row.actor)
    .bind(&row.resource_type)
    .bind(&row.resource_id)
    .bind(&row.action)
    .bind(&row.status)
    .bind(&row.detail)
    .bind(&row.created_at)
    .execute(db)
    .await?;
    Ok(result.last_insert_rowid())
}

#[cfg(test)]
pub async fn list(
    db: impl SqliteExecutor<'_>,
    environment_id: Option<&str>,
    limit: u32,
) -> AppResult<Vec<ActivityLog>> {
    Ok(sqlx::query_as(
        "SELECT * FROM activity_logs WHERE environment_id IS ? ORDER BY created_at DESC, id DESC LIMIT ?",
    )
    .bind(environment_id)
    .bind(limit)
    .fetch_all(db)
    .await?)
}

pub async fn clear(
    db: impl SqliteExecutor<'_>,
    older_than_days: Option<u32>,
    environment_id: Option<&str>,
) -> AppResult<u64> {
    let mut query = QueryBuilder::new("DELETE FROM activity_logs WHERE 1=1");
    if let Some(days) = older_than_days {
        query
            .push(" AND julianday(created_at) < julianday('now') - ")
            .push_bind(days);
    }
    if let Some(id) = environment_id {
        query.push(" AND environment_id = ").push_bind(id);
    }
    Ok(query.build().execute(db).await?.rows_affected())
}

fn filtered<'a>(select: &'static str, query: &'a ActivityLogQuery) -> QueryBuilder<'a, Sqlite> {
    let mut sql = QueryBuilder::new(select);
    sql.push(" FROM activity_logs a LEFT JOIN environments e ON e.id = a.environment_id WHERE 1=1");
    for (column, value) in [
        ("environment_id", &query.environment_id),
        ("resource_type", &query.resource_type),
        ("status", &query.status),
    ] {
        if let Some(value) = value.as_deref().filter(|s| !s.is_empty()) {
            sql.push(" AND a.").push(column).push(" = ").push_bind(value);
        }
    }
    if let Some(term) = query.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        sql.push(
            " AND (instr(lower(a.actor || ' ' || a.action || ' ' || a.resource_type || ' ' ||
            coalesce(a.resource_id,'') || ' ' || coalesce(a.detail,'') || ' ' ||
            coalesce(a.environment_id,'') || ' ' || coalesce(e.name,'')), lower(",
        )
        .push_bind(term)
        .push(")) > 0");
        for (column, values) in [
            ("action", &query.matching_actions),
            ("resource_type", &query.matching_resources),
        ] {
            if !values.is_empty() {
                sql.push(" OR a.").push(column).push(" IN (");
                let mut list = sql.separated(", ");
                for value in values {
                    list.push_bind(value);
                }
                sql.push(")");
            }
        }
        sql.push(")");
    }
    sql
}

pub async fn page(pool: &SqlitePool, query: ActivityLogQuery) -> AppResult<ActivityLogPage> {
    let mut tx = pool.begin().await?;
    let total: i64 = filtered("SELECT COUNT(*)", &query)
        .build_query_scalar()
        .fetch_one(&mut *tx)
        .await?;
    let items = filtered("SELECT a.*, e.name AS environment_name", &query)
        .push(" ORDER BY a.created_at DESC, a.id DESC LIMIT ")
        .push_bind(query.limit.unwrap_or(50).clamp(1, 200))
        .push(" OFFSET ")
        .push_bind(query.offset.unwrap_or(0))
        .build_query_as()
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(ActivityLogPage {
        items,
        total: total as u64,
    })
}
