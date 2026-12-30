use super::deployment;
use super::{config, read_env_disk, read_yaml_disk, resolve};
use crate::events::{DeploymentFrame as Frame, StackLogChunk};
use crate::{
    AppError, AppResult, AppState,
    db::stacks::Stack,
    features::activity,
    features::stacks::types::{ComposeCliInfo, StackEnvVar, UpdateStackInput},
    transport::{EnvironmentContext, HostExecutor},
};
use uuid::Uuid;

async fn probe(host: &dyn HostExecutor) -> AppResult<ComposeCliInfo> {
    for binary in ["docker compose", "docker-compose"] {
        let output = host.exec_docker_script(&format!("{binary} version")).await?;
        if output.exit_code == 0 {
            let version = output
                .stdout
                .split_whitespace()
                .chain(output.stderr.split_whitespace())
                .map(|s| s.trim_end_matches(',').trim_start_matches('v'))
                .find(|s| s.starts_with(|c: char| c.is_ascii_digit()) && s.contains('.'))
                .map(str::to_owned);
            return Ok(ComposeCliInfo {
                binary: binary.into(),
                version,
            });
        }
    }
    Err(AppError::unavailable("stack.compose_cli_missing"))
}

pub(crate) async fn cli(env: &EnvironmentContext) -> AppResult<&ComposeCliInfo> {
    env.compose_cli.get_or_try_init(|| probe(env.executor.as_ref())).await
}

pub async fn detect_compose_cli(ctx: &AppState, env_id: &str) -> AppResult<ComposeCliInfo> {
    let env = ctx.environment_context(env_id).await?;
    cli(&env).await.cloned()
}

pub(crate) enum Action {
    Up,
    BuildUp,
    ForceUp,
    Down(bool),
    Restart,
    PullRedeploy,
    ApplyLocal,
    Build { no_cache: bool },
    Scale { replicas: u32 },
    Logs { tail: u32, timestamps: bool },
}

fn validate_service(yaml: &str, service: Option<&str>) -> AppResult<()> {
    if let Some(name) = service
        && (!config::service_name(name) || !config::services(yaml)?.iter().any(|s| s == name))
    {
        return Err(AppError::validation("stack.service_invalid"));
    }
    Ok(())
}

fn supports_pull_flag(cli: &ComposeCliInfo) -> bool {
    cli.version
        .as_deref()
        .map(|version| version.trim_start_matches('v'))
        .and_then(|version| version.split('.').next())
        .and_then(|major| major.parse::<u64>().ok())
        .map(|major| major >= 2)
        .unwrap_or(cli.binary == "docker compose")
}

impl Action {
    fn name(&self) -> &'static str {
        match self {
            Self::Up | Self::ApplyLocal => "up",
            Self::BuildUp => "build_up",
            Self::ForceUp => "force_up",
            Self::Down(_) => "down",
            Self::Restart => "restart",
            Self::PullRedeploy => "pull_redeploy",
            Self::Build { .. } => "build",
            Self::Scale { .. } => "scale",
            Self::Logs { .. } => "logs",
        }
    }

    fn commands(&self, service: Option<&str>, supports_pull: bool) -> AppResult<Vec<Vec<String>>> {
        // A targeted up must leave unrelated services and orphans alone.
        let up = || {
            let scope = if service.is_some() {
                "--no-deps"
            } else {
                "--remove-orphans"
            };
            vec!["up".into(), "-d".into(), scope.into()]
        };
        let mut commands = match self {
            Self::Up => vec![up()],
            Self::ApplyLocal => {
                let mut args = up();
                if supports_pull {
                    args.extend(["--pull".into(), "never".into()]);
                }
                args.push("--no-build".into());
                vec![args]
            }
            Self::ForceUp | Self::BuildUp => {
                let mut args = up();
                args.push(
                    if matches!(self, Self::ForceUp) {
                        "--force-recreate"
                    } else {
                        "--build"
                    }
                    .into(),
                );
                vec![args]
            }
            Self::Down(false) => vec![vec!["down".into()]],
            Self::Down(true) => vec![vec!["down".into(), "-v".into()]],
            Self::Restart => vec![vec!["restart".into()]],
            Self::PullRedeploy => vec![vec!["pull".into()], up()],
            Self::Build { no_cache } => {
                let mut args = vec!["build".into()];
                if *no_cache {
                    args.push("--no-cache".into());
                }
                vec![args]
            }
            Self::Scale { replicas } => {
                let name = service.ok_or_else(|| AppError::validation("stack.service_invalid"))?;
                if *replicas > 50 {
                    return Err(AppError::validation("stack.replicas_invalid"));
                }
                let mut args = up();
                args.extend(["--scale".into(), format!("{name}={replicas}")]);
                vec![args]
            }
            Self::Logs { tail, timestamps } => vec![log_args(*tail, *timestamps, false)],
        };
        if let Some(name) = service {
            for command in &mut commands {
                command.push(name.into());
            }
        }
        Ok(commands)
    }
}

fn log_args(tail: u32, timestamps: bool, follow: bool) -> Vec<String> {
    let mut args = vec!["logs".into()];
    if follow {
        args.push("--follow".into());
    }
    args.extend(["--tail".into(), tail.min(10_000).to_string()]);
    if timestamps {
        args.push("--timestamps".into());
    }
    args
}

fn project_args<'a>(binary: &'a str, row: &'a Stack) -> Vec<&'a str> {
    let mut argv: Vec<_> = binary.split_ascii_whitespace().collect();
    argv.extend(["-p", &row.name, "-f", &row.compose_file]);
    argv
}

pub(super) async fn check_config(env: &EnvironmentContext, row: &Stack) -> AppResult<()> {
    // Resolve interpolation, env_file and relative paths exactly as up will, without printing secrets.
    let mut argv = project_args(&cli(env).await?.binary, row);
    argv.extend(["config", "--quiet"]);
    let result = env
        .executor
        .exec_docker(
            &row.working_dir,
            env.docker_host.as_deref(),
            &argv,
            deployment::stop_receiver(),
            Box::new(|_| {}),
        )
        .await?;
    // Both Compose versions warn but exit successfully when substituting an unset variable with "".
    let missing = result
        .stderr
        .lines()
        .filter(|line| {
            (line.contains("variable is not set") && line.contains("blank string"))
                || (line.contains("required variable ") && line.contains(" is missing a value"))
        })
        .collect::<Vec<_>>();
    if !missing.is_empty() {
        return Err(AppError::validation("stack.unset_variables").with_detail(missing.join("\n")));
    }
    if let Err(error) = result.checked() {
        return Err(AppError {
            detail: error.detail,
            ..AppError::validation("stack.config_invalid")
        });
    }
    Ok(())
}

pub(super) async fn validate_yaml_with_cli(
    env: &EnvironmentContext,
    yaml: &str,
    vars: &[StackEnvVar],
    stack_id: Option<&str>,
    ctx: &AppState,
    env_id: &str,
) -> AppResult<()> {
    let host = env.executor.as_ref();
    let binary = &cli(env).await?.binary;
    let working_dir = if let Some(id) = stack_id {
        let resolved = resolve(ctx, env_id, id).await?;
        if !resolved.row.working_dir.is_empty() {
            resolved.row.working_dir
        } else {
            config::default_root(&host.home_dir().await?)
        }
    } else {
        config::default_root(&host.home_dir().await?)
    };
    let nonce = Uuid::new_v4().simple().to_string();
    let tmp_dir = format!("{}/.clover-validate-{nonce}", working_dir.trim_end_matches('/'));
    let compose_path = format!("{tmp_dir}/compose.yaml");
    let env_path = format!("{tmp_dir}/.env");
    host.mkdir_all(&tmp_dir).await?;
    let write_res = async {
        host.write_file(&compose_path, yaml.as_bytes()).await?;
        host.write_file(&env_path, config::env_file(vars).as_bytes()).await?;
        Ok::<(), AppError>(())
    }
    .await;
    if let Err(err) = write_res {
        let _ = host.remove_dir_all(&tmp_dir).await;
        return Err(err);
    }
    let tmp_row = Stack {
        id: String::new(),
        environment_id: env_id.into(),
        name: "validate".into(),
        source_type: "local".into(),
        working_dir: tmp_dir.clone(),
        compose_file: "compose.yaml".into(),
        secret_keys_json: "[]".into(),
        source_meta_json: None,
        created_at: String::new(),
        updated_at: String::new(),
    };
    let mut argv = project_args(binary, &tmp_row);
    argv.extend(["config", "--quiet"]);
    let result = host
        .exec_docker(&tmp_dir, env.docker_host.as_deref(), &argv, None, Box::new(|_| {}))
        .await;
    let _ = host.remove_dir_all(&tmp_dir).await;
    let result = result?;
    let missing = result
        .stderr
        .lines()
        .filter(|line| {
            (line.contains("variable is not set") && line.contains("blank string"))
                || (line.contains("required variable ") && line.contains(" is missing a value"))
        })
        .collect::<Vec<_>>();
    if !missing.is_empty() {
        return Err(AppError::validation("stack.unset_variables").with_detail(missing.join("\n")));
    }
    if let Err(error) = result.checked() {
        return Err(AppError {
            detail: error.detail,
            ..AppError::validation("stack.config_invalid")
        });
    }
    Ok(())
}

async fn execute(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &Stack,
    action: &Action,
    config_checked: bool,
    service: Option<&str>,
) -> AppResult<String> {
    deployment::check()?;
    config::validate_name(&row.name)?;
    config::validate_file(&row.compose_file)?;
    let cli = cli(env).await?;
    let commands = action.commands(service, supports_pull_flag(cli))?;
    let binary = &cli.binary;
    if matches!(
        action,
        Action::Up
            | Action::ApplyLocal
            | Action::BuildUp
            | Action::ForceUp
            | Action::PullRedeploy
            | Action::Scale { .. }
    ) {
        if !config_checked {
            check_config(env, row).await?;
        }
        let host = env.executor.as_ref();
        let yaml = read_yaml_disk(host, &format!("{}/{}", row.working_dir, row.compose_file))
            .await
            .unwrap_or_default();
        let vars = read_env_disk(host, &row.working_dir).await.unwrap_or_default();
        crate::features::appstore::runtime::prepare_launch(ctx, env, row, &yaml, &vars).await?;
    }
    let mut output = String::new();
    for command in commands {
        deployment::check()?;
        let pulling = command[0] == "pull";
        deployment::step(if pulling { "pull" } else { "start" });
        let mut argv = project_args(binary, row);
        argv.extend(command.iter().map(String::as_str));
        output = env
            .executor
            .exec_docker(
                &row.working_dir,
                env.docker_host.as_deref(),
                &argv,
                deployment::stop_receiver(),
                Box::new(|chunk| deployment::emit(Frame::Output(chunk))),
            )
            .await?
            .checked()?;
    }
    Ok(output)
}

async fn finish(
    ctx: &AppState,
    row: &Stack,
    action: &Action,
    op: &str,
    result: AppResult<String>,
) -> AppResult<String> {
    // Keep command output and secrets out of durable audit logs.
    activity::record_status(
        ctx,
        Some(&row.environment_id),
        "stack",
        Some(&row.id),
        action.name(),
        activity::result_status(&result),
        Some(serde_json::json!({"op_id":op,"error":result.as_ref().err().map(|e|&e.code)}).to_string()),
    )
    .await;
    result
}

// CRUD and template installation must wait for the command before continuing.
pub(crate) async fn run(ctx: &AppState, env: &EnvironmentContext, row: &Stack, action: Action) -> AppResult<String> {
    let op = Uuid::new_v4().to_string();
    let result = execute(ctx, env, row, &action, false, None).await;
    finish(ctx, row, &action, &op, result).await
}

// Git sync has already validated the staged files under the same deployment lock.
pub(crate) async fn deploy_checked_config(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &Stack,
    force: bool,
) -> AppResult<String> {
    let action = if force { Action::ForceUp } else { Action::Up };
    let op = Uuid::new_v4().to_string();
    let result = execute(ctx, env, row, &action, true, None).await;
    finish(ctx, row, &action, &op, result).await?;
    Ok(op)
}

pub(super) async fn deploy(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    action: Action,
    config: Option<UpdateStackInput>,
) -> AppResult<()> {
    deploy_to(ctx, env_id, stack_id, action, config, None).await
}

pub(super) async fn deploy_to(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    action: Action,
    config: Option<UpdateStackInput>,
    service: Option<&str>,
) -> AppResult<()> {
    deployment::check()?;
    let preflight = async {
        let mut resolved = resolve(ctx, env_id, stack_id).await?;
        let env = ctx.environment_context(env_id).await?;
        if resolved.row.working_dir.trim().is_empty() {
            return Err(AppError::validation("stack.working_dir_invalid"));
        }
        if resolved.row.compose_file.is_empty() {
            let (_, scan) = env.executor.directory_scan().await?;
            resolved.row.compose_file = scan
                .first_file(&resolved.row.working_dir, super::COMPOSE_FILES)
                .await?
                .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?;
        }
        let yaml = match &config {
            Some(draft) => draft.compose_yaml.clone(),
            None => {
                read_yaml_disk(
                    env.executor.as_ref(),
                    &format!("{}/{}", resolved.row.working_dir, resolved.row.compose_file),
                )
                .await?
            }
        };
        validate_service(&yaml, service)?;
        Ok((env, resolved))
    }
    .await;
    if preflight.is_err() {
        activity::audit(ctx, Some(env_id), "stack", Some(stack_id), action.name(), &preflight).await;
    }
    let (env, mut resolved) = preflight?;
    let op = Uuid::new_v4().to_string();
    if let Err(error) = cli(&env).await {
        finish(ctx, &resolved.row, &action, &op, Err(error)).await?;
    }
    // Register discovered stacks before `down` so removing containers won't drop them from the list.
    if matches!(action, Action::Down(_)) && !resolved.registered {
        let vars = read_env_disk(env.executor.as_ref(), &resolved.row.working_dir)
            .await
            .ok();
        super::ensure_registered(ctx, &env, &mut resolved, vars.as_deref()).await?;
    }
    // Keep the same environment lock from the file write through Compose up.
    let config_checked = config.is_some();
    if let Some(config) = config {
        deployment::check()?;
        deployment::step("save");
        let saved = super::save_config(ctx, &env, &mut resolved, &config, true).await;
        activity::audit(ctx, Some(env_id), "stack", Some(&resolved.row.id), "update", &saved).await;
        saved?;
        deployment::emit(Frame::Saved);
    }
    let result = execute(ctx, &env, &resolved.row, &action, config_checked, service).await;
    finish(ctx, &resolved.row, &action, &op, result).await.map(|_| ())
}

pub async fn get_stack_logs(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    tail: u32,
    timestamps: bool,
    service: Option<String>,
) -> AppResult<String> {
    let mut resolved = resolve(ctx, env_id, stack_id).await?;
    let env = ctx.environment_context(env_id).await?;
    if resolved.row.working_dir.trim().is_empty() {
        return Err(AppError::validation("stack.working_dir_invalid"));
    }
    if resolved.row.compose_file.is_empty() {
        let (_, scan) = env.executor.directory_scan().await?;
        resolved.row.compose_file = scan
            .first_file(&resolved.row.working_dir, super::COMPOSE_FILES)
            .await?
            .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?;
    }
    if let Some(svc) = service.as_deref() {
        let yaml = read_yaml_disk(
            env.executor.as_ref(),
            &format!("{}/{}", resolved.row.working_dir, resolved.row.compose_file),
        )
        .await?;
        validate_service(&yaml, Some(svc))?;
    }
    let action = Action::Logs { tail, timestamps };
    let result = execute(ctx, &env, &resolved.row, &action, false, service.as_deref()).await;
    finish(ctx, &resolved.row, &action, &Uuid::new_v4().to_string(), result).await
}

pub async fn start_stack_log_stream(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    tail: u32,
    timestamps: bool,
    service: Option<String>,
) -> AppResult<String> {
    let mut resolved = resolve(ctx, env_id, stack_id).await?;
    let env = ctx.environment_context(env_id).await?;
    if resolved.row.working_dir.trim().is_empty() {
        return Err(AppError::validation("stack.working_dir_invalid"));
    }
    if resolved.row.compose_file.is_empty() {
        let (_, scan) = env.executor.directory_scan().await?;
        resolved.row.compose_file = scan
            .first_file(&resolved.row.working_dir, super::COMPOSE_FILES)
            .await?
            .ok_or_else(|| AppError::not_found("stack.compose_file_missing"))?;
    }
    config::validate_name(&resolved.row.name)?;
    config::validate_file(&resolved.row.compose_file)?;
    if let Some(svc) = service.as_deref() {
        let yaml = read_yaml_disk(
            env.executor.as_ref(),
            &format!("{}/{}", resolved.row.working_dir, resolved.row.compose_file),
        )
        .await?;
        validate_service(&yaml, Some(svc))?;
    }
    let row = resolved.row;
    let binary = cli(&env).await?.binary.clone();
    let stream_id = Uuid::new_v4().to_string();
    let id = stream_id.clone();
    let events = ctx.events.clone();
    let (tx, stop) = tokio::sync::watch::channel(false);
    crate::features::support::start_managed_stream(ctx, env_id.into(), format!("stack-logs:{id}"), tx, async move {
        let args = log_args(tail, timestamps, true);
        let mut argv = project_args(&binary, &row);
        argv.extend(args.iter().map(String::as_str));
        argv.extend(service.as_deref());
        let result = env
            .executor
            .exec_docker(
                &row.working_dir,
                env.docker_host.as_deref(),
                &argv,
                Some(stop.clone()),
                Box::new(|chunk| {
                    events.emit(&StackLogChunk {
                        stream_id: id.clone(),
                        chunk,
                        done: false,
                        error: None,
                    })
                }),
            )
            .await
            .and_then(|out| out.checked());
        let error = if *stop.borrow() { None } else { result.err() };
        events.emit(&StackLogChunk {
            stream_id: id,
            chunk: String::new(),
            done: true,
            error,
        });
    });
    Ok(stream_id)
}

pub fn stop_stack_log_stream(ctx: &AppState, stream_id: &str) {
    ctx.runtime.stop_stream(&format!("stack-logs:{stream_id}"));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::{
        environments::{
            create_environment,
            types::{EnvironmentConnection, EnvironmentInput},
        },
        stacks::{
            create_stack, get_stack_detail, preview_host_dir,
            types::{CreateStackInput, StackDiskStatus, ValidateStackConfigInput},
            validate_stack_config,
        },
    };
    use tokio::fs;

    #[test]
    fn deployment_arguments() -> AppResult<()> {
        let web = Some("web");
        assert_eq!(Action::Build { no_cache: false }.commands(None, true)?, [["build"]]);
        assert_eq!(
            Action::Build { no_cache: true }.commands(web, true)?,
            [["build", "--no-cache", "web"]]
        );
        assert_eq!(
            Action::ForceUp.commands(None, true)?,
            [["up", "-d", "--remove-orphans", "--force-recreate"]]
        );
        assert_eq!(
            Action::ForceUp.commands(web, true)?,
            [["up", "-d", "--no-deps", "--force-recreate", "web"]]
        );
        assert_eq!(Action::Up.commands(web, true)?, [["up", "-d", "--no-deps", "web"]]);
        assert_eq!(Action::Up.name(), "up");
        assert_eq!(
            Action::ApplyLocal.commands(web, true)?,
            [["up", "-d", "--no-deps", "--pull", "never", "--no-build", "web"]]
        );
        assert_eq!(
            Action::ApplyLocal.commands(web, false)?,
            [["up", "-d", "--no-deps", "--no-build", "web"]]
        );
        assert_eq!(Action::BuildUp.name(), "build_up");
        assert_eq!(
            Action::BuildUp.commands(web, true)?,
            [["up", "-d", "--no-deps", "--build", "web"]]
        );
        assert_eq!(
            Action::PullRedeploy.commands(web, true)?,
            [vec!["pull", "web"], vec!["up", "-d", "--no-deps", "web"]]
        );
        assert_eq!(Action::Restart.commands(web, true)?, [["restart", "web"]]);
        assert_eq!(Action::Down(true).commands(None, true)?, [["down", "-v"]]);
        assert_eq!(
            log_args(100, true, true),
            ["logs", "--follow", "--tail", "100", "--timestamps"]
        );
        Ok(())
    }

    #[test]
    fn apply_local_flag_support_follows_compose_major_version() {
        for (binary, version, expected) in [
            ("docker compose", Some("2.24.0"), true),
            ("docker compose", Some("1.29.2"), false),
            ("docker-compose", Some("v2.5.0"), true),
            ("docker-compose", Some("1.29.2"), false),
            ("docker compose", None, true),
            ("docker-compose", None, false),
            ("docker-compose", Some("unknown"), false),
        ] {
            let cli = ComposeCliInfo {
                binary: binary.into(),
                version: version.map(str::to_owned),
            };
            assert_eq!(supports_pull_flag(&cli), expected, "{binary} {version:?}");
        }
    }

    #[test]
    fn scale_checks_target_and_replica_limits() -> AppResult<()> {
        let yaml = "services: {web: {image: nginx}}";
        validate_service(yaml, Some("web"))?;
        for name in ["", "db", "--help", "web db"] {
            assert_eq!(
                validate_service(yaml, Some(name)).unwrap_err().code,
                "stack.service_invalid"
            );
        }
        for replicas in [0, 50] {
            let scale = Action::Scale { replicas };
            assert_eq!(
                scale.commands(Some("web"), true)?,
                [["up", "-d", "--no-deps", "--scale", &format!("web={replicas}"), "web"]]
            );
            assert!(scale.commands(None, true).is_err());
        }
        assert!(Action::Scale { replicas: 51 }.commands(Some("web"), true).is_err());
        Ok(())
    }

    #[tokio::test]
    async fn disk_first_reads_live_files_and_validates_config() -> AppResult<()> {
        let root = tempfile::tempdir()?;
        let ctx = AppState::for_test(root.path(), [17; 32]).await?;
        let env = create_environment(
            &ctx,
            EnvironmentInput {
                name: "dev".into(),
                group_name: None,
                tags: vec![],
                connection: EnvironmentConnection::Local {
                    socket_path: Some(root.path().join("offline.sock").display().to_string()),
                },
            },
        )
        .await?;
        let dir = root.path().join("site");
        let yaml = "services:\n  web:\n    image: nginx:${TAG}\n    volumes:\n      - data:/data\n";
        let stack = create_stack(
            &ctx,
            &env.id,
            CreateStackInput {
                name: "site".into(),
                compose_yaml: yaml.into(),
                compose_file: Some("site.yaml".into()),
                working_dir: Some(dir.display().to_string()),
                env_vars: vec![StackEnvVar {
                    key: "TAG".into(),
                    value: "alpine".into(),
                    secret: true,
                }],
            },
        )
        .await?;
        // External edits on disk are immediately visible without any drift/reload step.
        let updated = "services:\n  db:\n    image: postgres:16\n";
        fs::write(dir.join("site.yaml"), updated).await?;
        fs::write(dir.join(".env"), "# comment\nTAG=latest\nEXTRA=1\n").await?;
        let detail = get_stack_detail(&ctx, &env.id, &stack.id).await?;
        assert_eq!(detail.disk_status, StackDiskStatus::Ready);
        assert_eq!(detail.compose_yaml, updated);
        assert_eq!(detail.services, ["db"]);
        assert!(
            detail
                .env_vars
                .iter()
                .any(|v| v.key == "TAG" && v.value == "latest" && v.secret)
        );
        assert!(detail.env_vars.iter().any(|v| v.key == "EXTRA" && !v.secret));

        let preview = preview_host_dir(&ctx, &env.id, dir.display().to_string(), Some("site.yaml".into())).await?;
        assert_eq!(preview.services, ["db"]);
        assert_eq!(preview.env_count, 2);

        let validation = validate_stack_config(
            &ctx,
            &env.id,
            ValidateStackConfigInput {
                compose_yaml: yaml.into(),
                env_vars: vec![StackEnvVar {
                    key: "UNUSED".into(),
                    value: "1".into(),
                    secret: false,
                }],
                stack_id: None,
                run_cli: false,
            },
        )
        .await?;
        assert!(validation.valid);
        assert_eq!(validation.undefined_vars, ["TAG"]);
        assert_eq!(validation.unused_vars, ["UNUSED"]);
        assert!(validation.issues.iter().any(|i| i.code == "undeclared_volume"));

        fs::write(dir.join(".env"), "MESSAGE='first\nsecond'\n").await?;
        let readonly = get_stack_detail(&ctx, &env.id, &stack.id).await?;
        assert_eq!(readonly.disk_status, StackDiskStatus::ReadOnly);
        assert_eq!(readonly.config_error.unwrap().code, "stack.env_invalid");
        assert!(readonly.config_version.is_none());
        fs::remove_file(dir.join("site.yaml")).await?;
        let missing = get_stack_detail(&ctx, &env.id, &stack.id).await?;
        assert_eq!(missing.disk_status, StackDiskStatus::MissingFile);
        Ok(())
    }
}
