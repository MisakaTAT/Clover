pub(crate) mod app_update;
pub(crate) mod commands;
pub(crate) mod daemon_types;
pub(crate) mod dashboard_types;
pub(crate) mod info_types;
use crate::features::system::daemon_types::{DaemonSettings, DaemonUpdate};
use crate::features::system::info_types::DockerEngineInfo;
use crate::{
    AppState,
    docker::client::map_bollard_error,
    features::environments::types::EnvironmentConnection,
    transport::{DockerEndpoint, EnvironmentContext, HostExecutor},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use bollard::models::SystemInfo;
use log::{debug, info, warn};
use std::sync::Arc;

use crate::error::{AppError, AppResult};
use crate::scripts::{
    DOCKER_CHECK_SOCKET_SH, DOCKER_CHECK_TCP_SH, DOCKER_READ_DAEMON_CONFIG_SH, SYSTEM_RESTART_WITH_PASSWORD_SH,
    SYSTEM_RESTART_WITHOUT_PASSWORD_SH, SYSTEM_WRITE_DAEMON_FROM_TEMP_WITH_PASSWORD_SH,
    SYSTEM_WRITE_DAEMON_FROM_TEMP_WITHOUT_PASSWORD_SH, render, render_shell,
};
use crate::utils::formatting::format_bytes_i64;
use uuid::Uuid;

const ERR_BAD_SUDO_PASSWORD: &str = "__ERR_BAD_SUDO_PASSWORD__";
const ERR_BAD_SU_PASSWORD: &str = "__ERR_BAD_SU_PASSWORD__";
const ERR_NO_MANAGER: &str = "__ERR_NO_MANAGER__";
const ERR_SYSTEMCTL: &str = "__ERR_SYSTEMCTL__";
const ERR_RC_SERVICE: &str = "__ERR_RC_SERVICE__";
const ERR_SERVICE_OP: &str = "__ERR_SERVICE_OP__";
const ERR_SUDO_NONINTERACTIVE: &str = "__ERR_SUDO_NONINTERACTIVE__";
const ERR_NO_SUDO: &str = "__ERR_NO_SUDO__";

#[derive(Debug, Default, serde::Deserialize, serde::Serialize)]
#[serde(default)]
struct DaemonConfig {
    #[serde(rename = "registry-mirrors", skip_serializing_if = "Option::is_none")]
    registry_mirrors: Option<Vec<String>>,
    #[serde(rename = "log-driver", skip_serializing_if = "Option::is_none")]
    log_driver: Option<String>,
    #[serde(rename = "log-opts", skip_serializing_if = "Option::is_none")]
    log_opts: Option<std::collections::HashMap<String, String>>,
    #[serde(rename = "live-restore", skip_serializing_if = "Option::is_none")]
    live_restore: Option<bool>,
    #[serde(rename = "exec-opts", skip_serializing_if = "Option::is_none")]
    exec_opts: Option<Vec<String>>,
    #[serde(rename = "hosts", skip_serializing_if = "Option::is_none")]
    hosts: Option<Vec<String>>,
    #[serde(flatten)]
    extra: std::collections::BTreeMap<String, serde_json::Value>,
}

async fn read_daemon_config(host: &dyn HostExecutor) -> AppResult<DaemonConfig> {
    let raw = host
        .exec(DOCKER_READ_DAEMON_CONFIG_SH)
        .await?
        .checked()
        .map_err(|e| AppError::unavailable("daemon.read_failed").with_source(e))?;
    DaemonConfig::parse(&raw)
}

impl DaemonConfig {
    fn parse(raw: &str) -> AppResult<Self> {
        serde_json::from_str(raw).map_err(|e| AppError::validation("daemon.config_invalid").with_source(e))
    }

    fn apply(&mut self, params: &DaemonUpdate) {
        let mirrors: Vec<_> = params
            .mirror_urls
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect();
        self.registry_mirrors = (!mirrors.is_empty()).then_some(mirrors);
        self.live_restore = params.live_restore.then_some(true);

        let mut exec_opts = self.exec_opts.take().unwrap_or_default();
        exec_opts.retain(|opt| !opt.starts_with("native.cgroupdriver="));
        let cgroup = params.cgroup_driver.trim();
        if !cgroup.is_empty() {
            exec_opts.push(format!("native.cgroupdriver={cgroup}"));
        }
        self.exec_opts = (!exec_opts.is_empty()).then_some(exec_opts);

        // The form edits only the primary endpoint. Preserve additional listeners.
        let socket = params.socket_path.trim();
        let mut hosts = self.hosts.take().unwrap_or_default();
        if socket.is_empty() && hosts.len() <= 1 {
            hosts.clear();
        } else {
            let primary = if socket.is_empty() {
                "unix:///var/run/docker.sock"
            } else {
                socket
            };
            if let Some(first) = hosts.first_mut() {
                *first = primary.to_owned();
            } else {
                hosts.push(primary.to_owned());
            }
        }
        self.hosts = (!hosts.is_empty()).then_some(hosts);

        if params.log_rotation {
            let opts = self.log_opts.get_or_insert_with(Default::default);
            let size = params.log_max_size.trim();
            let count = params.log_max_file.trim();
            opts.insert("max-size".into(), if size.is_empty() { "10m" } else { size }.to_owned());
            opts.insert("max-file".into(), if count.is_empty() { "3" } else { count }.to_owned());
            self.log_driver.get_or_insert_with(|| "json-file".into());
        } else if let Some(opts) = self.log_opts.as_mut() {
            opts.remove("max-size");
            opts.remove("max-file");
            if opts.is_empty() {
                self.log_opts = None;
            }
        }
    }
}

fn map_restart_error(err: AppError) -> AppError {
    let detail = err.detail.clone().unwrap_or_else(|| err.code.clone());
    if detail.contains(ERR_BAD_SUDO_PASSWORD) {
        return AppError::auth("system.sudo_password_invalid");
    }
    if detail.contains(ERR_BAD_SU_PASSWORD) {
        return AppError::auth("system.su_password_invalid");
    }
    if detail.contains(ERR_NO_MANAGER) {
        return AppError::unavailable("system.service_manager_missing");
    }
    if detail.contains(ERR_SUDO_NONINTERACTIVE) {
        return AppError::permission("system.sudo_password_required");
    }
    if detail.contains(ERR_NO_SUDO) {
        return AppError::permission("system.sudo_unavailable");
    }
    if detail.contains(ERR_SYSTEMCTL) {
        return AppError::unavailable("system.service_restart_failed").retryable(true);
    }
    if detail.contains(ERR_RC_SERVICE) || detail.contains(ERR_SERVICE_OP) {
        return AppError::unavailable("system.service_operation_failed").retryable(true);
    }
    AppError::internal("system.restart_failed").with_detail(detail)
}

/// sudo 密码走标准输入，不进命令行（远端 `ps` 可见）
fn sudo_password_stdin(password: &str) -> Vec<u8> {
    let mut stdin = STANDARD.encode(password).into_bytes();
    stdin.push(b'\n');
    stdin
}

async fn restart_docker_service(host: &dyn HostExecutor, env_id: &str, sudo_password: Option<String>) -> AppResult<()> {
    let sudo_password = sudo_password.filter(|s| !s.is_empty());
    info!(target: "clover_lib::features::system", "restarting docker service; env_id={} use_sudo_password={}", env_id, sudo_password.is_some());
    let restart_cmd = if sudo_password.is_some() {
        render(
            SYSTEM_RESTART_WITH_PASSWORD_SH,
            &[
                ("__ERR_BAD_SUDO_PASSWORD__", ERR_BAD_SUDO_PASSWORD),
                ("__ERR_BAD_SU_PASSWORD__", ERR_BAD_SU_PASSWORD),
                ("__ERR_SYSTEMCTL__", ERR_SYSTEMCTL),
                ("__ERR_RC_SERVICE__", ERR_RC_SERVICE),
                ("__ERR_SERVICE_OP__", ERR_SERVICE_OP),
                ("__ERR_NO_MANAGER__", ERR_NO_MANAGER),
            ],
        )
    } else {
        render(
            SYSTEM_RESTART_WITHOUT_PASSWORD_SH,
            &[
                ("__ERR_SUDO_NONINTERACTIVE__", ERR_SUDO_NONINTERACTIVE),
                ("__ERR_NO_SUDO__", ERR_NO_SUDO),
                ("__ERR_SYSTEMCTL__", ERR_SYSTEMCTL),
                ("__ERR_RC_SERVICE__", ERR_RC_SERVICE),
                ("__ERR_SERVICE_OP__", ERR_SERVICE_OP),
                ("__ERR_NO_MANAGER__", ERR_NO_MANAGER),
            ],
        )
    };
    run_admin(host, &restart_cmd, sudo_password.as_deref()).await?;
    info!(target: "clover_lib::features::system", "docker service restarted; env_id={}", env_id);
    Ok(())
}

async fn run_admin(host: &dyn HostExecutor, cmd: &str, password: Option<&str>) -> AppResult<()> {
    let output = match password {
        Some(password) => host.exec_with_stdin(cmd, &sudo_password_stdin(password)).await?,
        None => host.exec(cmd).await?,
    };
    output.checked().map_err(map_restart_error)?;
    Ok(())
}

async fn fetch_docker_engine_info(env: &EnvironmentContext) -> AppResult<DockerEngineInfo> {
    let docker = env.docker.docker().await?;
    let client_version = docker.client_version();
    let api_version = format!("{}.{}", client_version.major_version, client_version.minor_version);
    let v: SystemInfo = docker.info().await.map_err(map_bollard_error)?;
    let flatten_pairs = |pairs: Option<Vec<Vec<String>>>| -> Vec<String> {
        pairs
            .unwrap_or_default()
            .into_iter()
            .filter_map(|pair| {
                if pair.is_empty() {
                    None
                } else if pair.len() == 1 {
                    Some(pair[0].clone())
                } else {
                    Some(format!("{}: {}", pair[0], pair[1]))
                }
            })
            .collect()
    };
    let containers = v.containers.unwrap_or(0);
    let containers_running = v.containers_running.unwrap_or(0);
    let containers_paused = v.containers_paused.unwrap_or(0);
    let containers_stopped = v.containers_stopped.unwrap_or(0);
    let images = v.images.unwrap_or(0);
    let ncpu = v.ncpu.unwrap_or(0);
    let warning_details = v.warnings.clone().unwrap_or_default();
    let warnings = warning_details.len() as i64;
    let total = containers.max(0) as f64;
    let pct = |value: i64| {
        if total <= 0.0 {
            0.0
        } else {
            ((value.max(0) as f64 / total) * 100.0).clamp(0.0, 100.0)
        }
    };
    Ok(DockerEngineInfo {
        containers: containers.to_string(),
        containers_running: containers_running.to_string(),
        containers_paused: containers_paused.to_string(),
        containers_stopped: containers_stopped.to_string(),
        images: images.to_string(),
        containers_running_percent: pct(containers_running),
        containers_paused_percent: pct(containers_paused),
        containers_stopped_percent: pct(containers_stopped),
        server_version: v.server_version.unwrap_or_default(),
        api_version,
        name: v.name.unwrap_or_default(),
        ncpu: ncpu.to_string(),
        mem_total: format_bytes_i64(v.mem_total.unwrap_or(0)),
        os: v.operating_system.unwrap_or_default(),
        os_version: v.os_version.unwrap_or_default(),
        kernel_version: v.kernel_version.unwrap_or_default(),
        architecture: v.architecture.unwrap_or_default(),
        storage_driver: v.driver.unwrap_or_default(),
        warnings: warnings.to_string(),
        warning_details,
        docker_root_dir: v.docker_root_dir.unwrap_or_default(),
        logging_driver: v.logging_driver.unwrap_or_default(),
        cgroup_driver: v.cgroup_driver.map(|value| value.to_string()).unwrap_or_default(),
        cgroup_version: v.cgroup_version.map(|value| value.to_string()).unwrap_or_default(),
        os_type: v.os_type.unwrap_or_default(),
        system_time: v.system_time.unwrap_or_default(),
        default_runtime: v.default_runtime.unwrap_or_default(),
        runtimes: v.runtimes.map(|value| value.into_keys().collect()).unwrap_or_default(),
        security_options: v.security_options.unwrap_or_default(),
        live_restore_enabled: v.live_restore_enabled.unwrap_or(false),
        experimental_build: v.experimental_build.unwrap_or(false),
        debug: v.debug.unwrap_or(false),
        ipv4_forwarding: v.ipv4_forwarding.unwrap_or(false),
        http_proxy: v.http_proxy.unwrap_or_default(),
        https_proxy: v.https_proxy.unwrap_or_default(),
        no_proxy: v.no_proxy.unwrap_or_default(),
        memory_limit: v.memory_limit.unwrap_or(false),
        swap_limit: v.swap_limit.unwrap_or(false),
        cpu_cfs_period: v.cpu_cfs_period.unwrap_or(false),
        cpu_cfs_quota: v.cpu_cfs_quota.unwrap_or(false),
        cpu_shares: v.cpu_shares.unwrap_or(false),
        cpu_set: v.cpu_set.unwrap_or(false),
        pids_limit: v.pids_limit.unwrap_or(false),
        oom_kill_disable: v.oom_kill_disable.unwrap_or(false),
        labels: v.labels.unwrap_or_default(),
        storage_driver_status: flatten_pairs(v.driver_status),
        volume_plugins: v
            .plugins
            .as_ref()
            .and_then(|value| value.volume.clone())
            .unwrap_or_default(),
        network_plugins: v
            .plugins
            .as_ref()
            .and_then(|value| value.network.clone())
            .unwrap_or_default(),
        authorization_plugins: v
            .plugins
            .as_ref()
            .and_then(|value| value.authorization.clone())
            .unwrap_or_default(),
        log_plugins: v
            .plugins
            .as_ref()
            .and_then(|value| value.log.clone())
            .unwrap_or_default(),
        firewall_driver: v
            .firewall_backend
            .as_ref()
            .and_then(|value| value.driver.clone())
            .unwrap_or_default(),
        firewall_info: flatten_pairs(v.firewall_backend.and_then(|value| value.info)),
    })
}

pub async fn get_docker_info(ctx: &Arc<AppState>, env_id: String) -> AppResult<DockerEngineInfo> {
    debug!(target: "clover_lib::features::system", "fetching docker info; env_id={}", env_id);
    let env = ctx.environment_context(&env_id).await?;
    let info = fetch_docker_engine_info(&env).await?;
    info!(target: "clover_lib::features::system", "fetched docker info; env_id={} version={} containers={} images={}", env_id, info.server_version, info.containers, info.images);
    Ok(info)
}

pub async fn check_docker_access(ctx: &Arc<AppState>, env_id: String) -> AppResult<DockerEngineInfo> {
    info!(target: "clover_lib::features::system", "checking docker access; env_id={}", env_id);
    let env = ctx.environment_context(&env_id).await?;
    match fetch_docker_engine_info(&env).await {
        Ok(info) => {
            info!(target: "clover_lib::features::system", "docker access check succeeded; env_id={} api_version={}", env_id, info.api_version);
            Ok(info)
        }
        Err(e) => {
            if e.is_host_key() {
                return Err(e);
            }
            let config = super::environments::get_environment(ctx, &env_id).await?;
            let endpoint = match config.connection {
                EnvironmentConnection::Ssh {
                    docker_host_override: Some(raw),
                    ..
                } if !raw.trim().is_empty() => crate::transport::ssh::remote_endpoint(&raw).ok(),
                EnvironmentConnection::Ssh { .. } => {
                    let raw = env.executor.exec(DOCKER_READ_DAEMON_CONFIG_SH).await?;
                    crate::transport::ssh::daemon_endpoint(&raw.stdout).ok()
                }
                _ => return Err(e),
            };
            warn!(target: "clover_lib::features::system", "docker access check failed; env_id={} code={} message={} detail={:?} endpoint={:?}", env_id, e.code, e, e.detail, endpoint);
            match endpoint {
                Some(DockerEndpoint::Unix { path }) => {
                    let diag = env
                        .executor
                        .exec(&render_shell(
                            DOCKER_CHECK_SOCKET_SH,
                            &[],
                            &[("__SOCKET_PATH__", &path)],
                        ))
                        .await
                        .map(|out| out.stdout)
                        .unwrap_or_default();
                    match diag.trim() {
                        "no_docker" => Err(AppError::unavailable("docker.unavailable").param("path", path)),
                        "no_permission" => Err(AppError::permission("docker.permission_denied").param("path", path)),
                        _ => Err(AppError::unavailable("docker.connect_failed")
                            .with_detail(e.detail.unwrap_or(e.code))
                            .retryable(true)),
                    }
                }
                Some(DockerEndpoint::Tcp { host, port }) => {
                    let port_str = port.to_string();
                    let diag = env
                        .executor
                        .exec(&render_shell(
                            DOCKER_CHECK_TCP_SH,
                            &[("__PORT__", &port_str)],
                            &[("__HOST__", &host)],
                        ))
                        .await
                        .map(|out| out.stdout)
                        .unwrap_or_default();
                    match diag.trim() {
                        "no_docker" => Err(AppError::unavailable("docker.tcp_unreachable")
                            .param("host", host)
                            .param("port", port)),
                        _ => Err(AppError::unavailable("docker.connect_failed")
                            .with_detail(e.detail.unwrap_or(e.code))
                            .retryable(true)),
                    }
                }
                _ => Err(AppError::unavailable("docker.connect_failed")
                    .with_detail(e.detail.unwrap_or(e.code))
                    .retryable(true)),
            }
        }
    }
}

pub async fn get_docker_daemon_settings(ctx: &Arc<AppState>, env_id: String) -> AppResult<DaemonSettings> {
    debug!(target: "clover_lib::features::system", "fetching docker daemon settings; env_id={}", env_id);
    let env = ctx.environment_context(&env_id).await?;
    let cfg = read_daemon_config(env.executor.as_ref()).await?;

    let mirror_url = cfg.registry_mirrors.clone().unwrap_or_default();
    let cgroup_driver = cfg
        .exec_opts
        .as_deref()
        .and_then(|opts| opts.iter().find(|s| s.starts_with("native.cgroupdriver=")))
        .map(|s| s.trim_start_matches("native.cgroupdriver=").to_string())
        .unwrap_or_default();
    let socket_path = cfg
        .hosts
        .as_deref()
        .and_then(|hosts| hosts.first())
        .cloned()
        .unwrap_or_else(|| "unix:///var/run/docker.sock".to_string());
    let log_max_size = cfg
        .log_opts
        .as_ref()
        .and_then(|m| m.get("max-size").cloned())
        .unwrap_or_else(|| "10m".to_string());
    let log_max_file = cfg
        .log_opts
        .as_ref()
        .and_then(|m| m.get("max-file").cloned())
        .unwrap_or_else(|| "3".to_string());
    let log_rotation = cfg
        .log_opts
        .as_ref()
        .is_some_and(|m| m.contains_key("max-size") || m.contains_key("max-file"));

    let settings = DaemonSettings {
        mirror_urls: mirror_url,
        log_rotation,
        log_max_size,
        log_max_file,
        live_restore: cfg.live_restore.unwrap_or(false),
        cgroup_driver,
        socket_path,
    };
    info!(target: "clover_lib::features::system", "fetched docker daemon settings; env_id={} mirrors={} live_restore={} log_rotation={} socket_path={}", env_id, settings.mirror_urls.len(), settings.live_restore, settings.log_rotation, settings.socket_path);
    Ok(settings)
}

pub async fn update_docker_daemon_settings(ctx: &Arc<AppState>, env_id: String, params: DaemonUpdate) -> AppResult<()> {
    info!(
        target: "clover_lib::features::system",
        "updating docker daemon settings; env_id={} mirrors={} live_restore={} log_rotation={} cgroup_driver_set={} socket_path_set={} sudo_password_provided={}",
        env_id,
        params.mirror_urls.iter().filter(|s| !s.trim().is_empty()).count(),
        params.live_restore,
        params.log_rotation,
        !params.cgroup_driver.trim().is_empty(),
        !params.socket_path.trim().is_empty(),
        params.sudo_password.as_ref().is_some_and(|s| !s.is_empty())
    );
    let _guard = ctx.runtime.deployments.acquire(&env_id).await;
    let env = ctx.environment_context(&env_id).await?;
    let mut cfg = read_daemon_config(env.executor.as_ref()).await?;

    cfg.apply(&params);

    let json =
        serde_json::to_string_pretty(&cfg).map_err(|e| AppError::internal("daemon.serialize_failed").with_source(e))?;
    let host = env.executor.as_ref();
    let folder = format!("{}/clover/system/docker", host.home_dir().await?);
    host.mkdir_all(&folder).await?;
    let remote_tmp_path = format!("{folder}/daemon-{}.json.tmp", Uuid::new_v4());
    host.write_file(&remote_tmp_path, json.as_bytes()).await?;
    let sudo_password = params.sudo_password.as_deref().filter(|value| !value.is_empty());
    let write_cmd = if sudo_password.is_some() {
        render_shell(
            SYSTEM_WRITE_DAEMON_FROM_TEMP_WITH_PASSWORD_SH,
            &[
                ("__ERR_BAD_SUDO_PASSWORD__", ERR_BAD_SUDO_PASSWORD),
                ("__ERR_BAD_SU_PASSWORD__", ERR_BAD_SU_PASSWORD),
                ("__ERR_NO_SUDO__", ERR_NO_SUDO),
            ],
            &[("__TMP_PATH__", &remote_tmp_path)],
        )
    } else {
        render_shell(
            SYSTEM_WRITE_DAEMON_FROM_TEMP_WITHOUT_PASSWORD_SH,
            &[
                ("__ERR_SUDO_NONINTERACTIVE__", ERR_SUDO_NONINTERACTIVE),
                ("__ERR_NO_SUDO__", ERR_NO_SUDO),
            ],
            &[("__TMP_PATH__", &remote_tmp_path)],
        )
    };
    run_admin(host, &write_cmd, sudo_password).await?;
    ctx.transports.invalidate(&env_id);
    info!(target: "clover_lib::features::system", "docker daemon settings updated; env_id={}", env_id);
    Ok(())
}

pub async fn restart_docker_daemon(
    ctx: &Arc<AppState>,
    env_id: String,
    sudo_password: Option<String>,
) -> AppResult<()> {
    info!(target: "clover_lib::features::system", "restart docker daemon requested; env_id={}", env_id);
    let _guard = ctx.runtime.deployments.acquire(&env_id).await;
    let env = ctx.environment_context(&env_id).await?;
    restart_docker_service(env.executor.as_ref(), &env_id, sudo_password).await?;
    ctx.transports.invalidate(&env_id);
    Ok(())
}

mod dashboard;
mod disk_usage;
mod host;
mod host_network;
pub use dashboard::get_dashboard_summary;
pub use disk_usage::get_docker_disk_usage;
pub(crate) use host::HostSampler;
pub use host::{get_host_disk_usage, get_host_metrics};

#[cfg(test)]
mod daemon_tests {
    use super::*;

    #[test]
    fn rejects_invalid_daemon_documents() {
        for raw in ["", "{", "[]", "null", r#"{"hosts": 42}"#] {
            assert_eq!(DaemonConfig::parse(raw).unwrap_err().code, "daemon.config_invalid");
        }
        assert!(DaemonConfig::parse("{}").is_ok());
    }

    #[test]
    fn editing_daemon_preserves_unmanaged_options() -> AppResult<()> {
        let mut cfg = DaemonConfig::parse(
            r#"{
            "hosts":["unix:///var/run/docker.sock","unix:///extra.sock"],
            "exec-opts":["other=value","native.cgroupdriver=cgroupfs"],
            "log-driver":"local","log-opts":{"labels":"service","max-size":"20m"},
            "data-root":"/data/docker"
        }"#,
        )?;
        cfg.apply(&DaemonUpdate {
            mirror_urls: vec![],
            log_rotation: false,
            log_max_size: String::new(),
            log_max_file: String::new(),
            live_restore: true,
            cgroup_driver: "systemd".into(),
            socket_path: String::new(),
            sudo_password: None,
        });
        assert_eq!(
            cfg.hosts.unwrap(),
            ["unix:///var/run/docker.sock", "unix:///extra.sock"]
        );
        assert_eq!(cfg.exec_opts.unwrap(), ["other=value", "native.cgroupdriver=systemd"]);
        assert_eq!(cfg.log_driver.as_deref(), Some("local"));
        let opts = cfg.log_opts.unwrap();
        assert_eq!(opts["labels"], "service");
        assert!(!opts.contains_key("max-size"));
        assert_eq!(cfg.extra["data-root"], "/data/docker");
        Ok(())
    }
}
