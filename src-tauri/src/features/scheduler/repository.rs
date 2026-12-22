use super::types::{CreateScheduledJobInput, ScheduledJob};
use crate::{AppResult, db};
use sqlx::SqlitePool;

pub(super) async fn list(pool: &SqlitePool) -> AppResult<Vec<ScheduledJob>> {
    Ok(sqlx::query_as("SELECT * FROM scheduled_jobs ORDER BY name,id")
        .fetch_all(pool)
        .await?)
}

pub(super) async fn save(
    pool: &SqlitePool,
    id: &str,
    input: &CreateScheduledJobInput,
    due: Option<String>,
    update: bool,
) -> AppResult<ScheduledJob> {
    let time = db::now();
    let sql = if update {
        "UPDATE scheduled_jobs SET name=?,environment_id=?,job_type=?,interval_secs=?,config_json=?,enabled=?,next_run_at=?,updated_at=? WHERE id=? RETURNING *"
    } else {
        "INSERT INTO scheduled_jobs(name,environment_id,job_type,interval_secs,config_json,enabled,next_run_at,updated_at,id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?8) RETURNING *"
    };
    let job = sqlx::query_as(sql)
        .bind(input.name.trim())
        .bind(&input.environment_id)
        .bind(&input.job_type)
        .bind(input.interval_secs)
        .bind(&input.config_json)
        .bind(input.enabled)
        .bind(due)
        .bind(time)
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(job)
}

pub(super) async fn delete(pool: &SqlitePool, id: &str) -> AppResult<Option<String>> {
    let env: Option<String> = sqlx::query_scalar("DELETE FROM scheduled_jobs WHERE id=? RETURNING environment_id")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(env)
}

pub(super) async fn cleanup(pool: &SqlitePool, metrics: bool, days: u32, env: Option<&str>) -> AppResult<u64> {
    let sql = if metrics {
        "DELETE FROM metric_samples WHERE sampled_at < unixepoch()-?*86400 AND (? IS NULL OR environment_id=?2)"
    } else {
        "DELETE FROM activity_logs WHERE julianday(created_at)<julianday('now')-? AND (? IS NULL OR environment_id=?2)"
    };
    let deleted = sqlx::query(sql)
        .bind(days)
        .bind(env)
        .execute(pool)
        .await?
        .rows_affected();
    Ok(deleted)
}

pub(super) async fn git_stacks(pool: &SqlitePool, id: &str, stack: Option<&str>) -> AppResult<Vec<String>> {
    let stacks: Vec<String> = sqlx::query_scalar(
        "SELECT stack_id FROM git_stack_bindings JOIN stacks ON stacks.id=stack_id
                WHERE environment_id=? AND (? IS NULL OR stack_id=?2)",
    )
    .bind(id)
    .bind(stack)
    .fetch_all(pool)
    .await?;
    Ok(stacks)
}

pub(super) async fn load(pool: &SqlitePool, id: &str) -> AppResult<ScheduledJob> {
    let job: ScheduledJob = sqlx::query_as("SELECT * FROM scheduled_jobs WHERE id=?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(job)
}

pub(super) async fn finish(
    pool: &SqlitePool,
    job: &ScheduledJob,
    status: &str,
    output: &str,
    last_run_at: &str,
    next_run: Option<String>,
) -> AppResult<Option<String>> {
    // An edit during a long deployment owns the new schedule.
    let next_run_at = sqlx::query_scalar(
        "UPDATE scheduled_jobs SET last_run_at=?,last_status=?,last_output=?,
        next_run_at=CASE WHEN updated_at=? THEN ? ELSE next_run_at END,updated_at=? WHERE id=? RETURNING next_run_at",
    )
    .bind(last_run_at)
    .bind(status)
    .bind(output)
    .bind(&job.updated_at)
    .bind(next_run)
    .bind(last_run_at)
    .bind(&job.id)
    .fetch_one(pool)
    .await?;
    Ok(next_run_at)
}

pub(super) async fn due(pool: &SqlitePool) -> AppResult<Vec<String>> {
    let ids: Vec<String> =
        sqlx::query_scalar("SELECT id FROM scheduled_jobs WHERE enabled=1 AND (next_run_at<=? OR next_run_at IS NULL)")
            .bind(db::now())
            .fetch_all(pool)
            .await?;
    Ok(ids)
}
