use super::types::{GitStackBinding, GitStackEntry, UpdateGitStackBindingInput};
use crate::{AppError, AppResult, db};
use sqlx::SqlitePool;

pub(super) async fn list(pool: &SqlitePool, env_id: &str) -> AppResult<Vec<GitStackEntry>> {
    Ok(sqlx::query_as(
        "SELECT s.name AS stack_name,b.*,r.name AS repository_name,r.url AS repository_url
         FROM git_stack_bindings b
         JOIN stacks s ON b.stack_id=s.id
         JOIN git_repositories r ON b.repository_id=r.id
         WHERE s.environment_id=? ORDER BY s.name",
    )
    .bind(env_id)
    .fetch_all(pool)
    .await?)
}

pub(super) async fn get(pool: &SqlitePool, stack_id: &str) -> AppResult<GitStackBinding> {
    sqlx::query_as(
        "SELECT b.*,r.name AS repository_name,r.url AS repository_url FROM git_stack_bindings b
       JOIN git_repositories r ON b.repository_id=r.id WHERE b.stack_id=?",
    )
    .bind(stack_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("gitops.binding_missing"))
}

pub(super) async fn update(pool: &SqlitePool, stack_id: &str, input: UpdateGitStackBindingInput) -> AppResult<()> {
    sqlx::query(
        "UPDATE git_stack_bindings SET branch=?,compose_path=?,env_path=?,
             auto_sync_interval_secs=?,updated_at=? WHERE stack_id=?",
    )
    .bind(input.branch)
    .bind(input.compose_path)
    .bind(input.env_path)
    .bind(input.auto_sync_interval_secs)
    .bind(db::now())
    .bind(stack_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub(super) async fn insert(
    conn: &mut sqlx::SqliteConnection,
    row: &db::stacks::Stack,
    repo_id: &str,
    source: UpdateGitStackBindingInput,
    commit: &str,
    deploy_now: bool,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO git_stack_bindings(stack_id,repository_id,branch,compose_path,env_path,
             auto_sync_interval_secs,last_commit_sha,last_sync_at,last_sync_status,updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(&row.id)
    .bind(repo_id)
    .bind(source.branch)
    .bind(source.compose_path)
    .bind(source.env_path)
    .bind(source.auto_sync_interval_secs)
    // An initial deployment has no synced baseline until Compose succeeds.
    .bind((!deploy_now).then_some(commit))
    .bind(&row.created_at)
    .bind(if deploy_now { "deploying" } else { "synced" })
    .bind(&row.created_at)
    .execute(conn)
    .await?;
    Ok(())
}

pub(super) async fn record_sync(
    pool: &SqlitePool,
    id: &str,
    sha: Option<&str>,
    status: &str,
    error: Option<&AppError>,
    pause_auto_sync: bool,
) -> AppResult<String> {
    let now = db::now();
    sqlx::query(
        "UPDATE git_stack_bindings SET last_commit_sha=COALESCE(?,last_commit_sha),
         auto_sync_interval_secs=CASE WHEN ? THEN NULL ELSE auto_sync_interval_secs END,
         last_sync_at=?,last_sync_status=?,last_sync_error=?,updated_at=? WHERE stack_id=?",
    )
    .bind(sha)
    .bind(pause_auto_sync)
    .bind(&now)
    .bind(status)
    .bind(error.map(|e| &e.code))
    .bind(&now)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(now)
}

pub(super) async fn detach(pool: &SqlitePool, env_id: &str, stack_id: &str) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    let updated = sqlx::query(
        "UPDATE stacks SET source_type='manual', source_meta_json=NULL, updated_at=?
         WHERE id=? AND environment_id=? AND source_type='git'",
    )
    .bind(db::now())
    .bind(stack_id)
    .bind(env_id)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(AppError::not_found("gitops.binding_missing"));
    }
    let removed = sqlx::query("DELETE FROM git_stack_bindings WHERE stack_id=?")
        .bind(stack_id)
        .execute(&mut *tx)
        .await?;
    if removed.rows_affected() != 1 {
        return Err(AppError::not_found("gitops.binding_missing"));
    }
    tx.commit().await?;
    Ok(())
}

pub(super) async fn due(pool: &SqlitePool) -> AppResult<Vec<(String, String)>> {
    let due: Vec<(String, String)> = sqlx::query_as(
        "SELECT s.environment_id,b.stack_id FROM git_stack_bindings b
        JOIN stacks s ON b.stack_id=s.id
        WHERE b.auto_sync_interval_secs>0 AND (b.last_sync_at IS NULL OR
        unixepoch(b.last_sync_at)+b.auto_sync_interval_secs<=unixepoch()) ORDER BY b.last_sync_at",
    )
    .fetch_all(pool)
    .await?;
    Ok(due)
}
