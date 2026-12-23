mod catalog;
pub(crate) mod commands;
pub(crate) mod runtime;
pub(crate) mod types;
use crate::{AppState, transport::HostExecutor};
use log::{debug, info};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tokio::fs;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::events::{AppstoreSyncProgress, InstallStepEvent};
use crate::features::appstore::types::{AppDetail, AppListItem, AppstoreCacheInfo, AppstoreSettings, InstallApp};
use crate::utils::output::TextOutputBuffer;
use crate::{
    db,
    features::stacks,
    features::stacks::types::{CreateStackInput, StackEnvVar, StackSourceType, StackSummary},
    transport::EnvironmentContext,
};
use catalog::AppstoreRepo;

const INSTALL_OUTPUT_CHUNK_BYTES: usize = 4 * 1024;
const DATA_UPLOAD_PROGRESS_BYTES: u64 = 4 * 1024 * 1024;

pub async fn sync_appstore(ctx: &AppState) -> AppResult<PathBuf> {
    let cache_dirs = AppstoreRepo::sync_enabled_with_progress(ctx).await?;
    ctx.runtime.invalidate_appstore_apps();
    let last_cache_dir = cache_dirs
        .last()
        .cloned()
        .unwrap_or_else(|| PathBuf::from("appstore_cache"));
    info!(target: "clover_lib::features::appstore", "appstore synced; count={} last_cache_dir={}", cache_dirs.len(), last_cache_dir.display());
    Ok(last_cache_dir)
}

pub async fn list_apps(ctx: &AppState, source_id: Option<&str>) -> AppResult<Vec<AppListItem>> {
    let cache_key = source_id.unwrap_or("*");
    if let Some(apps) = ctx.runtime.cached_appstore_apps(cache_key) {
        return Ok(apps);
    }
    let apps = AppstoreRepo::new(ctx).list_apps(source_id).await?;
    ctx.runtime.cache_appstore_apps(cache_key, apps.clone());
    Ok(apps)
}

pub async fn get_appstore_settings(ctx: &AppState) -> AppResult<AppstoreSettings> {
    AppstoreRepo::new(ctx).load_settings().await
}

pub async fn update_appstore_settings(ctx: &AppState, settings: AppstoreSettings) -> AppResult<AppstoreSettings> {
    let saved = AppstoreRepo::new(ctx).save_settings(settings).await?;
    ctx.runtime.invalidate_appstore_apps();
    Ok(saved)
}

pub async fn get_appstore_cache_info(ctx: &AppState) -> AppResult<AppstoreCacheInfo> {
    AppstoreRepo::new(ctx).get_cache_info().await
}

pub async fn clear_appstore_cache(ctx: &AppState) -> AppResult<()> {
    AppstoreRepo::new(ctx).clear_cache().await?;
    ctx.runtime.invalidate_appstore_apps();
    Ok(())
}

pub async fn get_app_detail(ctx: &AppState, source_id: &str, app_key: &str) -> AppResult<AppDetail> {
    AppstoreRepo::new(ctx).get_app_detail(source_id, app_key).await
}

pub async fn get_app_icon(ctx: &AppState, source_id: &str, app_key: &str) -> AppResult<String> {
    AppstoreRepo::new(ctx).get_app_icon(source_id, app_key).await
}

fn emit_step(ctx: &AppState, step: &str, status: &str, message_code: &str) {
    emit_step_with(ctx, step, status, message_code, BTreeMap::new());
}

/// 带插值参数的版本，例如上传进度里的字节数
fn emit_step_with(ctx: &AppState, step: &str, status: &str, message_code: &str, params: BTreeMap<String, String>) {
    ctx.events.emit(InstallStepEvent {
        step: step.to_string(),
        status: status.to_string(),
        message_code: message_code.to_string(),
        params,
        output_chunk: None,
    });
}

fn step_params<const N: usize>(pairs: [(&str, String); N]) -> BTreeMap<String, String> {
    pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect()
}

pub(crate) fn emit_appstore_sync_progress(
    events: &crate::state::AppEvents,
    phase: &str,
    received_objects: u32,
    total_objects: u32,
    indexed_objects: u32,
    percent: f64,
) {
    events.emit(AppstoreSyncProgress {
        phase: phase.to_string(),
        received_objects,
        total_objects,
        indexed_objects,
        percent,
    });
}

fn emit_output(ctx: &AppState, step: &str, chunk: &str) {
    ctx.events.emit(InstallStepEvent {
        step: step.to_string(),
        status: String::new(),
        message_code: String::new(),
        params: BTreeMap::new(),
        output_chunk: Some(chunk.to_string()),
    });
}

fn emit_buffered_output(ctx: &AppState, step: &str, buffer: &mut TextOutputBuffer, chunk: &str) {
    for flushed in buffer.push(chunk) {
        emit_output(ctx, step, &flushed);
    }
}

fn flush_buffered_output(ctx: &AppState, step: &str, buffer: &mut TextOutputBuffer) {
    for flushed in buffer.finish() {
        emit_output(ctx, step, &flushed);
    }
}

fn default_name(app_key: &str) -> String {
    let normalized = app_key.to_ascii_lowercase().replace('.', "-");
    let name = normalized.trim_start_matches(['-', '_']);
    if name.is_empty() { "app".into() } else { name.into() }
}

async fn ensure_network(env: &EnvironmentContext, dir: &str, yaml: &str) -> AppResult<()> {
    let compose: serde_yaml::Value = serde_yaml::from_str(yaml)?;
    let Some(networks) = compose.get("networks").and_then(|v| v.as_mapping()) else {
        return Ok(());
    };
    for (key, config) in networks {
        if config.get("external").and_then(|v| v.as_bool()) != Some(true) {
            continue;
        }
        // Only provision known template networks. Other external networks belong to the operator.
        if let Some(name @ ("1panel-network" | "clover-network")) = config.get("name").unwrap_or(key).as_str() {
            ensure_named_network(env, dir, name).await?;
        }
    }
    Ok(())
}

async fn ensure_named_network(env: &EnvironmentContext, dir: &str, name: &str) -> AppResult<()> {
    for action in ["inspect", "create"] {
        let result = env
            .executor
            .exec_docker(
                dir,
                env.docker_host.as_deref(),
                &["docker", "network", action, name],
                Box::new(|_| {}),
            )
            .await?;
        if result.exit_code == 0 {
            return Ok(());
        }
        if action == "create" {
            result.checked()?;
        }
    }
    Ok(())
}

pub async fn install_app(ctx: &AppState, env_id: &str, req: &InstallApp) -> AppResult<StackSummary> {
    let repo = AppstoreRepo::new(ctx);
    let (source_id, version_dir) = repo
        .resolve_version_dir(&req.source_id, &req.app_key, &req.version)
        .await?;
    emit_step(ctx, "prepare", "running", "install.prepare_running");
    stacks::config::validate_env_values(&req.env_values)
        .inspect_err(|_| emit_step(ctx, "prepare", "error", "install.env_validate_failed"))?;
    // Compose interpolates from .env. Substituting values into YAML here would
    // persist passwords in plaintext and make future env edits ineffective.
    let template = version_dir.join("docker-compose.yml");
    let compose_yaml = async {
        if !fs::symlink_metadata(&template).await?.is_file() {
            return Err(std::io::Error::from(std::io::ErrorKind::InvalidInput));
        }
        fs::read_to_string(template).await
    }
    .await
    .map_err(|e| {
        emit_step(ctx, "prepare", "error", "install.template_read_failed");
        AppError::internal("appstore.compose_template_read_failed").with_source(e)
    })?;
    let mut env_vars: Vec<_> = req
        .env_values
        .iter()
        .map(|(key, value)| StackEnvVar {
            key: key.clone(),
            value: value.clone(),
            secret: true,
        })
        .collect();
    runtime::validate_install(&compose_yaml, &env_vars)
        .inspect_err(|_| emit_step(ctx, "prepare", "error", "install.env_validate_failed"))?;
    env_vars.sort_by(|a, b| a.key.cmp(&b.key));
    let _guard = ctx.runtime.deployments.acquire(env_id).await;
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let mut input = CreateStackInput {
        name: req.stack_name.clone().unwrap_or_else(|| default_name(&req.app_key)),
        compose_yaml,
        env_vars,
        working_dir: None,
        compose_file: None,
        deploy_now: true,
    };
    stacks::config::validate_name(&input.name)?;
    stacks::compose::cli(&env)
        .await
        .inspect_err(|_| emit_step(ctx, "prepare", "error", "install.start_failed"))?;
    emit_step(ctx, "prepare", "done", "install.prepare_done");

    emit_step(ctx, "deploy", "running", "install.deploy_running");
    let mut prepared = stacks::prepare(ctx, env_id, host, &input, StackSourceType::Appstore).await;
    if req.stack_name.is_none()
        && prepared.as_ref().is_err_and(|e| {
            matches!(
                e.code.as_str(),
                "stack.files_exist" | "stack.env_file_exists" | "stack.already_exists"
            )
        })
    {
        // A previous failed install may have left files behind. Never overwrite them.
        input.name = format!(
            "{}-{}",
            default_name(&req.app_key),
            &Uuid::new_v4().simple().to_string()[..8]
        );
        prepared = stacks::prepare(ctx, env_id, host, &input, StackSourceType::Appstore).await;
    }
    let (mut row, backup) =
        prepared.inspect_err(|_| emit_step(ctx, "deploy", "error", "install.compose_upload_failed"))?;
    row.source_meta_json =
        Some(serde_json::json!({"source_id":source_id,"app_key":req.app_key,"version":req.version}).to_string());
    // A prepared stack must remain manageable even if Compose fails before creating a container.
    let register: AppResult<()> = async {
        let data = version_dir.join("data");
        if fs::try_exists(&data).await? && fs::symlink_metadata(&data).await?.is_dir() {
            emit_step(ctx, "deploy", "running", "install.data_copy_running");
            copy_data_dir_to_remote(ctx, host, &data, &format!("{}/data", row.working_dir))
                .await
                .inspect_err(|_| emit_step(ctx, "deploy", "error", "install.data_copy_failed"))?;
        }
        emit_step(ctx, "deploy", "done", "install.deploy_done");

        emit_step(ctx, "network", "running", "install.network_running");
        ensure_network(&env, &row.working_dir, &row.compose_yaml)
            .await
            .inspect_err(|_| emit_step(ctx, "network", "error", "install.network_failed"))?;
        emit_step(ctx, "network", "done", "install.network_done");

        db::stacks::insert(&ctx.db, &row)
            .await
            .inspect_err(|_| emit_step(ctx, "start", "error", "install.start_failed"))
    }
    .await;
    if let Err(error) = register {
        backup.restore(host).await;
        return Err(error);
    }

    emit_step(ctx, "start", "running", "install.start_running");
    let mut buffer = TextOutputBuffer::new(INSTALL_OUTPUT_CHUNK_BYTES, None, "");
    let result = stacks::compose::run(
        ctx,
        &env,
        &row,
        stacks::compose::Action::Up,
        Some(&mut |chunk| emit_buffered_output(ctx, "start", &mut buffer, chunk)),
    )
    .await;
    flush_buffered_output(ctx, "start", &mut buffer);
    result
        .inspect_err(|_| emit_step(ctx, "start", "error", "install.start_failed"))
        .map_err(|error| error.param("stack_id", &row.id))?;
    emit_step(ctx, "start", "done", "install.start_done");
    stacks::current_summary(ctx, &row).await
}

fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} {}", UNITS[unit])
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

async fn measure_dir_size(path: &Path) -> AppResult<u64> {
    let mut total = 0u64;
    let mut stack = vec![path.to_path_buf()];

    while let Some(current) = stack.pop() {
        let meta = fs::symlink_metadata(&current)
            .await
            .map_err(|e| AppError::internal("appstore.data_dir_stat_failed").with_source(e))?;
        if meta.is_symlink() {
            continue;
        }
        if meta.is_file() {
            total = total.saturating_add(meta.len());
            continue;
        }

        let mut entries = fs::read_dir(&current)
            .await
            .map_err(|e| AppError::internal("appstore.data_dir_read_failed").with_source(e))?;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|e| AppError::internal("appstore.data_dir_entry_failed").with_source(e))?
        {
            stack.push(entry.path());
        }
    }
    Ok(total)
}

async fn upload_dir_recursive(
    host: &dyn HostExecutor,
    local: &Path,
    remote: &str,
    mut progress: impl FnMut(u64) + Send,
) -> AppResult<u64> {
    let mut total = 0;
    let mut stack = vec![(local.to_path_buf(), remote.to_owned())];
    while let Some((src, dst)) = stack.pop() {
        host.mkdir_all(&dst).await?;
        let mut entries = fs::read_dir(src).await?;
        while let Some(entry) = entries.next_entry().await? {
            let path = format!("{dst}/{}", entry.file_name().to_string_lossy());
            let kind = entry.file_type().await?;
            if kind.is_dir() {
                stack.push((entry.path(), path));
            } else if kind.is_file() {
                let base = total;
                total += host
                    .upload_file(&entry.path(), &path, &mut |n| progress(base + n))
                    .await?;
            }
        }
    }
    Ok(total)
}

async fn copy_data_dir_to_remote(
    ctx: &AppState,
    host: &dyn HostExecutor,
    local_dir: &Path,
    remote_dir: &str,
) -> AppResult<()> {
    debug!(target: "clover_lib::features::appstore", "measuring data dir for upload; local_dir={} remote_dir={}", local_dir.display(), remote_dir);
    let total_bytes = measure_dir_size(local_dir).await.unwrap_or(0);
    emit_step_with(
        ctx,
        "deploy",
        "running",
        if total_bytes > 0 {
            "install.data_copy_progress"
        } else {
            "install.data_copy_progress_unknown"
        },
        step_params([
            ("transferred", format_bytes(0)),
            ("total", format_bytes(total_bytes)),
            ("percent", "0".to_string()),
        ]),
    );
    let mut last_reported = 0u64;
    let uploaded = upload_dir_recursive(host, local_dir, remote_dir, |transferred| {
        if transferred < total_bytes && transferred.saturating_sub(last_reported) < DATA_UPLOAD_PROGRESS_BYTES {
            return;
        }
        last_reported = transferred;
        let percent = if total_bytes > 0 {
            ((transferred as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0)
        } else {
            0.0
        };
        emit_step_with(
            ctx,
            "deploy",
            "running",
            if total_bytes > 0 {
                "install.data_copy_progress"
            } else {
                "install.data_copy_progress_unknown"
            },
            step_params([
                ("transferred", format_bytes(transferred)),
                ("total", format_bytes(total_bytes)),
                ("percent", format!("{percent:.0}")),
            ]),
        );
    })
    .await?;
    info!(target: "clover_lib::features::appstore", "data dir uploaded; remote_dir={} bytes={}", remote_dir, uploaded);

    emit_step_with(
        ctx,
        "deploy",
        "running",
        if total_bytes > 0 {
            "install.data_copy_done"
        } else {
            "install.data_copy_done_unknown"
        },
        step_params([("total", format_bytes(total_bytes))]),
    );
    Ok(())
}
