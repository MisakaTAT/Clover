mod bindings;
pub(crate) mod commands;
mod repositories;
pub(crate) mod types;
pub use repositories::{
    create_git_repository, delete_git_repository, list_git_repositories, test_git_repository, update_git_repository,
};

use super::{
    activity,
    stacks::{self, compose, config},
};
use crate::{AppError, AppResult, AppState, db, features::gitops::types::*, features::stacks::types::*};
fn invalid() -> AppError {
    AppError::validation("gitops.invalid")
}
fn bad_path() -> AppError {
    AppError::validation("gitops.path_invalid")
}
fn validate_branch(branch: &str) -> AppResult<()> {
    if !git2::Branch::name_is_valid(branch).unwrap_or(false) {
        return Err(invalid());
    }
    Ok(())
}

fn validate(input: &UpdateGitStackBindingInput) -> AppResult<()> {
    validate_branch(&input.branch)?;
    if input.auto_sync_interval_secs == Some(0) {
        return Err(invalid());
    }
    for path in [Some(&input.compose_path), input.env_path.as_ref()]
        .into_iter()
        .flatten()
    {
        if path.contains(['\\', ':'])
            || path.chars().any(char::is_control)
            || path
                .split('/')
                .any(|part| matches!(part, "" | "." | "..") || part.eq_ignore_ascii_case(".git"))
        {
            return Err(bad_path());
        }
    }
    Ok(())
}

pub async fn list_git_stack_bindings(ctx: &AppState, env_id: &str) -> AppResult<Vec<GitStackEntry>> {
    bindings::list(&ctx.db, env_id).await
}

pub async fn get_git_stack_binding(ctx: &AppState, stack_id: &str) -> AppResult<GitStackBinding> {
    bindings::get(&ctx.db, stack_id).await
}

pub async fn binding_in_environment(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<GitStackBinding> {
    stacks::load(ctx, env_id, stack_id).await?;
    get_git_stack_binding(ctx, stack_id).await
}

pub async fn update_git_stack_binding(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    input: UpdateGitStackBindingInput,
) -> AppResult<GitStackBinding> {
    let result = async {
        validate(&input)?;
        let _guard = ctx.runtime.deployments.acquire(env_id).await;
        binding_in_environment(ctx, env_id, stack_id).await?;
        bindings::update(&ctx.db, stack_id, input).await?;
        get_git_stack_binding(ctx, stack_id).await
    }
    .await;
    activity::audit(
        ctx,
        Some(env_id),
        "stack",
        Some(stack_id),
        "git_binding_update",
        &result,
    )
    .await;
    result
}

// Only track the names of keys owned by the repository. Values (including
// explicit overrides) stay in stacks.env_enc and never enter public metadata.
fn merge_env(text: Option<&str>, mut overrides: Vec<StackEnvVar>) -> AppResult<(Vec<StackEnvVar>, String)> {
    let mut imported = config::parse_env(text.unwrap_or_default())?;
    imported.retain(|v| !overrides.iter().any(|o| o.key == v.key));
    let keys: Vec<_> = imported.iter().map(|v| &v.key).collect();
    let meta = serde_json::json!({"git_env_keys":keys}).to_string();
    overrides.extend(imported);
    Ok((overrides, meta))
}

pub async fn create_git_stack(ctx: &AppState, env_id: &str, input: CreateGitStackInput) -> AppResult<StackSummary> {
    let result = create(ctx, env_id, input).await;
    activity::audit(
        ctx,
        Some(env_id),
        "stack",
        result.as_ref().ok().map(|s| s.id.as_str()),
        "git_create",
        &result,
    )
    .await;
    result
}

async fn create(ctx: &AppState, env_id: &str, input: CreateGitStackInput) -> AppResult<StackSummary> {
    config::validate_name(&input.name)?;
    let source = UpdateGitStackBindingInput {
        branch: input.branch,
        compose_path: input.compose_path,
        env_path: input.env_path,
        auto_sync_interval_secs: input.auto_sync_interval_secs,
    };
    let snapshot = repositories::fetch(ctx, &input.repository_id, source.clone()).await?;
    let (env_vars, meta) = merge_env(snapshot.env.as_deref(), input.env_vars)?;
    let create = CreateStackInput {
        name: input.name,
        working_dir: input.working_dir,
        compose_file: None,
        compose_yaml: snapshot.yaml,
        env_vars,
    };
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let (mut row, backup) = stacks::prepare(ctx, env_id, host, &create, StackSourceType::Git).await?;
    row.source_meta_json = Some(meta);
    let insert: AppResult<()> = async {
        let mut tx = ctx.db.begin().await?;
        db::stacks::insert(&mut *tx, &row).await?;
        bindings::insert(
            &mut tx,
            &row,
            &input.repository_id,
            source,
            &snapshot.commit,
            input.deploy_now,
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    .await;
    if let Err(e) = insert {
        backup.restore(host).await;
        return Err(e);
    }
    if input.deploy_now {
        let deploy = compose::run(ctx, &env, &row, compose::Action::Up).await;
        let status = if deploy.is_ok() { "deployed" } else { "deploy_failed" };
        let baseline = deploy.is_ok().then_some(snapshot.commit.as_str());
        bindings::record_sync(&ctx.db, &row.id, baseline, status, deploy.as_ref().err()).await?;
        deploy?;
    }
    stacks::current_summary(ctx, &row).await
}

pub async fn sync_git_stack(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    force_redeploy: bool,
) -> AppResult<GitSyncResult> {
    let result = sync(ctx, env_id, stack_id, force_redeploy).await;
    if let Err(e) = &result {
        super::notifications::dispatch_alert(
            ctx,
            "git_sync_failed",
            "Git sync failed",
            &format!("{stack_id} · {}", e.code),
            Some(env_id),
            "error",
        );
    }
    activity::audit(
        ctx,
        Some(env_id),
        "stack",
        Some(stack_id),
        if force_redeploy { "git_redeploy" } else { "git_sync" },
        &result,
    )
    .await;
    result
}

async fn sync(ctx: &AppState, env_id: &str, id: &str, force: bool) -> AppResult<GitSyncResult> {
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let env = match ctx.environment_context(env_id).await {
        Ok(env) => env,
        Err(e) => {
            binding_in_environment(ctx, env_id, id).await?;
            bindings::record_sync(&ctx.db, id, None, "error", Some(&e)).await?;
            return Err(e);
        }
    };
    let mut row = stacks::load(ctx, env_id, id).await?;
    let binding = get_git_stack_binding(ctx, id).await?;
    let mut failure = "error";
    let result = async {
        let source = UpdateGitStackBindingInput {
            branch: binding.branch,
            compose_path: binding.compose_path,
            env_path: binding.env_path,
            auto_sync_interval_secs: binding.auto_sync_interval_secs,
        };
        let snapshot = repositories::fetch(ctx, &binding.repository_id, source).await?;
        let current = config::decode(ctx, row.env_enc.as_deref())?;
        let keys: Vec<String> =
            serde_json::from_str::<serde_json::Value>(row.source_meta_json.as_deref().unwrap_or("{}"))?
                .get("git_env_keys")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
        let overrides = current.iter().filter(|v| !keys.contains(&v.key)).cloned().collect();
        let (vars, meta) = merge_env(snapshot.env.as_deref(), overrides)?;
        let changed = binding.last_commit_sha.as_deref() != Some(&snapshot.commit)
            || row.compose_yaml != snapshot.yaml
            || vars != current;
        let retry = matches!(binding.last_sync_status.as_deref(), Some("deploy_failed" | "deploying"));
        let op_id = if changed || force || retry {
            row.source_meta_json = Some(meta);
            failure = "deploy_failed";
            stacks::save_config(ctx, &env, &mut row, snapshot.yaml, &vars, true).await?;
            bindings::record_sync(&ctx.db, id, None, "deploying", None).await?;
            Some(compose::deploy_checked_config(ctx, &env, &row, force).await?)
        } else {
            None
        };
        let status = if op_id.is_some() { "deployed" } else { "unchanged" };
        let synced_at = bindings::record_sync(&ctx.db, id, Some(&snapshot.commit), status, None).await?;
        Ok(GitSyncResult {
            stack_id: id.to_owned(),
            changed,
            previous_commit: binding.last_commit_sha,
            current_commit: snapshot.commit,
            deployed: op_id.is_some(),
            op_id,
            synced_at,
        })
    }
    .await;
    if let Err(e) = &result {
        bindings::record_sync(&ctx.db, id, None, failure, Some(e)).await?;
    }
    result
}

pub(super) async fn poll(ctx: &AppState) -> AppResult<()> {
    let due = bindings::due(&ctx.db).await?;
    for (env, id) in due {
        let _ = activity::with_actor("gitops".into(), sync_git_stack(ctx, &env, &id, false)).await;
    }
    Ok(())
}
