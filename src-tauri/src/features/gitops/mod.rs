mod bindings;
pub(crate) mod commands;
mod repositories;
pub(crate) mod types;
pub(super) use repositories::validate_backup_repository;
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
fn invalid_commit() -> AppError {
    AppError::validation("gitops.commit_invalid")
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
    activity::audited(
        ctx,
        Some(env_id),
        "stack",
        Some(stack_id),
        "git_binding_update",
        async {
            validate(&input)?;
            let _guard = ctx.runtime.deployments.acquire(env_id).await;
            binding_in_environment(ctx, env_id, stack_id).await?;
            bindings::update(&ctx.db, stack_id, input).await?;
            get_git_stack_binding(ctx, stack_id).await
        },
    )
    .await
}

// Only track the names of keys owned by the repository. Local overrides live directly
// in the host's .env file (Disk-First) and are preserved on sync by excluding git_env_keys.
fn merge_env(text: Option<&str>, mut overrides: Vec<StackEnvVar>) -> AppResult<(Vec<StackEnvVar>, String)> {
    let mut imported = config::parse_env(text.unwrap_or_default())?;
    imported.retain(|v| !overrides.iter().any(|o| o.key == v.key));
    let keys: Vec<_> = imported.iter().map(|v| &v.key).collect();
    let meta = serde_json::json!({"git_env_keys":keys}).to_string();
    overrides.extend(imported);
    Ok((overrides, meta))
}

fn git_env_keys(row: &db::stacks::Stack) -> AppResult<Vec<String>> {
    Ok(
        serde_json::from_str::<serde_json::Value>(row.source_meta_json.as_deref().unwrap_or("{}"))?
            .get("git_env_keys")
            .cloned()
            .map(serde_json::from_value)
            .transpose()?
            .unwrap_or_default(),
    )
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
    let snapshot = repositories::fetch(ctx, &input.repository_id, source.clone(), None).await?;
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
            &snapshot.commit.sha,
            input.deploy_now,
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    .await;
    if let Err(e) = insert {
        return Err(backup.rollback(host, e).await);
    }
    if input.deploy_now {
        let deploy = compose::run(ctx, &env, &row, compose::Action::Up).await;
        let status = if deploy.is_ok() { "deployed" } else { "deploy_failed" };
        let baseline = deploy.is_ok().then_some(snapshot.commit.sha.as_str());
        bindings::record_sync(&ctx.db, &row.id, baseline, status, deploy.as_ref().err(), false).await?;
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
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    sync_head(ctx, env_id, stack_id, force_redeploy).await
}

async fn sync_head(ctx: &AppState, env_id: &str, stack_id: &str, force_redeploy: bool) -> AppResult<GitSyncResult> {
    let result = activity::audited(
        ctx,
        Some(env_id),
        "stack",
        Some(stack_id),
        if force_redeploy { "git_redeploy" } else { "git_sync" },
        sync_locked(ctx, env_id, stack_id, force_redeploy, None, false),
    )
    .await;
    if let Err(e) = &result {
        let name = stacks::load(ctx, env_id, stack_id).await.ok().map(|stack| stack.name);
        super::notifications::dispatch_alert(
            ctx,
            "git_sync_failed",
            "Git sync failed",
            super::notifications::AlertBody::Failure {
                name,
                failure: e.clone().into(),
            },
            Some(env_id),
            "error",
        );
    }
    result
}

pub async fn detach_git_stack_binding(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<()> {
    activity::audited(
        ctx,
        Some(env_id),
        "stack",
        Some(stack_id),
        "git_binding_detach",
        async {
            let _guard = ctx.runtime.deployments.acquire(env_id).await;
            bindings::detach(&ctx.db, env_id, stack_id).await
        },
    )
    .await
}

pub async fn list_git_stack_commits(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    limit: Option<u32>,
) -> AppResult<Vec<GitCommitSummary>> {
    let binding = binding_in_environment(ctx, env_id, stack_id).await?;
    repositories::history(ctx, binding, limit.unwrap_or(30).clamp(1, 100)).await
}

pub async fn rollback_git_stack(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    commit_sha: &str,
    pause_auto_sync: Option<bool>,
) -> AppResult<GitSyncResult> {
    activity::audited(ctx, Some(env_id), "stack", Some(stack_id), "git_rollback", async {
        if commit_sha.len() != 40 || !commit_sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(invalid_commit());
        }
        let oid = git2::Oid::from_str(commit_sha).map_err(|_| invalid_commit())?;
        let _guard = ctx.runtime.deployments.acquire(env_id).await;
        sync_locked(ctx, env_id, stack_id, true, Some(oid), pause_auto_sync.unwrap_or(true)).await
    })
    .await
}

struct SyncPlan {
    snapshot: repositories::Snapshot,
    local_yaml: String,
    expected_version: String,
    vars: Vec<StackEnvVar>,
    meta: String,
    changed: bool,
    env_changed: bool,
}

fn normalized_yaml(yaml: &str) -> String {
    let mut normalized = yaml.replace("\r\n", "\n");
    normalized.truncate(normalized.trim_end_matches('\n').len());
    normalized
}

async fn plan(
    ctx: &AppState,
    row: &db::stacks::Stack,
    binding: &GitStackBinding,
    target: Option<git2::Oid>,
) -> AppResult<SyncPlan> {
    let source = UpdateGitStackBindingInput {
        branch: binding.branch.clone(),
        compose_path: binding.compose_path.clone(),
        env_path: binding.env_path.clone(),
        auto_sync_interval_secs: binding.auto_sync_interval_secs,
    };
    let snapshot = repositories::fetch(ctx, &binding.repository_id, source, target).await?;
    let env = ctx.environment_context(&row.environment_id).await?;
    let host = env.executor.as_ref();
    let files = stacks::ConfigFiles::read(host, row).await?;
    let expected_version = files.version(ctx.runtime.connection_revision(&row.environment_id));
    let (local_yaml, mut local_env) = files.decode()?;
    config::apply_secret_flags(&mut local_env, Some(&row.secret_keys_json));
    let keys = git_env_keys(row)?;
    let overrides: Vec<StackEnvVar> = local_env.iter().filter(|v| !keys.contains(&v.key)).cloned().collect();
    let (vars, meta) = merge_env(snapshot.env.as_deref(), overrides)?;
    let env_changed = config::env_file(&vars) != config::env_file(&local_env);
    let changed = binding.last_commit_sha.as_deref() != Some(&snapshot.commit.sha)
        || normalized_yaml(&local_yaml) != normalized_yaml(&snapshot.yaml)
        || env_changed;
    Ok(SyncPlan {
        snapshot,
        local_yaml,
        expected_version,
        vars,
        meta,
        changed,
        env_changed,
    })
}

pub async fn preview_git_stack_sync(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<GitSyncPreview> {
    let row = stacks::load(ctx, env_id, stack_id).await?;
    let binding = get_git_stack_binding(ctx, stack_id).await?;
    let SyncPlan {
        snapshot,
        local_yaml,
        changed,
        env_changed,
        ..
    } = plan(ctx, &row, &binding, None).await?;
    Ok(GitSyncPreview {
        current_commit: binding.last_commit_sha,
        remote_commit: snapshot.commit.sha,
        commit_message: snapshot.commit.message,
        commit_author: snapshot.commit.author,
        commit_time: snapshot.commit.committed_at,
        has_changes: changed,
        local_compose_yaml: normalized_yaml(&local_yaml),
        remote_compose_yaml: normalized_yaml(&snapshot.yaml),
        env_changed,
    })
}

async fn sync_locked(
    ctx: &AppState,
    env_id: &str,
    id: &str,
    force: bool,
    target: Option<git2::Oid>,
    pause_auto_sync: bool,
) -> AppResult<GitSyncResult> {
    let row = stacks::load(ctx, env_id, id).await?;
    let binding = get_git_stack_binding(ctx, id).await?;
    let plan = match plan(ctx, &row, &binding, target).await {
        Ok(plan) => plan,
        Err(error) => {
            if target.is_none() {
                bindings::record_sync(&ctx.db, id, None, "error", Some(&error), false).await?;
            }
            return Err(error);
        }
    };
    let retry = matches!(binding.last_sync_status.as_deref(), Some("deploy_failed" | "deploying"));
    let changed = plan.changed;
    let current_commit = plan.snapshot.commit.sha.clone();
    let (op_id, synced_at) = if changed || force || retry {
        let (op, time) = apply_snapshot(ctx, &row, plan, force, pause_auto_sync).await?;
        (Some(op), time)
    } else {
        let time = bindings::record_sync(&ctx.db, id, Some(&current_commit), "unchanged", None, false).await?;
        (None, time)
    };
    Ok(GitSyncResult {
        stack_id: id.to_owned(),
        changed,
        previous_commit: binding.last_commit_sha,
        current_commit,
        deployed: op_id.is_some(),
        op_id,
        synced_at,
    })
}

async fn apply_snapshot(
    ctx: &AppState,
    original: &db::stacks::Stack,
    plan: SyncPlan,
    force: bool,
    pause_auto_sync: bool,
) -> AppResult<(String, String)> {
    let id = &original.id;
    let mut resolved = stacks::ResolvedStack {
        row: original.clone(),
        registered: true,
    };
    resolved.row.source_meta_json = Some(plan.meta);
    let mut failure = "sync_failed";
    let result = async {
        let env = ctx.environment_context(&resolved.row.environment_id).await?;
        let input = UpdateStackInput {
            expected_version: plan.expected_version,
            compose_yaml: plan.snapshot.yaml,
            env_vars: plan.vars,
        };
        let backup = stacks::save_config(ctx, &env, &mut resolved, &input, true).await?;
        let deploy = async {
            bindings::record_sync(&ctx.db, id, None, "deploying", None, false).await?;
            failure = "deploy_failed";
            let op = compose::deploy_checked_config(ctx, &env, &resolved.row, force).await?;
            failure = "sync_failed";
            let synced_at = bindings::record_sync(
                &ctx.db,
                id,
                Some(&plan.snapshot.commit.sha),
                "deployed",
                None,
                pause_auto_sync,
            )
            .await?;
            Ok((op, synced_at))
        }
        .await;
        if let Err(error) = deploy {
            let error = backup.rollback(env.executor.as_ref(), error).await;
            if !db::stacks::update(&ctx.db, original).await? {
                return Err(AppError::not_found("stack.not_found"));
            }
            return Err(error);
        }
        deploy
    }
    .await;
    if let Err(error) = &result {
        bindings::record_sync(&ctx.db, id, None, failure, Some(error), false).await?;
    }
    result
}

async fn poll_stack(ctx: &AppState, env_id: &str, id: &str) -> AppResult<()> {
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    // A queued poll may have been selected before a rollback paused this binding.
    if get_git_stack_binding(ctx, id).await?.auto_sync_interval_secs.is_some() {
        sync_head(ctx, env_id, id, false).await?;
    }
    Ok(())
}

const SYNC_CONCURRENCY: usize = 4;

pub(super) async fn poll(ctx: &AppState) -> AppResult<()> {
    use futures_util::{StreamExt, stream};
    let due = bindings::due(&ctx.db).await?;
    stream::iter(due)
        .for_each_concurrent(SYNC_CONCURRENCY, |(env, id)| async move {
            let _ = activity::with_actor("gitops".into(), poll_stack(ctx, &env, &id)).await;
        })
        .await;
    Ok(())
}

// Runs against the bare origin, worktree and recording host in the stack integration test.
#[cfg(test)]
pub(crate) async fn verify_history(ctx: &AppState, env_id: &str, id: &str, second: &str, third: &str) -> AppResult<()> {
    let history = list_git_stack_commits(ctx, env_id, id, Some(2)).await?;
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].sha, third);
    assert_eq!(history[1].sha, second);
    assert_eq!(history[1].short_sha, &second[..8]);
    assert_eq!(history[1].author, "test");
    assert_eq!(history[1].message, "two");
    assert_eq!(list_git_stack_commits(ctx, env_id, id, Some(0)).await?.len(), 1);
    let original = stacks::load(ctx, env_id, id).await?;
    let dir = std::path::Path::new(&original.working_dir);
    let orig_yaml = tokio::fs::read_to_string(dir.join(&original.compose_file)).await?;
    tokio::fs::write(
        dir.join(&original.compose_file),
        format!("{}\r\n", orig_yaml.replace('\n', "\r\n")),
    )
    .await?;
    {
        let _guard = ctx.runtime.deployments.acquire(env_id).await;
        let preview = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            preview_git_stack_sync(ctx, env_id, id),
        )
        .await
        .expect("preview should not acquire a deployment lock")?;
        assert!(!preview.has_changes);
        assert_eq!(preview.local_compose_yaml, preview.remote_compose_yaml);
    }
    tokio::fs::write(dir.join(&original.compose_file), &orig_yaml).await?;
    for invalid in [&second[..8], &"z".repeat(40), &"0".repeat(40)] {
        assert_eq!(
            rollback_git_stack(ctx, env_id, id, invalid, None)
                .await
                .unwrap_err()
                .code,
            "gitops.commit_invalid"
        );
    }
    let source = get_git_stack_binding(ctx, id).await?;
    let blob = {
        let cache = ctx.data_dir.join("gitops_cache").join(&source.repository_id);
        let repo = git2::Repository::open_bare(cache).unwrap();
        let commit = repo.find_commit(git2::Oid::from_str(third).unwrap()).unwrap();
        let tree = commit.tree().unwrap();
        tree.get_name(&source.compose_path).unwrap().id().to_string()
    };
    assert_eq!(
        rollback_git_stack(ctx, env_id, id, &blob, None).await.unwrap_err().code,
        "gitops.commit_invalid"
    );
    assert_eq!(source, get_git_stack_binding(ctx, id).await?);
    update_git_stack_binding(
        ctx,
        env_id,
        id,
        UpdateGitStackBindingInput {
            branch: source.branch,
            compose_path: source.compose_path,
            env_path: Some(".env".into()),
            auto_sync_interval_secs: source.auto_sync_interval_secs,
        },
    )
    .await?;
    let dir = std::path::Path::new(&original.working_dir);
    let host_env = "# local comment\nPORT=443";
    tokio::fs::write(dir.join(".env"), host_env).await?;
    for (name, failure) in [("unset", "sync_failed"), ("fails-up", "deploy_failed")] {
        let mut before = original.clone();
        before.name = name.into();
        db::stacks::update(&ctx.db, &before).await?;
        assert!(rollback_git_stack(ctx, env_id, id, second, None).await.is_err());
        let binding = get_git_stack_binding(ctx, id).await?;
        assert_eq!(binding.last_sync_status.as_deref(), Some(failure));
        assert_eq!(binding.last_commit_sha.as_deref(), Some(third));
        assert_eq!(binding.auto_sync_interval_secs, Some(60));
        assert_eq!(before, stacks::load(ctx, env_id, id).await?);
        assert_eq!(tokio::fs::read_to_string(dir.join(".env")).await?, host_env);
        assert_eq!(
            tokio::fs::read_to_string(dir.join(&before.compose_file)).await?,
            orig_yaml
        );
    }
    db::stacks::update(&ctx.db, &original).await?;
    rollback_git_stack(ctx, env_id, id, second, Some(false)).await?;
    assert_eq!(get_git_stack_binding(ctx, id).await?.auto_sync_interval_secs, Some(60));
    // Verify a local .env edit made directly on host disk is preserved across Git sync (Disk-First).
    tokio::fs::write(dir.join(".env"), "HOST_MANUAL=kept\nPORT=443\nTAG=two").await?;
    sync_git_stack(ctx, env_id, id, false).await?;
    assert_eq!(
        tokio::fs::read_to_string(dir.join(".env")).await?,
        "HOST_MANUAL=kept\nPORT=443\nTAG=three"
    );
    tokio::fs::write(dir.join(".env"), "PORT=443\nTAG=three").await?;
    let rolled = rollback_git_stack(ctx, env_id, id, second, None).await?;
    assert!(rolled.changed && rolled.deployed);
    assert_eq!(rolled.current_commit, second);
    let row = stacks::load(ctx, env_id, id).await?;
    let dir = std::path::Path::new(&row.working_dir);
    let source = get_git_stack_binding(ctx, id).await?;
    assert_eq!(source.last_commit_sha.as_deref(), Some(second));
    assert_eq!(source.auto_sync_interval_secs, None);
    poll_stack(ctx, env_id, id).await?;
    let preview = preview_git_stack_sync(ctx, env_id, id).await?;
    assert!(preview.has_changes && preview.env_changed);
    assert_eq!(preview.current_commit.as_deref(), Some(second));
    assert_eq!(preview.remote_commit, third);
    assert_eq!(preview.commit_message, "three");
    assert!(preview.local_compose_yaml.contains("nginx:two"));
    assert!(preview.remote_compose_yaml.contains("nginx:three"));
    assert_eq!(row, stacks::load(ctx, env_id, id).await?);
    assert_eq!(source, get_git_stack_binding(ctx, id).await?);
    assert!(detach_git_stack_binding(ctx, "other", id).await.is_err());
    assert_eq!(source, get_git_stack_binding(ctx, id).await?);
    sqlx::query("CREATE TRIGGER fail_detach BEFORE DELETE ON git_stack_bindings BEGIN SELECT RAISE(ABORT,'test'); END")
        .execute(&ctx.db)
        .await?;
    assert!(detach_git_stack_binding(ctx, env_id, id).await.is_err());
    assert_eq!(row, stacks::load(ctx, env_id, id).await?);
    assert_eq!(source, get_git_stack_binding(ctx, id).await?);
    sqlx::query("DROP TRIGGER fail_detach").execute(&ctx.db).await?;
    detach_git_stack_binding(ctx, env_id, id).await?;
    assert!(get_git_stack_binding(ctx, id).await.is_err());
    let manual = stacks::load(ctx, env_id, id).await?;
    assert_eq!(manual.source_type, "local");
    assert!(manual.source_meta_json.is_none());
    assert_eq!(tokio::fs::read_to_string(dir.join(".env")).await?, "PORT=443\nTAG=two");
    assert!(
        tokio::fs::read_to_string(dir.join(&row.compose_file))
            .await?
            .contains("nginx:two")
    );
    let audit = db::activity::list(&ctx.db, Some(env_id), 10).await?;
    for action in ["git_rollback", "git_binding_detach"] {
        assert!(audit.iter().any(|entry| entry.action == action && entry.status == "ok"));
    }
    Ok(())
}
