pub(crate) mod commands;
mod report;
mod repository;
pub(crate) mod types;
use self::report::Report;
use super::{
    activity, containers, gitops, images, networks,
    notifications::{AlertBody, dispatch_alert},
    support::docker_client,
};
use crate::{AppError, AppResult, AppState, db, features::scheduler::types::*};
use chrono::{SecondsFormat, Utc};
use serde::Deserialize;
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;

use uuid::Uuid;

const MAX_CONCURRENT_JOBS: usize = 4;
const POLL_INTERVAL: Duration = Duration::from_secs(15);
static SCHEDULER_SLOTS: Semaphore = Semaphore::const_new(MAX_CONCURRENT_JOBS);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    retention_days: Option<u32>,
    stack_id: Option<String>,
    images: Option<Vec<String>>,
}
fn invalid() -> AppError {
    AppError::validation("scheduler.invalid")
}
fn parse(raw: &str) -> AppResult<Config> {
    let config: Config = serde_json::from_str(raw).map_err(|_| invalid())?;
    if config.retention_days == Some(0) || config.stack_id.as_ref().is_some_and(|s| s.trim().is_empty()) {
        return Err(invalid());
    }
    Ok(config)
}
fn next(enabled: bool, interval: u32) -> Option<String> {
    enabled
        .then(|| (Utc::now() + chrono::Duration::seconds(interval.into())).to_rfc3339_opts(SecondsFormat::Millis, true))
}

pub async fn list_scheduled_jobs(ctx: &AppState) -> AppResult<Vec<ScheduledJob>> {
    let mut jobs = repository::list(&ctx.db).await?;
    for job in &mut jobs {
        job.running = ctx.runtime.active_jobs.contains(&job.id);
    }
    Ok(jobs)
}

pub async fn create_scheduled_job(ctx: &AppState, input: CreateScheduledJobInput) -> AppResult<ScheduledJob> {
    save(ctx, None, input).await
}
pub async fn update_scheduled_job(ctx: &AppState, id: &str, input: UpdateScheduledJobInput) -> AppResult<ScheduledJob> {
    save(ctx, Some(id), input).await
}

pub(super) fn validate_job(
    name: &str,
    interval_secs: u32,
    kind: &str,
    has_environment: bool,
    config_json: &str,
) -> AppResult<()> {
    if name.trim().is_empty()
        || interval_secs == 0
        || !match kind {
            "docker_prune" | "image_update_check" | "git_sync" => has_environment,
            "activity_cleanup" => true,
            _ => false,
        }
    {
        return Err(invalid());
    }
    parse(config_json)?;
    Ok(())
}

async fn save(ctx: &AppState, id: Option<&str>, input: CreateScheduledJobInput) -> AppResult<ScheduledJob> {
    validate_job(
        &input.name,
        input.interval_secs,
        &input.job_type,
        input.environment_id.is_some(),
        &input.config_json,
    )?;
    let update = id.is_some();
    let action = if update { "update" } else { "create" };
    let due = next(input.enabled, input.interval_secs);
    let id = id.map(str::to_owned).unwrap_or_else(|| Uuid::new_v4().to_string());
    let job = repository::save(&ctx.db, &id, &input, due, update).await?;
    activity::record(
        ctx,
        input.environment_id.as_deref(),
        "scheduled_job",
        Some(&id),
        action,
        true,
        None,
    )
    .await;
    Ok(job)
}

pub async fn delete_scheduled_job(ctx: &AppState, id: &str) -> AppResult<()> {
    let env = repository::delete(&ctx.db, id).await?;
    activity::record(ctx, env.as_deref(), "scheduled_job", Some(id), "delete", true, None).await;
    Ok(())
}

async fn execute(
    ctx: &Arc<AppState>,
    job: &ScheduledJob,
    prune: Option<tokio::sync::OwnedRwLockWriteGuard<()>>,
) -> AppResult<Report> {
    let config = parse(&job.config_json)?;
    let env = job.environment_id.as_deref();
    let target = || env.ok_or_else(invalid);
    match job.job_type.as_str() {
        "activity_cleanup" => {
            let deleted = db::activity::clear(&ctx.db, Some(config.retention_days.unwrap_or(30)), env).await?;
            Ok(Report::cleanup(deleted))
        }
        "docker_prune" => {
            let id = target()?;
            let guard = prune.ok_or_else(invalid)?;
            Ok(Report::prune([
                ("containers", containers::prune_locked(ctx, id, guard).await),
                ("networks", networks::prune_unused_networks(ctx, id).await),
                ("images", images::prune_dangling_images(ctx, id).await),
                ("build_cache", images::prune_builder_cache(ctx, id).await),
            ]))
        }
        "git_sync" => {
            let id = target()?;
            let stacks = repository::git_stacks(&ctx.db, id, config.stack_id.as_deref()).await?;
            if stacks.is_empty() && config.stack_id.is_some() {
                return Err(AppError::not_found("stack.not_found"));
            }
            let mut deployed = 0;
            let mut failures = Vec::new();
            for (stack, name) in &stacks {
                match gitops::sync_git_stack(ctx, id, stack, false).await {
                    Ok(r) => deployed += usize::from(r.deployed),
                    Err(e) => failures.push((name.clone(), e.code)),
                }
            }
            Ok(Report::git(stacks.len(), deployed, failures))
        }
        "image_update_check" => {
            let id = target()?;
            let refs = match config.images {
                Some(images) => images,
                None => docker_client(ctx, id)
                    .await?
                    .list_images(None::<bollard::query_parameters::ListImagesOptions>)
                    .await?
                    .into_iter()
                    .flat_map(|i| i.repo_tags)
                    .filter(|s| !s.contains("<none>"))
                    .collect(),
            };
            let total = refs.len();
            let rows = if refs.is_empty() {
                Vec::new()
            } else {
                images::check_image_updates(ctx, id, refs, |_| {}).await?
            };
            let (report, updates) = Report::images(rows, total);
            if !updates.is_empty() {
                dispatch_alert(
                    ctx,
                    "image_update",
                    "Image updates available",
                    AlertBody::Text(updates.join(", ")),
                    env,
                    "info",
                )
            }
            Ok(report)
        }
        _ => Err(invalid()),
    }
}

pub async fn run_scheduled_job_now(ctx: &Arc<AppState>, id: &str) -> AppResult<ScheduledJobRunResult> {
    run(ctx, id, false)
        .await?
        .ok_or_else(|| AppError::conflict("scheduler.busy"))
}

async fn run(ctx: &Arc<AppState>, id: &str, due_only: bool) -> AppResult<Option<ScheduledJobRunResult>> {
    let Some(_guard) = ctx.runtime.active_jobs.begin(id.to_owned()) else {
        return Ok(None);
    };
    let Some(job) = repository::load(&ctx.db, id).await? else {
        return if due_only {
            Ok(None)
        } else {
            Err(AppError::not_found("db.not_found"))
        };
    };
    run_queued(ctx, &job, due_only).await
}

async fn run_queued(
    ctx: &Arc<AppState>,
    job: &ScheduledJob,
    due_only: bool,
) -> AppResult<Option<ScheduledJobRunResult>> {
    let id = job.id.as_str();
    let env = job.environment_id.as_deref();
    // Wait for this environment before occupying a global execution slot.
    let _environment_guard = if let Some(environment_id) = env {
        Some(ctx.runtime.scheduler_environments.acquire(environment_id).await)
    } else {
        None
    };
    let _slot = SCHEDULER_SLOTS
        .acquire()
        .await
        .map_err(|_| AppError::unavailable("scheduler.stopped"))?;
    // A rebuild can take minutes. Leave cleanup due for the next tick instead of
    // holding a global slot or running a stale plan when the rollback target disappears.
    let prune = if let ("docker_prune", Some(id)) = (job.job_type.as_str(), env) {
        let Ok(guard) = ctx.runtime.container_pruning.get(id).try_write_owned() else {
            return Ok(None);
        };
        Some(guard)
    } else {
        None
    };
    // An edit can share the same millisecond timestamp. Compare the entire queued job.
    if repository::load(&ctx.db, id).await?.as_ref() != Some(job)
        || (due_only && (!job.enabled || job.next_run_at.as_ref().is_some_and(|t| t > &db::now())))
    {
        return Ok(None);
    }
    let report = execute(ctx, job, prune).await.unwrap_or_else(Report::failed);
    if let Some((title, severity, failure)) = report.alert() {
        dispatch_alert(
            ctx,
            "scheduled_job_failed",
            title,
            AlertBody::Failure {
                name: Some(job.name.clone()),
                failure: failure.clone(),
            },
            env,
            severity,
        );
    }
    let Report {
        status, output, detail, ..
    } = report;
    activity::record_status(ctx, env, "scheduled_job", Some(id), "run", status, Some(detail)).await;
    let last_run_at = db::now();
    // A manual run only replaces a scheduled occurrence if it was already due by completion.
    let next_run = if !due_only && job.enabled && job.next_run_at.as_ref().is_some_and(|at| at > &last_run_at) {
        job.next_run_at.clone()
    } else {
        next(job.enabled, job.interval_secs)
    };
    let next_run_at = repository::finish(&ctx.db, job, status, &output, &last_run_at, next_run).await?;
    Ok(Some(ScheduledJobRunResult {
        status: status.into(),
        output,
        last_run_at,
        next_run_at,
    }))
}

async fn scan(ctx: &Arc<AppState>) -> AppResult<()> {
    let ids = repository::due(&ctx.db).await?;
    for id in ids {
        let ctx = ctx.clone();
        tokio::spawn(activity::with_actor("scheduler".into(), async move {
            if let Err(e) = run(&ctx, &id, true).await {
                log::warn!("scheduled job execution failed; job_id={id} code={}", e.code)
            }
        }));
    }
    Ok(())
}

pub fn spawn_scheduler(ctx: Arc<AppState>) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(POLL_INTERVAL);
        let mut git = None::<tokio::task::JoinHandle<()>>;
        loop {
            tokio::select! {
                _ = ctx.db.close_event() => break,
                _ = tick.tick() => {}
            }
            if let Err(e) = scan(&ctx).await {
                log::warn!("scheduled job scan failed; code={}", e.code)
            }
            if git.as_ref().is_none_or(|t| t.is_finished()) {
                let ctx = ctx.clone();
                git = Some(tokio::spawn(async move {
                    if let Err(e) = gitops::poll(&ctx).await {
                        log::warn!("GitOPS polling failed; code={}", e.code)
                    }
                }));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn queued_job_is_discarded_when_edited_disabled_or_deleted() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [7; 32]).await?);
        let env = crate::features::environments::create_environment(
            &ctx,
            serde_json::from_str(r#"{"name":"test","connection":{"kind":"local"}}"#)?,
        )
        .await?;
        let job = create_scheduled_job(
            &ctx,
            CreateScheduledJobInput {
                name: "Cleanup".into(),
                environment_id: Some(env.id.clone()),
                job_type: "activity_cleanup".into(),
                interval_secs: 3600,
                config_json: "{}".into(),
                enabled: true,
            },
        )
        .await?;
        sqlx::query("UPDATE scheduled_jobs SET next_run_at=NULL,job_type='docker_prune'")
            .execute(&ctx.db)
            .await?;
        let rebuilding = ctx.runtime.container_pruning.get(&env.id).read_owned().await;
        assert!(run(&ctx, &job.id, true).await?.is_none());
        assert_eq!(
            repository::due(&ctx.db).await?.as_slice(),
            std::slice::from_ref(&job.id)
        );
        drop(rebuilding);
        sqlx::query("UPDATE scheduled_jobs SET job_type='activity_cleanup'")
            .execute(&ctx.db)
            .await?;
        for sql in [
            "UPDATE scheduled_jobs SET environment_id=NULL",
            "UPDATE scheduled_jobs SET enabled=0",
            "DELETE FROM scheduled_jobs",
        ] {
            sqlx::query("UPDATE scheduled_jobs SET enabled=1,environment_id=?")
                .bind(&env.id)
                .execute(&ctx.db)
                .await?;
            let queued = repository::load(&ctx.db, &job.id).await?.unwrap();
            let guard = ctx.runtime.scheduler_environments.acquire(&env.id).await;
            let run = run_queued(&ctx, &queued, true);
            tokio::pin!(run);
            assert!(futures_util::poll!(&mut run).is_pending());
            sqlx::query(sql).execute(&ctx.db).await?;
            drop(guard);
            assert!(run.await?.is_none());
        }
        assert!(
            !db::activity::list(&ctx.db, None, 10)
                .await?
                .iter()
                .any(|record| record.action == "run")
        );
        Ok(())
    }

    #[tokio::test]
    async fn cleanup_runs_only_when_due_and_records_its_actor() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = Arc::new(AppState::for_test(dir.path(), [7; 32]).await?);
        let job = create_scheduled_job(
            &ctx,
            CreateScheduledJobInput {
                name: "Cleanup".into(),
                environment_id: None,
                job_type: "activity_cleanup".into(),
                interval_secs: 3600,
                config_json: "{}".into(),
                enabled: true,
            },
        )
        .await?;
        assert!(run(&ctx, &job.id, true).await?.is_none());
        let active = ctx.runtime.active_jobs.begin(job.id.clone()).unwrap();
        assert!(list_scheduled_jobs(&ctx).await?[0].running);
        drop(active);
        sqlx::query("UPDATE scheduled_jobs SET next_run_at='2099-01-01T00:00:00.000Z'")
            .execute(&ctx.db)
            .await?;
        let manual = run_scheduled_job_now(&ctx, &job.id).await?;
        assert_eq!(manual.next_run_at.as_deref(), Some("2099-01-01T00:00:00.000Z"));
        assert!(!list_scheduled_jobs(&ctx).await?[0].running);
        sqlx::query("UPDATE activity_logs SET created_at = datetime('now','-60 days')")
            .execute(&ctx.db)
            .await?;
        sqlx::query("UPDATE scheduled_jobs SET next_run_at=NULL,last_status=NULL")
            .execute(&ctx.db)
            .await?;
        scan(&ctx).await?;
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let row = list_scheduled_jobs(&ctx).await?.pop().unwrap();
                if let Some(status) = row.last_status {
                    assert_eq!(status, "ok");
                    assert!(row.next_run_at.is_some());
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            AppResult::Ok(())
        })
        .await
        .expect("cleanup did not run")?;
        let logs = db::activity::list(&ctx.db, None, 10).await?;
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].actor, "scheduler");
        assert_eq!(logs[0].action, "run");
        Ok(())
    }
}
