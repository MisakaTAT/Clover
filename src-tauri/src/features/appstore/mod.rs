mod catalog;
pub(crate) mod commands;
pub(crate) mod runtime;
mod sync;
pub(crate) mod types;
use crate::utils::formatting::format_bytes_u64;
use crate::{AppState, transport::HostExecutor};
use log::{debug, info};
use std::collections::{BTreeMap, HashMap};
use std::{path::Path, sync::Arc};
use tokio::fs;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::events::{DeploymentFrame, DeploymentStep};
use crate::features::appstore::types::{
    AppDetail, AppListItem, AppstoreCacheInfo, AppstoreSettings, InstallApp, InstalledAppUpdate, UpgradeApp,
};
use crate::features::stacks::deployment;
use crate::{
    db,
    features::stacks,
    features::stacks::types::{CreateStackInput, StackEnvVar, StackSourceType},
    transport::EnvironmentContext,
};
use catalog::AppstoreRepo;
pub(super) use catalog::{default_appstore_settings, validate_sources};

const DATA_UPLOAD_PROGRESS_BYTES: u64 = 4 * 1024 * 1024;

#[cfg(test)]
pub(crate) async fn template_cache(ctx: &AppState, source_id: &str) -> AppResult<std::path::PathBuf> {
    let repo = AppstoreRepo::new(ctx);
    let sources = repo.load_settings().await?.sources;
    let source = sources.iter().find(|s| s.id == source_id).unwrap();
    Ok(repo.cache_dir_for_source(source).join("apps"))
}

pub async fn list_apps(ctx: &AppState, source_id: Option<&str>) -> AppResult<Arc<Vec<AppListItem>>> {
    let _read = ctx.runtime.appstore_files.read().await;
    let cache_key = source_id.unwrap_or("*");
    if let Some(apps) = ctx.runtime.cached_appstore_apps(cache_key) {
        return Ok(apps);
    }
    let start = std::time::Instant::now();
    let apps = Arc::new(AppstoreRepo::new(ctx).list_apps(source_id).await?);
    info!(
        "templates source={} apps={} parse_ms={}",
        cache_key,
        apps.len(),
        start.elapsed().as_millis()
    );
    ctx.runtime.cache_appstore_apps(cache_key, apps.clone());
    Ok(apps)
}

pub async fn get_appstore_settings(ctx: &AppState) -> AppResult<AppstoreSettings> {
    AppstoreRepo::new(ctx).load_settings().await
}

#[derive(serde::Deserialize, serde::Serialize)]
struct InstalledTemplate {
    source_id: String,
    app_key: String,
    version: String,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}

fn installed_template(row: &db::stacks::Stack) -> Option<InstalledTemplate> {
    if row.source_type != "appstore" {
        return None;
    }
    let meta: InstalledTemplate = serde_json::from_str(row.source_meta_json.as_deref()?).ok()?;
    (!meta.source_id.trim().is_empty() && !meta.app_key.trim().is_empty() && !meta.version.trim().is_empty())
        .then_some(meta)
}

pub async fn list_appstore_updates(ctx: &AppState, env_id: &str) -> AppResult<Vec<InstalledAppUpdate>> {
    let _read = ctx.runtime.appstore_files.read().await;
    let repo = AppstoreRepo::new(ctx);
    let sources = repo.load_settings().await?.sources;
    let mut cache = HashMap::new();
    let mut updates = Vec::new();
    for row in db::stacks::list(&ctx.db, env_id).await? {
        let Some(meta) = installed_template(&row) else { continue };
        let Some(source) = sources.iter().find(|s| s.id == meta.source_id && s.enabled) else {
            continue;
        };
        let key = (meta.source_id.clone(), meta.app_key.clone());
        let versions = match cache.entry(key) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                let result = repo.versions(source, &meta.app_key).await.unwrap_or_else(|e| {
                    log::warn!("cannot load template versions for {}: {}", meta.app_key, e.code);
                    None
                });
                entry.insert(result)
            }
        };
        let Some((name, versions)) = versions else { continue };
        let available_versions: Vec<_> = versions
            .iter()
            .filter(|version| catalog::is_upgrade(&meta.version, version))
            .cloned()
            .collect();
        if let Some(latest) = available_versions.first() {
            updates.push(InstalledAppUpdate {
                stack_id: row.id,
                stack_name: row.name,
                source_id: meta.source_id,
                app_key: meta.app_key,
                app_name: name.clone(),
                installed_version: meta.version,
                latest_version: latest.clone(),
                available_versions,
            });
        }
    }
    Ok(updates)
}

pub async fn update_appstore_settings(ctx: &AppState, settings: AppstoreSettings) -> AppResult<AppstoreSettings> {
    let _sync = ctx.runtime.appstore_sync.lock().await;
    let _write = ctx.runtime.appstore_files.write().await;
    let saved = AppstoreRepo::new(ctx).save_settings(settings).await?;
    ctx.runtime.invalidate_appstore_apps(None);
    Ok(saved)
}

pub async fn get_appstore_cache_info(ctx: &AppState) -> AppResult<AppstoreCacheInfo> {
    AppstoreRepo::new(ctx).get_cache_info().await
}

pub async fn clear_appstore_cache(ctx: &AppState) -> AppResult<()> {
    let _sync = ctx.runtime.appstore_sync.lock().await;
    let _write = ctx.runtime.appstore_files.write().await;
    AppstoreRepo::new(ctx).clear_cache().await?;
    ctx.runtime.invalidate_appstore_apps(None);
    Ok(())
}

pub async fn get_app_detail(ctx: &AppState, source_id: &str, app_key: &str) -> AppResult<AppDetail> {
    let _read = ctx.runtime.appstore_files.read().await;
    AppstoreRepo::new(ctx).get_app_detail(source_id, app_key).await
}

pub async fn get_app_icon(ctx: &AppState, source_id: &str, app_key: &str) -> AppResult<String> {
    let _read = ctx.runtime.appstore_files.read().await;
    AppstoreRepo::new(ctx).get_app_icon(source_id, app_key).await
}

fn emit_step(step: &str, status: &str, message_code: &str) {
    emit_step_with(step, status, message_code, BTreeMap::new());
}

/// 带插值参数的版本，例如上传进度里的字节数
fn emit_step_with(step: &str, status: &str, message_code: &str, params: BTreeMap<String, String>) {
    deployment::emit(DeploymentFrame::Step(DeploymentStep {
        step: step.to_string(),
        status: status.to_string(),
        message_code: message_code.to_string(),
        params,
    }));
}

fn step_params<const N: usize>(pairs: [(&str, String); N]) -> BTreeMap<String, String> {
    pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect()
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
                deployment::stop_receiver(),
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

async fn read_template(version_dir: &Path) -> AppResult<String> {
    // Compose interpolates from .env. Substituting values into YAML here would
    // persist passwords in plaintext and make future env edits ineffective.
    let template = version_dir.join("docker-compose.yml");
    async {
        if !fs::symlink_metadata(&template).await?.is_file() {
            return Err(std::io::Error::from(std::io::ErrorKind::InvalidInput));
        }
        fs::read_to_string(template).await
    }
    .await
    .map_err(|e| {
        emit_step("prepare", "error", "install.template_read_failed");
        AppError::internal("appstore.compose_template_read_failed").with_source(e)
    })
}

pub async fn install_app(ctx: &AppState, env_id: &str, req: &InstallApp) -> AppResult<String> {
    let files = ctx.runtime.appstore_files.read().await;
    let repo = AppstoreRepo::new(ctx);
    let (source_id, version_dir) = repo
        .resolve_version_dir(&req.source_id, &req.app_key, &req.version)
        .await?;
    emit_step("prepare", "running", "install.prepare_running");
    stacks::config::validate_env_values(&req.env_values)
        .inspect_err(|_| emit_step("prepare", "error", "install.env_validate_failed"))?;
    let compose_yaml = read_template(&version_dir).await?;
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
        .inspect_err(|_| emit_step("prepare", "error", "install.env_validate_failed"))?;
    env_vars.sort_by(|a, b| a.key.cmp(&b.key));
    deployment::check()?;
    let env = ctx.environment_context(env_id).await?;
    let host = env.executor.as_ref();
    let mut input = CreateStackInput {
        name: req.stack_name.clone().unwrap_or_else(|| default_name(&req.app_key)),
        compose_yaml,
        env_vars,
        working_dir: None,
        compose_file: None,
    };
    stacks::config::validate_name(&input.name)?;
    stacks::compose::cli(&env)
        .await
        .inspect_err(|_| emit_step("prepare", "error", "install.start_failed"))?;
    emit_step("prepare", "done", "install.prepare_done");

    emit_step("deploy", "running", "install.deploy_running");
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
    let (mut row, mut backup) =
        prepared.inspect_err(|_| emit_step("deploy", "error", "install.compose_upload_failed"))?;
    row.source_meta_json =
        Some(serde_json::json!({"source_id":source_id,"app_key":req.app_key,"version":req.version}).to_string());
    // A prepared stack must remain manageable even if Compose fails before creating a container.
    let register: AppResult<()> = async {
        deployment::check()?;
        let data = version_dir.join("data");
        if catalog::is_directory(&data).await? {
            emit_step("deploy", "running", "install.data_copy_running");
            copy_data_dir_to_remote(&mut backup, host, &data, &format!("{}/data", row.working_dir))
                .await
                .inspect_err(|_| emit_step("deploy", "error", "install.data_copy_failed"))?;
        }
        drop(files);
        emit_step("deploy", "done", "install.deploy_done");

        deployment::check()?;
        emit_step("network", "running", "install.network_running");
        ensure_network(&env, &row.working_dir, &row.compose_yaml)
            .await
            .inspect_err(|_| emit_step("network", "error", "install.network_failed"))?;
        emit_step("network", "done", "install.network_done");

        deployment::check()?;
        db::stacks::insert(&ctx.db, &row)
            .await
            .inspect_err(|_| emit_step("start", "error", "install.start_failed"))
    }
    .await;
    if let Err(error) = register {
        return Err(backup.rollback(host, error).await);
    }

    deployment::emit(DeploymentFrame::Registered(row.id.clone()));
    emit_step("start", "running", "install.start_running");
    let result = stacks::compose::run(ctx, &env, &row, stacks::compose::Action::Up).await;
    result
        .inspect_err(|_| emit_step("start", "error", "install.start_failed"))
        .map_err(|error| error.param("stack_id", &row.id))?;
    emit_step("start", "done", "install.start_done");
    Ok(row.id)
}

pub(crate) async fn upgrade_app(ctx: &AppState, env_id: &str, req: &UpgradeApp) -> AppResult<()> {
    crate::features::activity::audited(
        ctx,
        Some(env_id),
        "stack",
        Some(&req.stack_id),
        "upgrade",
        upgrade_locked(ctx, env_id, req),
    )
    .await
}

fn upgrade_vars(mut vars: Vec<StackEnvVar>, values: &HashMap<String, String>) -> Vec<StackEnvVar> {
    let mut added = values.clone();
    for var in &mut vars {
        if let Some(value) = added.remove(&var.key) {
            var.value = value;
        }
    }
    // New keys follow the install policy. Existing keys keep their visibility.
    vars.extend(added.into_iter().map(|(key, value)| StackEnvVar {
        key,
        value,
        secret: true,
    }));
    vars.sort_by(|a, b| a.key.cmp(&b.key));
    vars
}

async fn upgrade_locked(ctx: &AppState, env_id: &str, req: &UpgradeApp) -> AppResult<()> {
    let mut row = stacks::load(ctx, env_id, &req.stack_id).await?;
    let mut meta = installed_template(&row).ok_or_else(|| AppError::validation("appstore.invalid_installation"))?;
    if !catalog::is_upgrade(&meta.version, &req.version) {
        return Err(AppError::conflict("appstore.upgrade_version_invalid"));
    }
    let files = ctx.runtime.appstore_files.read().await;
    let repo = AppstoreRepo::new(ctx);
    let source = repo.source(&meta.source_id).await?;
    if !source.enabled {
        return Err(AppError::conflict("appstore.source_disabled").param("source_id", &meta.source_id));
    }
    let version_dir = repo.version_dir(&source, &meta.app_key, &req.version).await?;
    row.compose_yaml = read_template(&version_dir).await?;
    meta.version.clone_from(&req.version);
    row.source_meta_json = Some(serde_json::to_string(&meta)?);

    let vars = upgrade_vars(stacks::config::decode(ctx, row.env_enc.as_deref())?, &req.env_values);
    runtime::validate_install(&row.compose_yaml, &vars)?;
    let env = ctx.environment_context(env_id).await?;
    stacks::compose::cli(&env).await?;
    let host = env.executor.as_ref();
    deployment::step("deploy");
    let mut backup = deployment::stage_upgrade(ctx, host, &mut row, &vars).await?;
    let result = async {
        let data = version_dir.join("data");
        if catalog::is_directory(&data).await? {
            copy_data_dir_to_remote(&mut backup, host, &data, &format!("{}/data", row.working_dir)).await?;
        }
        if runtime::detect(&row.compose_yaml).is_some() {
            let script = format!("{}/run.sh", row.working_dir);
            if !host.file_exists(&script).await? {
                let helper = version_dir.join("run.sh");
                if !fs::symlink_metadata(&helper).await.is_ok_and(|m| m.is_file()) {
                    return Err(AppError::validation("appstore.runtime_script_missing"));
                }
                if host
                    .upload_file_if_missing(&helper, &script, &mut |_| {})
                    .await?
                    .is_some()
                {
                    backup.track_new_file(script);
                }
            }
        }
        drop(files);
        deployment::check()?;
        deployment::step("network");
        ensure_network(&env, &row.working_dir, &row.compose_yaml).await?;
        stacks::compose::run(ctx, &env, &row, stacks::compose::Action::PullRedeploy).await?;
        row.updated_at = db::now();
        if !db::stacks::update(&ctx.db, &row).await? {
            return Err(AppError::not_found("stack.not_found"));
        }
        Ok(())
    }
    .await;
    if let Err(error) = result {
        return Err(backup.rollback(host, error).await);
    }
    deployment::emit(DeploymentFrame::Saved);
    Ok(())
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
    backup: &mut stacks::ConfigBackup,
    host: &dyn HostExecutor,
    local: &Path,
    remote: &str,
    mut progress: impl FnMut(u64) + Send,
) -> AppResult<u64> {
    let mut total = 0;
    let mut stack = vec![(local.to_path_buf(), remote.to_owned())];
    while let Some((src, dst)) = stack.pop() {
        deployment::check()?;
        if !host.dir_exists(&dst).await? {
            host.mkdir_all(&dst).await?;
        }
        let mut entries = fs::read_dir(src).await?;
        while let Some(entry) = entries.next_entry().await? {
            let path = format!("{dst}/{}", entry.file_name().to_string_lossy());
            let kind = entry.file_type().await?;
            if kind.is_dir() {
                stack.push((entry.path(), path));
            } else if kind.is_file() {
                deployment::check()?;
                // Seed missing files only. Never replace or roll back user data.
                let base = total;
                if let Some(size) = host
                    .upload_file_if_missing(&entry.path(), &path, &mut |n| progress(base + n))
                    .await?
                {
                    backup.track_new_file(path);
                    total += size;
                }
            }
        }
    }
    Ok(total)
}

async fn copy_data_dir_to_remote(
    backup: &mut stacks::ConfigBackup,
    host: &dyn HostExecutor,
    local_dir: &Path,
    remote_dir: &str,
) -> AppResult<()> {
    debug!(target: "clover_lib::features::appstore", "measuring data dir for upload; local_dir={} remote_dir={}", local_dir.display(), remote_dir);
    let total_bytes = deployment::interruptible(measure_dir_size(local_dir)).await?;
    let report_progress = |transferred: u64| {
        let percent = if total_bytes > 0 {
            ((transferred as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0)
        } else {
            0.0
        };
        emit_step_with(
            "deploy",
            "running",
            "install.data_copy_progress",
            step_params([
                ("transferred", format_bytes_u64(transferred)),
                ("total", format_bytes_u64(total_bytes)),
                ("percent", format!("{percent:.0}")),
            ]),
        );
    };
    report_progress(0);
    let mut last_reported = 0u64;
    let uploaded = upload_dir_recursive(backup, host, local_dir, remote_dir, |transferred| {
        if transferred < total_bytes && transferred.saturating_sub(last_reported) < DATA_UPLOAD_PROGRESS_BYTES {
            return;
        }
        last_reported = transferred;
        report_progress(transferred);
    })
    .await?;
    info!(target: "clover_lib::features::appstore", "data dir uploaded; remote_dir={} bytes={}", remote_dir, uploaded);

    emit_step_with(
        "deploy",
        "running",
        "install.data_copy_done",
        step_params([("total", format_bytes_u64(uploaded))]),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrade_keeps_existing_env_visibility_and_custom_values() {
        let existing = vec![
            StackEnvVar {
                key: "PORT".into(),
                value: "80".into(),
                secret: false,
            },
            StackEnvVar {
                key: "TOKEN".into(),
                value: "old".into(),
                secret: true,
            },
            StackEnvVar {
                key: "CUSTOM".into(),
                value: "keep".into(),
                secret: false,
            },
        ];
        let values = HashMap::from([
            ("PORT".into(), "8080".into()),
            ("TOKEN".into(), "changed".into()),
            ("NEW".into(), "added".into()),
        ]);
        let vars = upgrade_vars(existing, &values);
        let result: Vec<_> = vars
            .iter()
            .map(|v| (v.key.as_str(), v.value.as_str(), v.secret))
            .collect();
        assert_eq!(
            result,
            [
                ("CUSTOM", "keep", false),
                ("NEW", "added", true),
                ("PORT", "8080", false),
                ("TOKEN", "changed", true)
            ]
        );
    }
}
