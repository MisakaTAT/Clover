use super::{config, load};
use crate::events::{StackOpDone, StackOpOutput};
use crate::{
    AppError, AppResult, AppState,
    db::stacks::Stack,
    features::activity,
    features::stacks::types::{ComposeCliInfo, StackOpResult, UpdateStackInput},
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

fn operation(row: &Stack) -> StackOpResult {
    StackOpResult {
        op_id: Uuid::new_v4().to_string(),
        stack_id: row.id.clone(),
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
        .exec_docker(&row.working_dir, env.docker_host.as_deref(), &argv, Box::new(|_| {}))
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
    op: &StackOpResult,
    config_checked: bool,
    mut install_output: Option<&mut (dyn FnMut(&str) + Send)>,
) -> AppResult<String> {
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
        let mut argv = project_args(binary, row);
        argv.extend(command.iter().map(String::as_str));
        output = env
            .executor
            .exec_docker(
                &row.working_dir,
                env.docker_host.as_deref(),
                &argv,
                Box::new(|chunk| {
                    if let Some(listener) = install_output.as_mut() {
                        listener(&chunk);
                    }
                    ctx.events.emit(StackOpOutput {
                        op_id: op.op_id.clone(),
                        stack_id: row.id.clone(),
                        chunk,
                    });
                }),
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
    op: StackOpResult,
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
        Some(serde_json::json!({"op_id":op.op_id,"error":result.as_ref().err().map(|e|&e.code)}).to_string()),
    )
    .await;
    ctx.events.emit(StackOpDone {
        op_id: op.op_id,
        stack_id: op.stack_id,
        success: result.is_ok(),
        error: result.as_ref().err().cloned(),
    });
    result
}

// CRUD and template installation must wait for the command before continuing.
pub(crate) async fn run(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &Stack,
    action: Action,
    install_output: Option<&mut (dyn FnMut(&str) + Send)>,
) -> AppResult<String> {
    let op = operation(row);
    let result = execute(ctx, env, row, &action, &op, false, install_output).await;
    finish(ctx, row, &action, op, result).await
}

// Git sync has already validated the staged files under the same deployment lock.
pub(crate) async fn deploy_checked_config(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &Stack,
    force: bool,
) -> AppResult<String> {
    let action = if force { Action::ForceUp } else { Action::Up };
    let op = operation(row);
    let result = execute(ctx, env, row, &action, &op, true, None).await;
    finish(ctx, row, &action, op.clone(), result).await?;
    Ok(op.op_id)
}

// Return the correlation id before long pulls finish. A failed preflight
// reaches the caller directly as well as the operation event stream.
async fn start(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    action: Action,
    config: Option<UpdateStackInput>,
) -> AppResult<StackOpResult> {
    let guard = ctx.runtime.deployments.acquire(env_id).await;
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
    let op = operation(&row);
    if let Err(error) = cli(&env).await {
        finish(ctx, &row, &action, op.clone(), Err(error)).await?;
    }
    // Keep the same environment lock from the file write through Compose up.
    let config_checked = config.is_some();
    if let Some(config) = config {
        let saved = super::save_config(ctx, &env, &mut row, config.compose_yaml, &config.env_vars, true).await;
        activity::audit(ctx, Some(env_id), "stack", Some(stack_id), "update", &saved).await;
        saved?;
    }
    let ctx = ctx.clone();
    let handle = op.clone();
    tokio::spawn(activity::with_actor(activity::actor(), async move {
        let _guard = guard;
        let result = execute(&ctx, &env, &row, &action, &op, config_checked, None).await;
        let _ = finish(&ctx, &row, &action, op, result).await;
    }));
    Ok(handle)
}

pub async fn stack_up(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    config: Option<UpdateStackInput>,
) -> AppResult<StackOpResult> {
    start(ctx, env_id, stack_id, Action::Up, config).await
}
pub async fn stack_down(
    ctx: &AppState,
    env_id: &str,
    stack_id: &str,
    remove_volumes: bool,
) -> AppResult<StackOpResult> {
    start(ctx, env_id, stack_id, Action::Down(remove_volumes), None).await
}
pub async fn stack_restart(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<StackOpResult> {
    start(ctx, env_id, stack_id, Action::Restart, None).await
}
pub async fn stack_pull_redeploy(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<StackOpResult> {
    start(ctx, env_id, stack_id, Action::PullRedeploy, None).await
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
        None,
    )
    .await
}
