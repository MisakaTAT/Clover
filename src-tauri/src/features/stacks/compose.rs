use super::deployment;
use super::{config, load};
use crate::events::{DeploymentFrame as Frame, StackLogChunk};
use crate::{
    AppError, AppResult, AppState,
    db::stacks::Stack,
    features::activity,
    features::stacks::types::{ComposeCliInfo, UpdateStackInput},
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
        crate::features::appstore::runtime::prepare_launch(ctx, env, row).await?;
    }
    let mut output = String::new();
    for command in commands {
        deployment::check()?;
        deployment::step(if command[0] == "pull" { "pull" } else { "start" });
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
        let row = load(ctx, env_id, stack_id).await?;
        let yaml = config.as_ref().map_or(&row.compose_yaml, |draft| &draft.compose_yaml);
        validate_service(yaml, service)?;
        Ok((ctx.environment_context(env_id).await?, row))
    }
    .await;
    if preflight.is_err() {
        activity::audit(ctx, Some(env_id), "stack", Some(stack_id), action.name(), &preflight).await;
    }
    let (env, mut row) = preflight?;
    let op = Uuid::new_v4().to_string();
    if let Err(error) = cli(&env).await {
        finish(ctx, &row, &action, &op, Err(error)).await?;
    }
    // Keep the same environment lock from the file write through Compose up.
    let config_checked = config.is_some();
    if let Some(config) = config {
        deployment::check()?;
        deployment::step("save");
        let saved = super::save_config(ctx, &env, &mut row, config.compose_yaml, &config.env_vars, true).await;
        activity::audit(ctx, Some(env_id), "stack", Some(stack_id), "update", &saved).await;
        saved?;
        deployment::emit(Frame::Saved);
    }
    let result = execute(ctx, &env, &row, &action, config_checked, service).await;
    if result.is_ok() && matches!(action, Action::PullRedeploy) {
        super::projects::forget_pulled_images(ctx, &row, service).await;
    }
    finish(ctx, &row, &action, &op, result).await.map(|_| ())
}

pub async fn get_stack_logs(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    tail: u32,
    timestamps: bool,
    service: Option<String>,
) -> AppResult<String> {
    let row = load(ctx, env_id, stack_id).await?;
    validate_service(&row.compose_yaml, service.as_deref())?;
    let env = ctx.environment_context(env_id).await?;
    let action = Action::Logs { tail, timestamps };
    let result = execute(ctx, &env, &row, &action, false, service.as_deref()).await;
    finish(ctx, &row, &action, &Uuid::new_v4().to_string(), result).await
}

pub async fn start_stack_log_stream(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    tail: u32,
    timestamps: bool,
    service: Option<String>,
) -> AppResult<String> {
    let row = load(ctx, env_id, stack_id).await?;
    config::validate_name(&row.name)?;
    config::validate_file(&row.compose_file)?;
    validate_service(&row.compose_yaml, service.as_deref())?;
    let env = ctx.environment_context(env_id).await?;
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
        stacks::{check_stack_drift, create_stack, reload_stack_from_disk, types::CreateStackInput},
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
    async fn detects_and_reloads_disk_changes_without_writing_host_files() -> AppResult<()> {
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
        let yaml = "services:\n  web: {image: nginx}";
        let stack = create_stack(
            &ctx,
            &env.id,
            CreateStackInput {
                name: "site".into(),
                compose_yaml: yaml.into(),
                compose_file: Some("site.yaml".into()),
                working_dir: Some(dir.display().to_string()),
                env_vars: config::parse_env("B=1\nA=2")?,
            },
        )
        .await?;
        let check = || check_stack_drift(&ctx, &env.id, &stack.id);
        fs::write(dir.join(".env"), "# keep\nB=1\nA=2").await?;
        fs::write(dir.join("site.yaml"), "services:\r\n  web: {image: nginx}\r\n\r\n").await?;
        let guard = ctx.runtime.deployments.acquire(&env.id).await;
        let same = tokio::time::timeout(std::time::Duration::from_secs(2), check())
            .await
            .expect("a deployment must not block drift checks")?;
        drop(guard);
        assert!(same.compose_exists && !same.compose_drifted && !same.env_drifted);
        let changed = "services: {db: {image: postgres}}";
        fs::write(dir.join("site.yaml"), changed).await?;
        let compose = check().await?;
        assert!(compose.compose_exists && compose.compose_drifted && !compose.env_drifted);
        for invalid in ["B=1\nB=2", "1BAD=1", "invalid", "A='unfinished"] {
            fs::write(dir.join(".env"), invalid).await?;
            let both = check().await?;
            assert!(both.compose_drifted && both.env_drifted);
            assert!(reload_stack_from_disk(&ctx, &env.id, &stack.id).await.is_err());
            assert_eq!(load(&ctx, &env.id, &stack.id).await?.compose_yaml, yaml);
        }
        fs::remove_file(dir.join(".env")).await?;
        fs::create_dir(dir.join(".env")).await?;
        let unreadable = check().await?;
        assert!(unreadable.compose_drifted && unreadable.env_drifted);
        assert!(reload_stack_from_disk(&ctx, &env.id, &stack.id).await.is_err());
        fs::remove_dir(dir.join(".env")).await?;
        fs::write(dir.join("site.yaml"), yaml).await?;
        let text = "# keep\nTOKEN=updated-secret";
        fs::write(dir.join(".env"), text).await?;
        let vars = check().await?;
        assert!(!vars.compose_drifted && vars.env_drifted);
        fs::write(dir.join("site.yaml"), changed).await?;
        let detail = reload_stack_from_disk(&ctx, &env.id, &stack.id).await?;
        assert_eq!(detail.compose_yaml, changed);
        assert_eq!(detail.env_vars[0].value, "updated-secret");
        assert_eq!(fs::read_to_string(dir.join(".env")).await?, text);
        let row = load(&ctx, &env.id, &stack.id).await?;
        assert!(!row.env_enc.unwrap().contains("updated-secret"));
        let same = check().await?;
        assert!(!same.compose_drifted && !same.env_drifted);
        fs::remove_file(dir.join(".env")).await?;
        assert!(check().await?.env_drifted);
        fs::remove_file(dir.join("site.yaml")).await?;
        let missing = check().await?;
        assert!(missing.compose_drifted && !missing.compose_exists);
        assert_eq!(
            reload_stack_from_disk(&ctx, &env.id, &stack.id).await.unwrap_err().code,
            "stack.compose_file_missing"
        );
        let audit = crate::db::activity::list(&ctx.db, Some(&env.id), 10).await?;
        assert!(audit.iter().any(|a| a.action == "reload_from_disk" && a.status == "ok"));
        assert!(
            audit
                .iter()
                .all(|a| !a.detail.as_deref().unwrap_or_default().contains("updated-secret"))
        );
        let mut row = load(&ctx, &env.id, &stack.id).await?;
        for source in ["git", "appstore"] {
            row.source_type = source.into();
            assert!(crate::db::stacks::update(&ctx.db, &row).await?);
            assert_eq!(check().await.unwrap_err().code, "stack.source_invalid");
            assert_eq!(
                reload_stack_from_disk(&ctx, &env.id, &stack.id).await.unwrap_err().code,
                "stack.source_invalid"
            );
        }
        Ok(())
    }
}
