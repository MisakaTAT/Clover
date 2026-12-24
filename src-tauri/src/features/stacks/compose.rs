use super::deployment;
use super::{config, load};
use crate::events::DeploymentFrame as Frame;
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
        let output = host.exec(&format!("{binary} version")).await?;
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
    ForceUp,
    Down(bool),
    Restart,
    PullRedeploy,
    Logs {
        tail: u32,
        timestamps: bool,
        service: Option<String>,
    },
}

impl Action {
    fn name(&self) -> &'static str {
        match self {
            Self::Up | Self::ForceUp => "up",
            Self::Down(_) => "down",
            Self::Restart => "restart",
            Self::PullRedeploy => "pull_redeploy",
            Self::Logs { .. } => "logs",
        }
    }
    fn commands(&self) -> Vec<Vec<String>> {
        let up = || vec!["up".into(), "-d".into(), "--remove-orphans".into()];
        match self {
            Self::Up => vec![up()],
            Self::ForceUp => {
                let mut args = up();
                args.push("--force-recreate".into());
                vec![args]
            }
            Self::Down(false) => vec![vec!["down".into()]],
            Self::Down(true) => vec![vec!["down".into(), "-v".into()]],
            Self::Restart => vec![vec!["restart".into()]],
            Self::PullRedeploy => vec![vec!["pull".into()], up()],
            Self::Logs {
                tail,
                timestamps,
                service,
            } => {
                let mut args = vec!["logs".into(), "--no-color".into(), "--tail".into(), tail.to_string()];
                if *timestamps {
                    args.push("--timestamps".into());
                }
                if let Some(service) = service {
                    args.push(service.clone());
                }
                vec![args]
            }
        }
    }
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
    if result.exit_code != 0 {
        let detail = if result.stderr.trim().is_empty() {
            result.stdout
        } else {
            result.stderr
        };
        return Err(AppError::validation("stack.config_invalid").with_detail(detail));
    }
    Ok(())
}

async fn execute(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &Stack,
    action: &Action,
    config_checked: bool,
) -> AppResult<String> {
    deployment::check()?;
    config::validate_name(&row.name)?;
    config::validate_file(&row.compose_file)?;
    let binary = &cli(env).await?.binary;
    if matches!(action, Action::Up | Action::ForceUp | Action::PullRedeploy) {
        if !config_checked {
            check_config(env, row).await?;
        }
        crate::features::appstore::runtime::prepare_launch(ctx, env, row).await?;
    }
    let mut output = String::new();
    for command in action.commands() {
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
    activity::record(
        ctx,
        Some(&row.environment_id),
        "stack",
        Some(&row.id),
        action.name(),
        result.is_ok(),
        Some(serde_json::json!({"op_id":op,"error":result.as_ref().err().map(|e|&e.code)}).to_string()),
    )
    .await;
    result
}

// CRUD and template installation must wait for the command before continuing.
pub(crate) async fn run(ctx: &AppState, env: &EnvironmentContext, row: &Stack, action: Action) -> AppResult<String> {
    let op = Uuid::new_v4().to_string();
    let result = execute(ctx, env, row, &action, false).await;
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
    let result = execute(ctx, env, row, &action, true).await;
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
    deployment::check()?;
    let preflight = async {
        Ok((
            ctx.environment_context(env_id).await?,
            load(ctx, env_id, stack_id).await?,
        ))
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
    let result = execute(ctx, &env, &row, &action, config_checked).await;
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
    const MAX_STACK_LOG_TAIL: u32 = 10_000;
    let tail = tail.min(MAX_STACK_LOG_TAIL);
    if service.as_deref().is_some_and(|s| !config::service_name(s)) {
        return Err(AppError::validation("stack.service_invalid"));
    }
    let row = load(ctx, env_id, stack_id).await?;
    let env = ctx.environment_context(env_id).await?;
    run(
        ctx,
        &env,
        &row,
        Action::Logs {
            tail,
            timestamps,
            service,
        },
    )
    .await
}
