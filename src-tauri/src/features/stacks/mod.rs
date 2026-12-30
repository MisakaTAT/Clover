pub(crate) mod commands;
pub(crate) mod compose;
pub(crate) mod config;
pub(crate) mod deployment;
mod projects;
pub(crate) mod types;

pub use compose::{detect_compose_cli, get_stack_logs, start_stack_log_stream, stop_stack_log_stream};
pub(crate) use projects::{current_summary, resolve, unified_stack_count};
pub use projects::{get_stack_detail, list_stacks};

use crate::{
    AppError, AppResult, AppState,
    db::{
        self,
        stacks::{self, Stack},
    },
    features::stacks::types::*,
    transport::{EnvironmentContext, HostExecutor},
};
use base64::Engine;
use sha2::{Digest, Sha256};
use uuid::Uuid;

const DEFAULT_FILE: &str = "docker-compose.yml";
pub(crate) const COMPOSE_FILES: &[&str] = &["compose.yaml", "compose.yml", "docker-compose.yaml", DEFAULT_FILE];

pub(crate) struct ResolvedStack {
    pub(crate) row: Stack,
    pub(crate) registered: bool,
}

fn missing() -> AppError {
    AppError::not_found("stack.not_found")
}

pub(crate) async fn load(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<Stack> {
    stacks::find(&ctx.db, env_id, stack_id).await?.ok_or_else(missing)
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

fn new_row(env_id: &str, input: &CreateStackInput, dir: String, source: StackSourceType) -> AppResult<Stack> {
    let file = input.compose_file.as_deref().unwrap_or(DEFAULT_FILE);
    config::validate_file(file)?;
    config::services(&input.compose_yaml)?;
    config::validate_env(&input.env_vars)?;
    let now = db::now();
    Ok(Stack {
        id: Uuid::new_v4().to_string(),
        environment_id: env_id.into(),
        name: input.name.clone(),
        source_type: source.as_str().into(),
        working_dir: dir,
        compose_file: file.into(),
        secret_keys_json: config::secret_keys_json(&input.env_vars),
        source_meta_json: None,
        created_at: now.clone(),
        updated_at: now,
    })
}

async fn read_optional(host: &dyn HostExecutor, path: &str) -> AppResult<Option<Vec<u8>>> {
    if host.file_exists(path).await? {
        host.read_file(path).await.map(Some)
    } else {
        Ok(None)
    }
}

struct ConfigFile {
    path: String,
    bytes: Option<Vec<u8>>,
}

pub(super) struct ConfigFiles {
    compose: ConfigFile,
    env: ConfigFile,
}

impl ConfigFiles {
    pub(super) async fn read(host: &dyn HostExecutor, row: &Stack) -> AppResult<Self> {
        let compose = format!("{}/{}", row.working_dir, row.compose_file);
        let env = format!("{}/.env", row.working_dir);
        let (yaml, vars) = tokio::try_join!(read_optional(host, &compose), read_optional(host, &env))?;
        Ok(Self {
            compose: ConfigFile {
                path: compose,
                bytes: yaml,
            },
            env: ConfigFile { path: env, bytes: vars },
        })
    }

    // Length-prefix raw bytes so comments, line endings and missing vs empty files all matter.
    pub(super) fn version(&self, revision: u32) -> String {
        let mut hash = Sha256::new();
        hash.update(revision.to_be_bytes());
        for file in [&self.compose, &self.env] {
            hash.update((file.path.len() as u64).to_be_bytes());
            hash.update(file.path.as_bytes());
            hash.update([u8::from(file.bytes.is_some())]);
            if let Some(bytes) = &file.bytes {
                hash.update((bytes.len() as u64).to_be_bytes());
                hash.update(bytes);
            }
        }
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hash.finalize())
    }

    pub(super) fn decode(self) -> AppResult<(String, Vec<StackEnvVar>)> {
        let yaml = String::from_utf8(self.compose.bytes.unwrap_or_default())
            .map_err(|_| AppError::validation("stack.compose_yaml_invalid"))?;
        let env = parse_env_disk(self.env.bytes.as_deref().unwrap_or_default())?;
        Ok((yaml, env))
    }
}

struct BackupFile {
    original: ConfigFile,
    written: Option<Vec<u8>>,
}

impl BackupFile {
    async fn restore(self, host: &dyn HostExecutor) -> AppResult<()> {
        let path = &self.original.path;
        if let Some(written) = self.written {
            let current = read_optional(host, path).await?;
            if current == self.original.bytes {
                return Ok(());
            }
            if current != Some(written) {
                return Err(AppError::conflict("stack.config_conflict"));
            }
        }
        match self.original.bytes {
            Some(bytes) => host.write_file(path, &bytes).await,
            None => match host.remove_file(path).await {
                Err(_) if matches!(host.file_exists(path).await, Ok(false)) => Ok(()),
                result => result,
            },
        }
    }
}

pub(crate) struct ConfigBackup(Vec<BackupFile>);

impl ConfigBackup {
    pub(crate) fn track_new_file(&mut self, path: String) {
        self.0.push(BackupFile {
            original: ConfigFile { path, bytes: None },
            written: None,
        });
    }

    pub(crate) async fn rollback(self, host: &dyn HostExecutor, cause: AppError) -> AppError {
        let mut failure = None;
        for file in self.0.into_iter().rev() {
            let path = file.original.path.clone();
            if let Err(e) = file.restore(host).await {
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
    yaml: &str,
    vars: &[StackEnvVar],
    expected_version: Option<(&str, u32)>,
) -> AppResult<ConfigBackup> {
    let files = ConfigFiles::read(host, row).await?;
    if let Some((expected, revision)) = expected_version {
        if files.version(revision) != expected {
            return Err(AppError::conflict("stack.config_conflict"));
        }
    } else {
        if files.compose.bytes.is_some() {
            return Err(AppError::conflict("stack.files_exist")
                .param("working_dir", &row.working_dir)
                .param("compose_file", &row.compose_file));
        }
        if files.env.bytes.is_some() {
            return Err(AppError::conflict("stack.env_file_exists").param("working_dir", &row.working_dir));
        }
    }
    // An existing Git binding can outlive its working directory.
    let missing_files = files.compose.bytes.is_none() && files.env.bytes.is_none();
    if missing_files {
        host.mkdir_all(&row.working_dir).await?;
    }
    let mut backup = ConfigBackup(Vec::new());
    let env = config::env_file(vars);
    for (original, bytes) in [(files.compose, yaml.as_bytes()), (files.env, env.as_bytes())] {
        if original.bytes.as_deref() == Some(bytes) {
            continue;
        }
        // A second writer can change .env while Compose YAML is being uploaded.
        if !backup.0.is_empty() || missing_files {
            match read_optional(host, &original.path).await {
                Ok(current) if current == original.bytes => {}
                Ok(_) => return Err(backup.rollback(host, AppError::conflict("stack.config_conflict")).await),
                Err(error) => return Err(backup.rollback(host, error).await),
            }
        }
        let result = host.write_file(&original.path, bytes).await;
        backup.0.push(BackupFile {
            original,
            written: Some(bytes.to_vec()),
        });
        if let Err(error) = result {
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
    let row = new_row(env_id, input, dir, source)?;
    check_available(ctx, env_id, &row.name, &row.working_dir).await?;
    deployment::check()?;
    let backup = write_config(host, &row, &input.compose_yaml, &input.env_vars, None).await?;
    Ok((row, backup))
}

pub(crate) async fn ensure_registered(
    ctx: &AppState,
    env: &EnvironmentContext,
    resolved: &mut ResolvedStack,
    vars_for_secrets: Option<&[StackEnvVar]>,
) -> AppResult<()> {
    if resolved.registered {
        return Ok(());
    }
    let host = env.executor.as_ref();
    let home = host.home_dir().await?;
    if resolved.row.working_dir.trim().is_empty() {
        return Err(AppError::validation("stack.working_dir_invalid"));
    }
    let dir = config::working_dir(&home, Some(&resolved.row.working_dir), &resolved.row.name)?;
    let file = if !resolved.row.compose_file.is_empty() {
        config::validate_file(&resolved.row.compose_file)?;
        resolved.row.compose_file.clone()
    } else {
        let (_, scan) = host.directory_scan().await?;
        scan.first_file(&dir, COMPOSE_FILES)
            .await?
            .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?
    };
    let now = db::now();
    let secret_keys_json = vars_for_secrets
        .map(config::secret_keys_json)
        .unwrap_or_else(|| "[]".into());
    let row = Stack {
        id: Uuid::new_v4().to_string(),
        environment_id: resolved.row.environment_id.clone(),
        name: resolved.row.name.clone(),
        source_type: StackSourceType::Local.as_str().into(),
        working_dir: dir,
        compose_file: file,
        secret_keys_json,
        source_meta_json: None,
        created_at: now.clone(),
        updated_at: now,
    };
    stacks::insert(&ctx.db, &row).await?;
    resolved.row = row;
    resolved.registered = true;
    Ok(())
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
    let (row, backup) = prepare(ctx, env_id, host, &input, StackSourceType::Local).await?;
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

    super::activity::audit(
        ctx,
        Some(env_id),
        "stack",
        Some(result.as_ref().map_or(stack_id, |d| d.summary.id.as_str())),
        "update",
        &result,
    )
    .await;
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
    let mut resolved = resolve(ctx, env_id, stack_id).await?;
    save_config(ctx, &env, &mut resolved, &input, false).await?;
    projects::detail(ctx, resolved).await
}

pub(crate) async fn save_config(
    ctx: &AppState,
    env: &EnvironmentContext,
    resolved: &mut ResolvedStack,
    input: &UpdateStackInput,
    deploy: bool,
) -> AppResult<ConfigBackup> {
    let host = env.executor.as_ref();
    let yaml = &input.compose_yaml;
    let vars = &input.env_vars;
    config::services(yaml)?;
    config::validate_env(vars)?;
    if !resolved.registered {
        // Validate working_dir and compose_file before writing disk so we never create partial DB rows on invalid writes.
        if resolved.row.working_dir.trim().is_empty() {
            return Err(AppError::validation("stack.working_dir_invalid"));
        }
        if resolved.row.compose_file.is_empty() {
            let (_, scan) = host.directory_scan().await?;
            resolved.row.compose_file = scan
                .first_file(&resolved.row.working_dir, COMPOSE_FILES)
                .await?
                .unwrap_or_else(|| DEFAULT_FILE.to_owned());
        }
    }
    config::validate_file(&resolved.row.compose_file)?;
    let revision = ctx.runtime.connection_revision(&resolved.row.environment_id);
    let backup = write_config(
        host,
        &resolved.row,
        yaml,
        vars,
        Some((&input.expected_version, revision)),
    )
    .await?;
    if deploy
        && let Err(error) = compose::check_config(env, &resolved.row)
            .await
            .and_then(|_| deployment::check())
    {
        return Err(backup.rollback(host, error).await);
    }
    if resolved.registered {
        resolved.row.secret_keys_json = config::secret_keys_json(vars);
        resolved.row.updated_at = db::now();
        match stacks::update(&ctx.db, &resolved.row).await {
            Ok(true) => Ok(backup),
            result => Err(backup.rollback(host, result.err().unwrap_or_else(missing)).await),
        }
    } else if let Err(error) = ensure_registered(ctx, env, resolved, Some(vars)).await {
        Err(backup.rollback(host, error).await)
    } else {
        Ok(backup)
    }
}

pub async fn delete_stack(ctx: &AppState, env_id: &str, stack_id: &str, opts: DeleteStackOptions) -> AppResult<()> {
    let result = delete_stack_inner(ctx, env_id, stack_id, opts).await;

    super::activity::audit(ctx, Some(env_id), "stack", Some(stack_id), "delete", &result).await;
    result
}

async fn delete_stack_inner(ctx: &AppState, env_id: &str, stack_id: &str, opts: DeleteStackOptions) -> AppResult<()> {
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let resolved = resolve(ctx, env_id, stack_id).await?;
    if opts.down_first || opts.remove_files {
        cleanup_stack(ctx, &resolved.row, opts).await?;
    }
    if resolved.registered && !stacks::delete(&ctx.db, &resolved.row.id).await? {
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

fn normalize_browse_dir(home: &str, raw: Option<&str>) -> AppResult<String> {
    let home = home.replace('\\', "/");
    let home = home.trim_end_matches('/');
    let trimmed = raw.map(str::trim).unwrap_or("");
    if trimmed.is_empty() || trimmed == "~" {
        return Ok(if home.is_empty() { "/".into() } else { home.into() });
    }
    let expanded = if let Some(rest) = trimmed.strip_prefix("~/") {
        format!("{home}/{rest}")
    } else {
        trimmed.replace('\\', "/")
    };
    if expanded.chars().any(char::is_control) {
        return Err(AppError::validation("stack.working_dir_invalid"));
    }
    let normalized = if expanded == "/" {
        "/".to_owned()
    } else {
        expanded.trim_end_matches('/').to_owned()
    };
    let absolute = normalized.starts_with('/') || (cfg!(windows) && normalized.as_bytes().get(1..3) == Some(b":/"));
    if !absolute
        || normalized.starts_with("//")
        || normalized
            .split('/')
            .skip(1)
            .any(|part| matches!(part, "" | "." | ".."))
    {
        return Err(AppError::validation("stack.working_dir_invalid"));
    }
    Ok(normalized)
}

fn parent_dir(path: &str) -> Option<String> {
    if path == "/" || (cfg!(windows) && path.len() <= 3 && path.ends_with(":/")) {
        return None;
    }
    let idx = path.rfind('/')?;
    if idx == 0 {
        Some("/".into())
    } else {
        Some(path[..idx].into())
    }
}

pub async fn list_host_dirs(ctx: &AppState, env_id: &str, path: Option<String>) -> AppResult<HostDirListing> {
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let (home_raw, scan) = host.directory_scan().await?;
    let home = {
        let h = home_raw.replace('\\', "/");
        let h = h.trim_end_matches('/');
        if h.is_empty() { "/".to_owned() } else { h.to_owned() }
    };
    let mut target = normalize_browse_dir(&home, path.as_deref()).unwrap_or_else(|_| home.clone());
    // If the prefilled path doesn't exist yet, walk up to the nearest existing ancestor (or home).
    let mut exists = host.dir_exists(&target).await.unwrap_or(false);
    while !exists {
        let Some(parent) = parent_dir(&target) else {
            break;
        };
        target = parent;
        exists = host.dir_exists(&target).await.unwrap_or(false);
    }
    if !exists {
        target = home.clone();
    }
    let mut entries: Vec<HostDirEntry> = scan
        .list_entries(&target)
        .await?
        .into_iter()
        .map(|(name, is_dir)| HostDirEntry { name, is_dir })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.starts_with('.').cmp(&b.name.starts_with('.')))
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    let compose_file = COMPOSE_FILES
        .iter()
        .find(|&&candidate| entries.iter().any(|entry| !entry.is_dir && entry.name == candidate))
        .map(|&s| s.to_owned());
    let selectable = config::working_dir(&home, Some(&target), "stack").is_ok();
    let parent = parent_dir(&target);
    Ok(HostDirListing {
        path: target,
        parent,
        home,
        compose_file,
        selectable,
        entries,
    })
}

pub async fn preview_host_dir(
    ctx: &AppState,
    env_id: &str,
    working_dir: String,
    compose_file: Option<String>,
) -> AppResult<HostDirPreview> {
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let (home, scan) = host.directory_scan().await?;
    let inferred_name = working_dir
        .replace('\\', "/")
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("stack")
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                c
            } else {
                '-'
            }
        })
        .collect::<String>();
    let project_name = inferred_name.trim_matches(['-', '_']).to_owned();
    let dir = config::working_dir(
        &home,
        Some(&working_dir),
        if project_name.is_empty() {
            "stack"
        } else {
            &project_name
        },
    )?;
    let file = match compose_file.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(file) => {
            config::validate_file(file)?;
            if !host.file_exists(&format!("{dir}/{file}")).await? {
                return Err(AppError::not_found("stack.compose_file_missing"));
            }
            file.to_owned()
        }
        None => scan
            .first_file(&dir, COMPOSE_FILES)
            .await?
            .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?,
    };
    drop(scan);
    let compose_yaml = read_yaml_disk(host, &format!("{dir}/{file}")).await?;
    let services = config::services(&compose_yaml)?;
    let env_vars = read_env_disk(host, &dir).await.unwrap_or_default();
    Ok(HostDirPreview {
        project_name,
        working_dir: dir,
        compose_file: file,
        compose_yaml,
        services,
        env_count: env_vars.len() as u32,
    })
}

pub async fn register_stack_dir(ctx: &AppState, env_id: &str, input: RegisterStackDirInput) -> AppResult<StackDetail> {
    let result = register_stack_dir_inner(ctx, env_id, input).await;

    super::activity::audit(
        ctx,
        Some(env_id),
        "stack",
        result.as_ref().ok().map(|s| s.summary.id.as_str()),
        "register",
        &result,
    )
    .await;
    result
}

async fn register_stack_dir_inner(
    ctx: &AppState,
    env_id: &str,
    input: RegisterStackDirInput,
) -> AppResult<StackDetail> {
    config::validate_name(&input.project_name)?;
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let (home, scan) = host.directory_scan().await?;
    let dir = config::working_dir(&home, Some(&input.working_dir), &input.project_name)?;
    check_available(ctx, env_id, &input.project_name, &dir).await?;
    let file = match input.compose_file.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(file) => {
            config::validate_file(file)?;
            if !host.file_exists(&format!("{dir}/{file}")).await? {
                return Err(AppError::not_found("stack.compose_file_missing"));
            }
            file.to_owned()
        }
        None => scan
            .first_file(&dir, COMPOSE_FILES)
            .await?
            .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?,
    };
    drop(scan);
    let compose_yaml = read_yaml_disk(host, &format!("{dir}/{file}")).await?;
    let mut env_vars = read_env_disk(host, &dir).await?;
    config::apply_secret_flags(&mut env_vars, None);
    let create = CreateStackInput {
        name: input.project_name,
        compose_file: Some(file),
        compose_yaml,
        env_vars,
        working_dir: None,
    };
    let row = new_row(env_id, &create, dir, StackSourceType::Local)?;
    stacks::insert(&ctx.db, &row).await?;
    projects::detail(ctx, ResolvedStack { row, registered: true }).await
}

pub async fn validate_stack_config(
    ctx: &AppState,
    env_id: &str,
    input: ValidateStackConfigInput,
) -> AppResult<StackConfigValidation> {
    let mut result = config::validate_static(&input.compose_yaml, &input.env_vars);
    if !input.run_cli || !result.valid {
        return Ok(result);
    }
    let env = ctx.environment_context(env_id).await?;
    if let Err(err) = compose::validate_yaml_with_cli(
        &env,
        &input.compose_yaml,
        &input.env_vars,
        input.stack_id.as_deref(),
        ctx,
        env_id,
    )
    .await
    {
        result.valid = false;
        result.issues.push(StackConfigIssue {
            severity: "error".into(),
            target: if err.code == "stack.unset_variables" {
                "env".into()
            } else {
                "compose".into()
            },
            code: err.code.replace('.', "_"),
            message: err.detail.unwrap_or(err.code),
            line: None,
        });
    }
    Ok(result)
}

pub(crate) async fn read_yaml_disk(host: &dyn HostExecutor, path: &str) -> AppResult<String> {
    String::from_utf8(host.read_file(path).await?).map_err(|_| AppError::validation("stack.compose_yaml_invalid"))
}

pub(crate) async fn read_env_disk(host: &dyn HostExecutor, dir: &str) -> AppResult<Vec<StackEnvVar>> {
    let bytes = read_optional(host, &format!("{dir}/.env")).await?;
    parse_env_disk(bytes.as_deref().unwrap_or_default())
}

fn parse_env_disk(bytes: &[u8]) -> AppResult<Vec<StackEnvVar>> {
    let text = std::str::from_utf8(bytes).map_err(|_| AppError::validation("stack.env_invalid"))?;
    let vars = config::parse_env(text)?;
    config::validate_env(&vars)?;
    Ok(vars)
}

#[cfg(test)]
mod tests;
