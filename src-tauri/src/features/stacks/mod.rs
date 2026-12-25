pub(crate) mod commands;
pub(crate) mod compose;
pub(crate) mod config;
pub(crate) mod deployment;
mod projects;
pub(crate) mod types;

pub use compose::{detect_compose_cli, get_stack_logs, start_stack_log_stream, stop_stack_log_stream};
pub(crate) use projects::current_summary;
pub use projects::{discover_external_stacks, get_stack_detail, list_stacks};

use crate::{
    AppError, AppResult, AppState,
    db::{
        self,
        stacks::{self, Stack},
    },
    features::stacks::types::*,
    transport::{EnvironmentContext, HostExecutor},
};
use uuid::Uuid;

const DEFAULT_FILE: &str = "docker-compose.yml";

fn missing() -> AppError {
    AppError::not_found("stack.not_found")
}

pub(crate) async fn load(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<Stack> {
    stacks::get(&ctx.db, stack_id)
        .await?
        .filter(|row| row.environment_id == env_id)
        .ok_or_else(missing)
}

async fn check_available(ctx: &AppState, env_id: &str, name: &str, dir: &str) -> AppResult<()> {
    if let Some(row) = stacks::list(&ctx.db, env_id)
        .await?
        .into_iter()
        .find(|row| row.name == name || row.working_dir == dir)
    {
        return Err(AppError::conflict("stack.already_exists").param("stack_id", row.id));
    }
    Ok(())
}

fn new_row(
    ctx: &AppState,
    env_id: &str,
    input: &CreateStackInput,
    dir: String,
    source: StackSourceType,
) -> AppResult<Stack> {
    let file = input.compose_file.as_deref().unwrap_or(DEFAULT_FILE);
    config::validate_file(file)?;
    config::services(&input.compose_yaml)?;
    let now = db::now();
    Ok(Stack {
        id: Uuid::new_v4().to_string(),
        environment_id: env_id.into(),
        name: input.name.clone(),
        source_type: source.as_str().into(),
        working_dir: dir,
        compose_file: file.into(),
        compose_yaml: input.compose_yaml.clone(),
        env_enc: Some(config::encode(ctx, &input.env_vars)?),
        source_meta_json: None,
        status: "unknown".into(),
        created_at: now.clone(),
        updated_at: now,
    })
}

// Preserve the actual host bytes, including comments in an adopted .env.
// Roll back only the two files touched here, never a pre-existing directory.
pub(crate) struct ConfigBackup(Vec<(String, Option<Vec<u8>>)>);

impl ConfigBackup {
    pub(crate) fn track_new_file(&mut self, path: String) {
        self.0.push((path, None));
    }

    pub(crate) async fn rollback(self, host: &dyn HostExecutor, cause: AppError) -> AppError {
        let mut failure = None;
        for (path, bytes) in self.0.into_iter().rev() {
            let result = match bytes {
                Some(bytes) => host.write_file(&path, &bytes).await,
                None => match host.remove_file(&path).await {
                    Err(_) if matches!(host.file_exists(&path).await, Ok(false)) => Ok(()),
                    result => result,
                },
            };
            if let Err(e) = result {
                log::warn!("stack configuration rollback failed: {}", e.code);
                failure.get_or_insert((path, e));
            }
        }
        if let Some((path, error)) = failure {
            return AppError::unavailable("stack.rollback_failed")
                .param("path", path)
                .with_detail(format!("{cause}\n{error}"));
        }
        cause
    }
}

async fn write_config(
    host: &dyn HostExecutor,
    row: &Stack,
    vars: &[StackEnvVar],
    create: bool,
) -> AppResult<ConfigBackup> {
    let paths = [
        format!("{}/{}", row.working_dir, row.compose_file),
        format!("{}/.env", row.working_dir),
    ];
    let mut backup = ConfigBackup(Vec::new());
    for path in paths {
        let original = if host.file_exists(&path).await? {
            if create {
                if path.ends_with("/.env") {
                    return Err(AppError::conflict("stack.env_file_exists").param("working_dir", &row.working_dir));
                }
                return Err(AppError::conflict("stack.files_exist")
                    .param("working_dir", &row.working_dir)
                    .param("compose_file", &row.compose_file));
            }
            Some(host.read_file(&path).await?)
        } else {
            None
        };
        backup.0.push((path, original));
    }
    host.mkdir_all(&row.working_dir).await?;
    let env = config::env_file(vars);
    for (i, bytes) in [row.compose_yaml.as_bytes(), env.as_bytes()].into_iter().enumerate() {
        if let Err(error) = host.write_file(&backup.0[i].0, bytes).await {
            backup.0.truncate(i + 1);
            return Err(backup.rollback(host, error).await);
        }
    }
    Ok(backup)
}

// Callers hold the environment write lock across the availability check,
// filesystem changes and registration. No SQLite write lock spans host I/O.
pub(crate) async fn prepare(
    ctx: &AppState,
    env_id: &str,
    host: &dyn HostExecutor,
    input: &CreateStackInput,
    source: StackSourceType,
) -> AppResult<(Stack, ConfigBackup)> {
    config::validate_name(&input.name)?;
    let dir = config::working_dir(&host.home_dir().await?, input.working_dir.as_deref(), &input.name)?;
    let row = new_row(ctx, env_id, input, dir, source)?;
    check_available(ctx, env_id, &row.name, &row.working_dir).await?;
    deployment::check()?;
    let backup = write_config(host, &row, &input.env_vars, true).await?;
    Ok((row, backup))
}

pub async fn create_stack(ctx: &AppState, env_id: &str, input: CreateStackInput) -> AppResult<StackSummary> {
    let result = create_stack_inner(ctx, env_id, input).await;

    super::activity::audit(
        ctx,
        Some(env_id),
        "stack",
        result.as_ref().ok().map(|s| s.id.as_str()),
        "create",
        &result,
    )
    .await;
    result
}

async fn create_stack_inner(ctx: &AppState, env_id: &str, input: CreateStackInput) -> AppResult<StackSummary> {
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let row = create_locked(ctx, env_id, input).await?;
    current_summary(ctx, &row).await
}

async fn create_locked(ctx: &AppState, env_id: &str, input: CreateStackInput) -> AppResult<Stack> {
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let (row, backup) = prepare(ctx, env_id, host, &input, StackSourceType::Manual).await?;
    if let Err(error) = async {
        deployment::check()?;
        stacks::insert(&ctx.db, &row).await
    }
    .await
    {
        return Err(backup.rollback(host, error).await);
    }
    Ok(row)
}

pub async fn update_stack(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    input: UpdateStackInput,
) -> AppResult<StackDetail> {
    let result = update_stack_inner(ctx, env_id, stack_id, input).await;

    super::activity::audit(ctx, Some(env_id), "stack", Some(stack_id), "update", &result).await;
    result
}

async fn update_stack_inner(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    input: UpdateStackInput,
) -> AppResult<StackDetail> {
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let env = ctx.environment_context(env_id).await?;
    let mut row = load(ctx, env_id, stack_id).await?;
    save_config(ctx, &env, &mut row, input.compose_yaml, &input.env_vars, false).await?;
    projects::detail(ctx, row).await
}

pub(crate) async fn save_config(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &mut Stack,
    yaml: String,
    vars: &[StackEnvVar],
    deploy: bool,
) -> AppResult<()> {
    let host = env.executor.as_ref();
    config::validate_file(&row.compose_file)?;
    config::services(&yaml)?;
    row.compose_yaml = yaml;
    row.env_enc = Some(config::encode(ctx, vars)?);
    row.updated_at = db::now();
    let backup = write_config(host, row, vars, false).await?;
    if deploy && let Err(error) = compose::check_config(env, row).await.and_then(|_| deployment::check()) {
        return Err(backup.rollback(host, error).await);
    }
    match stacks::update(&ctx.db, row).await {
        Ok(true) => {}
        result => {
            return Err(backup.rollback(host, result.err().unwrap_or_else(missing)).await);
        }
    }
    Ok(())
}

pub async fn delete_stack(ctx: &AppState, env_id: &str, stack_id: &str, opts: DeleteStackOptions) -> AppResult<()> {
    let result = delete_stack_inner(ctx, env_id, stack_id, opts).await;

    super::activity::audit(ctx, Some(env_id), "stack", Some(stack_id), "delete", &result).await;
    result
}

async fn delete_stack_inner(ctx: &AppState, env_id: &str, stack_id: &str, opts: DeleteStackOptions) -> AppResult<()> {
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let row = load(ctx, env_id, stack_id).await?;
    if opts.down_first || opts.remove_files {
        cleanup_stack(ctx, &row, opts).await?;
    }
    if !stacks::delete(&ctx.db, stack_id).await? {
        return Err(missing());
    }
    Ok(())
}

async fn cleanup_stack(ctx: &AppState, row: &Stack, opts: DeleteStackOptions) -> AppResult<()> {
    let env = ctx.environment_context(&row.environment_id).await?;
    let host = env.executor.as_ref();
    config::validate_file(&row.compose_file)?;
    if opts.remove_files {
        let dir = config::working_dir(&host.home_dir().await?, Some(&row.working_dir), &row.name)?;
        if dir != row.working_dir
            || stacks::list(&ctx.db, &row.environment_id)
                .await?
                .iter()
                .any(|other| other.id != row.id && other.working_dir.starts_with(&format!("{dir}/")))
        {
            return Err(AppError::validation("stack.working_dir_invalid"));
        }
    }
    if !host
        .file_exists(&format!("{}/{}", row.working_dir, row.compose_file))
        .await?
    {
        // A partial removal can leave unrelated files behind. Only a missing directory
        // satisfies file cleanup, and it cannot confirm that Compose down ran.
        if !opts.down_first && !host.dir_exists(&row.working_dir).await? {
            return Ok(());
        }
        return Err(AppError::not_found("stack.compose_file_missing"));
    }
    if opts.down_first {
        compose::run(ctx, &env, row, compose::Action::Down(opts.remove_volumes)).await?;
    }
    if opts.remove_files {
        host.remove_dir_all(&row.working_dir).await?;
    }
    Ok(())
}

pub async fn adopt_stack(ctx: &AppState, env_id: &str, input: AdoptStackInput) -> AppResult<StackDetail> {
    let result = adopt_stack_inner(ctx, env_id, input).await;

    super::activity::audit(
        ctx,
        Some(env_id),
        "stack",
        result.as_ref().ok().map(|s| s.summary.id.as_str()),
        "adopt",
        &result,
    )
    .await;
    result
}

const COMPOSE_FILES: &[&str] = &["compose.yaml", "compose.yml", "docker-compose.yaml", DEFAULT_FILE];

async fn adopt_stack_inner(ctx: &AppState, env_id: &str, input: AdoptStackInput) -> AppResult<StackDetail> {
    config::validate_name(&input.project_name)?;
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let (home, scan) = host.directory_scan().await?;
    let dir = config::working_dir(&home, Some(&input.working_dir), &input.project_name)?;
    check_available(ctx, env_id, &input.project_name, &dir).await?;
    let file = match input.compose_file {
        Some(file) => {
            config::validate_file(&file)?;
            if !host.file_exists(&format!("{dir}/{file}")).await? {
                return Err(AppError::not_found("stack.compose_file_missing"));
            }
            file
        }
        None => scan
            .first_file(&dir, COMPOSE_FILES)
            .await?
            .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?,
    };
    drop(scan);
    let compose_yaml = read_yaml(host, &format!("{dir}/{file}")).await?;
    let env_vars = read_env(host, &dir).await?;
    let input = CreateStackInput {
        name: input.project_name,
        compose_file: Some(file),
        compose_yaml,
        env_vars,
        working_dir: None,
    };
    let row = new_row(ctx, env_id, &input, dir, StackSourceType::Adopted)?;
    stacks::insert(&ctx.db, &row).await?;
    projects::detail(ctx, row).await
}

async fn read_yaml(host: &dyn HostExecutor, path: &str) -> AppResult<String> {
    String::from_utf8(host.read_file(path).await?).map_err(|_| AppError::validation("stack.compose_yaml_invalid"))
}

async fn read_env(host: &dyn HostExecutor, dir: &str) -> AppResult<Vec<StackEnvVar>> {
    let env_path = format!("{dir}/.env");
    if host.file_exists(&env_path).await? {
        let text = String::from_utf8(host.read_file(&env_path).await?)
            .map_err(|_| AppError::validation("stack.env_invalid"))?;
        let vars = config::parse_env(&text)?;
        config::validate_env(&vars)?;
        Ok(vars)
    } else {
        Ok(Vec::new())
    }
}

struct DiskSnapshot {
    row: Stack,
    compose_yaml: Option<String>,
    // A broken .env must not hide Compose changes, but must prevent a reload.
    env_vars: AppResult<Vec<StackEnvVar>>,
}

async fn disk_snapshot(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<DiskSnapshot> {
    let row = load(ctx, env_id, stack_id).await?;
    if !matches!(row.source_type.as_str(), "manual" | "adopted") {
        return Err(AppError::validation("stack.source_invalid"));
    }
    config::validate_file(&row.compose_file)?;
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let path = format!("{}/{}", row.working_dir, row.compose_file);
    let compose_yaml = if host.file_exists(&path).await? {
        Some(read_yaml(host, &path).await?)
    } else {
        None
    };
    let env_vars = read_env(host, &row.working_dir).await;
    Ok(DiskSnapshot {
        row,
        compose_yaml,
        env_vars,
    })
}

pub async fn check_stack_drift(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<StackDriftInfo> {
    let disk = disk_snapshot(ctx, env_id, stack_id).await?;
    let saved = config::decode(ctx, disk.row.env_enc.as_deref())?;
    Ok(StackDriftInfo {
        compose_exists: disk.compose_yaml.is_some(),
        compose_drifted: disk.compose_yaml.as_ref().is_none_or(|yaml| {
            yaml.replace("\r\n", "\n").trim_end_matches('\n')
                != disk.row.compose_yaml.replace("\r\n", "\n").trim_end_matches('\n')
        }),
        // The host file has no secret flags or stable key order.
        env_drifted: !disk
            .env_vars
            .is_ok_and(|vars| config::env_file(&vars) == config::env_file(&saved)),
    })
}

pub async fn reload_stack_from_disk(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<StackDetail> {
    let result = async {
        let _guard = ctx.runtime.deployments.acquire(env_id).await;
        let DiskSnapshot {
            mut row,
            compose_yaml,
            env_vars,
        } = disk_snapshot(ctx, env_id, stack_id).await?;
        row.compose_yaml = compose_yaml.ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?;
        config::services(&row.compose_yaml)?;
        let mut vars = env_vars?;
        let saved = config::decode(ctx, row.env_enc.as_deref())?;
        for var in &mut vars {
            if let Some(previous) = saved.iter().find(|old| old.key == var.key) {
                var.secret = previous.secret;
            }
        }
        row.env_enc = Some(config::encode(ctx, &vars)?);
        row.updated_at = db::now();
        if !stacks::update(&ctx.db, &row).await? {
            return Err(missing());
        }
        Ok(row)
    }
    .await;
    super::activity::audit(ctx, Some(env_id), "stack", Some(stack_id), "reload_from_disk", &result).await;
    projects::detail(ctx, result?).await
}

#[cfg(test)]
mod tests;
