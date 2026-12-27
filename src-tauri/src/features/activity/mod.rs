pub(crate) mod commands;
pub(crate) mod types;
use crate::{
    AppResult, AppState,
    db::{
        self,
        activity::{self, ActivityLog},
    },
    features::activity::types::*,
};

tokio::task_local! { static ACTOR: String; }

/// Scope the actor to this request. Background operations must capture it before spawning.
pub fn with_actor<F: Future>(actor: String, task: F) -> impl Future<Output = F::Output> {
    ACTOR.scope(actor, task)
}

pub(crate) fn actor() -> String {
    ACTOR.try_with(Clone::clone).unwrap_or_else(|_| "local".into())
}

pub(super) fn batch_status(successes: usize, failures: usize, skipped: usize) -> &'static str {
    match (successes, failures, skipped) {
        (0, 0, 1..) => "skipped",
        (_, 0, _) => "ok",
        (0, _, _) => "error",
        _ => "partial",
    }
}

pub(super) fn result_status<T>(result: &AppResult<T>) -> &'static str {
    match result {
        Ok(_) => "ok",
        Err(err) if matches!(err.code.as_str(), "image.task_cancelled" | "stack.cancelled") => "cancelled",
        Err(_) => "error",
    }
}

pub(super) async fn record(
    ctx: &AppState,
    env: Option<&str>,
    resource: &str,
    id: Option<&str>,
    action: &str,
    ok: bool,
    detail: Option<String>,
) {
    record_status(ctx, env, resource, id, action, if ok { "ok" } else { "error" }, detail).await;
}

pub(super) async fn record_status(
    ctx: &AppState,
    env: Option<&str>,
    resource: &str,
    id: Option<&str>,
    action: &str,
    status: &str,
    detail: Option<String>,
) {
    let row = ActivityLog {
        id: 0,
        environment_id: env.map(str::to_owned),
        actor: actor(),
        resource_type: resource.into(),
        resource_id: id.map(str::to_owned),
        action: action.into(),
        status: status.into(),
        detail,
        created_at: db::now(),
    };
    if let Err(error) = activity::insert(&ctx.db, &row).await {
        log::warn!(
            "activity audit record could not be saved; environment_id={} resource={} action={} code={}",
            env.unwrap_or("none"),
            resource,
            action,
            error.code
        );
    }
}

/// Store only the stable error code. Raw error details can contain secrets.
pub(super) async fn audit<T>(
    ctx: &AppState,
    env: Option<&str>,
    resource: &str,
    id: Option<&str>,
    action: &str,
    result: &AppResult<T>,
) {
    record_status(
        ctx,
        env,
        resource,
        id,
        action,
        result_status(result),
        result.as_ref().err().map(|e| e.code.clone()),
    )
    .await;
}

pub enum AuditAction<'a> {
    Named(&'a str),
    NetworkChange { name: &'a str, container_id: &'a str },
}

impl<'a> From<&'a str> for AuditAction<'a> {
    fn from(name: &'a str) -> Self {
        Self::Named(name)
    }
}

pub async fn audited<'a, T, F>(
    ctx: &AppState,
    env: Option<&str>,
    resource: &str,
    id: Option<&str>,
    action: impl Into<AuditAction<'a>>,
    work: F,
) -> AppResult<T>
where
    F: Future<Output = AppResult<T>>,
{
    let result = work.await;
    match action.into() {
        AuditAction::Named(name) => audit(ctx, env, resource, id, name, &result).await,
        AuditAction::NetworkChange { name, container_id } => {
            let detail = serde_json::json!({"container_id":container_id,"error":result.as_ref().err().map(|e|&e.code)});
            record(ctx, env, resource, id, name, result.is_ok(), Some(detail.to_string())).await;
        }
    }
    result
}

pub async fn list_activity_logs(ctx: &AppState, query: ActivityLogQuery) -> AppResult<ActivityLogPage> {
    activity::page(&ctx.db, query).await
}

pub async fn clear_activity_logs(ctx: &AppState, older_than_days: Option<u32>) -> AppResult<u64> {
    activity::clear(&ctx.db, older_than_days, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn filters_count_and_page_in_stable_order() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [4; 32]).await?;
        for (env, resource, id, ok) in [
            ("a", "stack", "first", false),
            ("b", "stack", "b", false),
            ("a", "image", "img", false),
            ("a", "stack", "ok", true),
            ("a", "stack", "last", false),
        ] {
            with_actor(
                "Alice".into(),
                record(&ctx, Some(env), resource, Some(id), "create", ok, None),
            )
            .await;
        }
        let query = || ActivityLogQuery {
            environment_id: Some("a".into()),
            resource_type: Some("stack".into()),
            status: Some("error".into()),
            search: Some("aLiCe".into()),
            limit: Some(1),
            offset: None,
            ..Default::default()
        };
        let page = list_activity_logs(&ctx, query()).await?;
        assert_eq!((page.total, page.items.len()), (2, 1));
        assert_eq!(page.items[0].resource_id.as_deref(), Some("last"));
        let next = list_activity_logs(
            &ctx,
            ActivityLogQuery {
                offset: Some(1),
                ..query()
            },
        )
        .await?;
        assert_eq!(next.items[0].resource_id.as_deref(), Some("first"));
        for (actions, resources) in [(vec!["create".into()], vec![]), (vec![], vec!["stack".into()])] {
            let localized = list_activity_logs(
                &ctx,
                ActivityLogQuery {
                    search: Some("创建应用栈".into()),
                    matching_actions: actions,
                    matching_resources: resources,
                    ..query()
                },
            )
            .await?;
            assert_eq!((localized.total, localized.items.len()), (2, 1));
        }
        assert_eq!(
            list_activity_logs(
                &ctx,
                ActivityLogQuery {
                    search: Some("%".into()),
                    ..query()
                }
            )
            .await?
            .total,
            0
        );
        sqlx::query("UPDATE activity_logs SET created_at='2020-01-01' WHERE resource_id='last'")
            .execute(&ctx.db)
            .await?;
        assert_eq!(clear_activity_logs(&ctx, Some(30)).await?, 1);
        assert_eq!(clear_activity_logs(&ctx, None).await?, 4);
        Ok(())
    }

    #[tokio::test]
    async fn unavailable_audit_storage_does_not_break_writes() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [4; 32]).await?;
        sqlx::query("DROP TABLE activity_logs").execute(&ctx.db).await?;
        let env = crate::features::environments::create_environment(
            &ctx,
            serde_json::from_str(r#"{"name":"test","connection":{"kind":"local"}}"#)?,
        )
        .await?;
        crate::features::environments::delete_environment(&ctx, &env.id).await
    }
}
