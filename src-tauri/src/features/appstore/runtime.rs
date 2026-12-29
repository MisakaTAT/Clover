// 1Panel's runtime templates have no formFields. The panel normally supplies
// both the Compose substitutions and EXEC_SCRIPT, which is read by run.sh.
use super::{AppstoreRepo, types::FormField};
use crate::{
    AppError, AppResult, AppState,
    db::stacks::Stack,
    features::stacks::{config, types::StackEnvVar},
    transport::EnvironmentContext,
};
use tokio::fs;

pub(crate) struct Runtime {
    app: &'static str,
    version_key: &'static str,
}

pub(crate) fn detect(yaml: &str) -> Option<Runtime> {
    if ![
        "${CODE_DIR}:/app",
        "./run.sh:/run.sh",
        "./.env:/.env",
        "bash /run.sh",
        "${HOST_IP}:${PANEL_APP_PORT_HTTP}:${APP_PORT}",
    ]
    .iter()
    .all(|marker| yaml.contains(marker))
    {
        return None;
    }
    [
        ("dotnet", "DOTNET_VERSION"),
        ("java", "JAVA_VERSION"),
        ("python", "PYTHON_VERSION"),
        ("go", "GO_VERSION"),
        ("node", "NODE_VERSION"),
    ]
    .into_iter()
    .find(|(_, key)| yaml.contains(&format!("${{{key}}}")))
    .map(|(app, version_key)| Runtime { app, version_key })
}

impl Runtime {
    fn defaults<'a>(&self, version: &'a str) -> Vec<(&'static str, &'a str)> {
        let mut vars = vec![
            (self.version_key, version),
            ("HOST_IP", "127.0.0.1"),
            ("PANEL_APP_PORT_HTTP", "8080"),
            ("APP_PORT", "8080"),
            ("CODE_DIR", ""),
            ("EXEC_SCRIPT", ""),
        ];
        if self.app == "node" {
            vars.push(("CUSTOM_SCRIPT", "1"));
        }
        vars
    }

    pub(super) fn extend_form(&self, fields: &mut Vec<FormField>, version: &str) {
        for (key, default) in self.defaults(version) {
            if fields.iter().any(|field| field.env_key == key) {
                continue;
            }
            fields.push(FormField {
                env_key: key.into(),
                default: Some(default.into()),
                required: true,
                rule: "runtime".into(),
                ..Default::default()
            });
        }
    }

    fn validate<'a>(&self, vars: &'a [StackEnvVar]) -> AppResult<&'a str> {
        let value = |key: &str| vars.iter().find(|v| v.key == key).map_or("", |v| v.value.trim());
        let missing: Vec<_> = self
            .defaults("")
            .iter()
            .map(|(k, _)| *k)
            .filter(|key| value(key).is_empty())
            .collect();
        if !missing.is_empty() {
            return Err(AppError::validation("appstore.runtime_missing").param("keys", missing.join(", ")));
        }
        for key in ["PANEL_APP_PORT_HTTP", "APP_PORT"] {
            if value(key).parse::<u16>().unwrap_or(0) == 0 {
                return Err(AppError::validation("appstore.runtime_port_invalid").param("key", key));
            }
        }
        Ok(value(self.version_key))
    }
}

fn stack_runtime(row: &Stack, compose_yaml: &str) -> Option<Runtime> {
    if !matches!(row.source_type.as_str(), "appstore" | "local" | "discovered") {
        return None;
    }
    detect(compose_yaml)
}

pub(crate) fn missing_vars(row: &Stack, compose_yaml: &str, vars: &[StackEnvVar]) -> Vec<StackEnvVar> {
    let Some(runtime) = stack_runtime(row, compose_yaml) else {
        return vec![];
    };
    let metadata = row
        .source_meta_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());
    let version = metadata
        .as_ref()
        .and_then(|m| m["version"].as_str())
        .unwrap_or_default();
    runtime
        .defaults(version)
        .into_iter()
        .filter(|(key, _)| !vars.iter().any(|v| v.key == *key))
        .map(|(key, value)| StackEnvVar {
            key: key.into(),
            value: value.into(),
            secret: false,
        })
        .collect()
}

pub(super) fn validate_install(yaml: &str, vars: &[StackEnvVar]) -> AppResult<()> {
    if let Some(runtime) = detect(yaml) {
        runtime.validate(vars)?;
    }
    Ok(())
}

pub(crate) async fn prepare_launch(
    ctx: &AppState,
    env: &EnvironmentContext,
    row: &Stack,
    compose_yaml: &str,
    vars: &[StackEnvVar],
) -> AppResult<()> {
    let Some(runtime) = stack_runtime(row, compose_yaml) else {
        return Ok(());
    };
    let version = runtime.validate(vars)?;
    let host = env.executor.as_ref();
    let script = format!("{}/run.sh", row.working_dir);
    if !host.file_exists(&script).await? {
        // Non-appstore stacks have no source metadata. Only restore a missing helper
        // from an exact template match in Clover's own deployment directory.
        let unavailable = || AppError::validation("appstore.runtime_script_missing");
        let meta = row
            .source_meta_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());
        let (source, app, selected) = if let Some(meta) = &meta {
            (
                meta["source_id"].as_str().ok_or_else(unavailable)?,
                meta["app_key"].as_str().ok_or_else(unavailable)?,
                meta["version"].as_str().ok_or_else(unavailable)?,
            )
        } else {
            let dir = config::default_root(&host.home_dir().await?);
            if row.working_dir != format!("{dir}/{}", row.name) {
                return Err(unavailable());
            }
            ("1panel", runtime.app, version)
        };
        let _read = ctx.runtime.appstore_files.read().await;
        let (_, dir) = AppstoreRepo::new(ctx)
            .resolve_version_dir(source, app, selected)
            .await
            .map_err(|_| unavailable())?;
        let template = dir.join("docker-compose.yml");
        let helper = dir.join("run.sh");
        if !fs::symlink_metadata(&template).await.is_ok_and(|m| m.is_file())
            || !fs::symlink_metadata(&helper).await.is_ok_and(|m| m.is_file())
            || fs::read_to_string(&template).await? != compose_yaml
        {
            return Err(unavailable());
        }
        host.write_file(&script, &fs::read(helper).await?).await?;
    }
    if row.source_type != "appstore" {
        super::ensure_network(env, &row.working_dir, compose_yaml).await?;
    }
    Ok(())
}
