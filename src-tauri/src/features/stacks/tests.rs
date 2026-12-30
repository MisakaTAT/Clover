use super::*;
use crate::events::DeploymentFrame;
use crate::{
    features::appstore::types::InstallApp,
    features::environments::types::{Environment, EnvironmentConnection, EnvironmentInput, SshAuthMethod},
    features::{
        appstore::{install_app, template_cache},
        environments::create_environment,
    },
    transport::{
        EnvironmentContext, LocalDockerTransport, LocalHostExecutor, SshTransportFactory, TransportRegistry,
        executor::{ChunkCallback, DirectoryScan, ExecOutput, HostKind},
    },
};
use serde_json::json;
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use tokio::fs;

const YAML: &str = "services:\n  web:\n    image: nginx\n";

fn input(dir: &Path) -> CreateStackInput {
    CreateStackInput {
        name: "demo".into(),
        compose_yaml: YAML.into(),
        env_vars: vec![StackEnvVar {
            key: "TOKEN".into(),
            value: r#"a $secret "quote" \ #"#.into(),
            secret: true,
        }],
        compose_file: Some("custom.yml".into()),
        working_dir: Some(dir.display().to_string()),
    }
}

#[tokio::test]
async fn rollback_reports_the_original_cause_and_continues_after_failure() -> AppResult<()> {
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("compose.yaml");
    let blocked = dir.path().join(".env");
    fs::create_dir(&blocked).await?;
    fs::write(&file, b"new").await?;
    let backup = ConfigBackup(
        [&file, &blocked]
            .into_iter()
            .map(|path| BackupFile {
                original: ConfigFile {
                    path: path.display().to_string(),
                    bytes: Some(b"previous".to_vec()),
                },
                written: Some(b"new".to_vec()),
            })
            .collect(),
    );
    let cause = AppError::validation("stack.config_invalid").with_detail("original failure");
    let error = backup.rollback(&LocalHostExecutor, cause).await;
    assert_eq!(error.code, "stack.rollback_failed");
    assert_eq!(error.params["path"], blocked.display().to_string());
    assert!(error.detail.unwrap().contains("original failure"));
    assert_eq!(fs::read(file).await?, b"previous");
    Ok(())
}

#[test]
fn validates_project_paths_yaml_and_env() {
    for name in [
        "",
        "../app",
        "MixedCase",
        "-bad",
        "_bad",
        "a.1",
        "bad name",
        "a;id",
        "a\nb",
        "$(bad)",
    ] {
        assert!(config::validate_name(name).is_err(), "{name}");
    }
    for name in ["a", "0app_1-test"] {
        config::validate_name(name).unwrap();
    }
    for file in [
        "",
        ".",
        "../compose.yml",
        "a..b",
        "/tmp/x",
        "--help",
        "a/b",
        "a\\b",
        ".env",
        "c:app",
        "a;id",
    ] {
        assert!(config::validate_file(file).is_err(), "{file}");
    }
    for dir in [
        "/",
        "///",
        "/home",
        "/home/user/",
        "~/",
        "/home/user/./",
        "/a/../b",
        "relative",
    ] {
        assert!(config::working_dir("/home/user", Some(dir), "demo").is_err(), "{dir}");
    }
    for yaml in [
        "",
        "[",
        "[]",
        "name: example",
        "services: []",
        "services: {}",
        "services: {web: 1}",
        "services: {'--foo': {}}",
    ] {
        assert!(config::services(yaml).is_err(), "{yaml}");
    }
    assert_eq!(config::services(YAML).unwrap(), ["web"]);
    for bad in ["BAD", "K=\"unterminated", "K='x' more", "K=\"escape\\nline\""] {
        assert!(config::parse_env(bad).is_err(), "{bad}");
    }
    let vars = config::parse_env("# hello\r\nexport KEY='a # $b' # tail\nX=abc=def # comment\nY=").unwrap();
    assert_eq!(vars[0].value, "a # $b");
    assert_eq!(vars[1].value, "abc=def");
    assert_eq!(vars[2].value, "");
    assert_eq!(config::parse_env(&config::env_file(&vars)).unwrap(), vars);
}

async fn context(root: &Path, connection: EnvironmentConnection) -> AppResult<(AppState, String)> {
    let ctx = AppState::for_test(root, [17; 32]).await?;
    let env = create_environment(
        &ctx,
        EnvironmentInput {
            name: "test".into(),
            group_name: None,
            tags: vec![],
            connection,
        },
    )
    .await?;
    Ok((ctx, env.id))
}

#[tokio::test]
async fn local_crud_encryption_adoption_and_safe_delete() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path();
    let (ctx, id) = context(
        root,
        EnvironmentConnection::Local {
            socket_path: Some(root.join("offline.sock").display().to_string()),
        },
    )
    .await?;
    let dir = root.join("work ' $ space");
    let mut create = input(&dir);
    create.env_vars.push(create.env_vars[0].clone());
    assert!(create_stack(&ctx, &id, create.clone()).await.is_err());
    assert!(!dir.exists());
    create.env_vars.pop();
    let stack = create_stack(&ctx, &id, create.clone()).await?;
    assert_eq!(stack.status, StackStatus::Unknown);
    assert_eq!(stack.source_type, StackSourceType::Local);
    assert_eq!(
        list_stacks(&ctx, &id)
            .await?
            .into_iter()
            .filter(|s| s.registered)
            .count(),
        1
    );
    let row = load(&ctx, &id, &stack.id).await?;
    assert!(row.secret_keys_json.contains("TOKEN"));
    assert!(!row.secret_keys_json.contains("quote"));
    assert_eq!(fs::read_to_string(dir.join("custom.yml")).await?, YAML);
    assert_eq!(
        config::parse_env(&fs::read_to_string(dir.join(".env")).await?)?,
        create.env_vars
    );
    assert_eq!(get_stack_detail(&ctx, &id, &stack.id).await?.env_vars, create.env_vars);
    assert_eq!(
        get_stack_detail(&ctx, "other", &stack.id).await.unwrap_err().code,
        "stack.not_found"
    );
    assert_eq!(
        create_stack(&ctx, &id, create).await.unwrap_err().code,
        "stack.already_exists"
    );
    let update = UpdateStackInput {
        expected_version: get_stack_detail(&ctx, &id, &stack.id).await?.config_version.unwrap(),
        compose_yaml: YAML.replace("web", "worker"),
        env_vars: vec![StackEnvVar {
            key: "PORT".into(),
            value: "8888".into(),
            secret: false,
        }],
    };
    let detail = update_stack(&ctx, &id, &stack.id, update.clone()).await?;
    assert_eq!(detail.services, ["worker"]);
    assert_eq!(detail.env_vars, update.env_vars);
    assert_eq!(fs::read_to_string(dir.join("custom.yml")).await?, update.compose_yaml);
    assert_eq!(fs::read_to_string(dir.join(".env")).await?, "PORT=8888");
    delete_stack(&ctx, &id, &stack.id, DeleteStackOptions::default()).await?;
    assert!(dir.exists());
    let register = RegisterStackDirInput {
        project_name: "legacy".into(),
        working_dir: stack.working_dir,
        compose_file: Some("custom.yml".into()),
    };
    let registered = register_stack_dir(&ctx, &id, register).await?;
    assert_eq!(registered.summary.source_type, StackSourceType::Local);
    assert_eq!(registered.env_vars[0].value, "8888");
    assert_eq!(fs::read_to_string(dir.join(".env")).await?, "PORT=8888");
    delete_stack(
        &ctx,
        &id,
        &registered.summary.id,
        DeleteStackOptions {
            remove_files: true,
            ..Default::default()
        },
    )
    .await?;
    assert!(!dir.exists());
    assert!(list_stacks(&ctx, &id).await?.into_iter().all(|s| !s.registered));
    fs::create_dir(&dir).await?;
    fs::write(dir.join("compose.yaml"), YAML).await?;
    let detail = register_stack_dir(
        &ctx,
        &id,
        RegisterStackDirInput {
            project_name: "external".into(),
            working_dir: dir.display().to_string(),
            compose_file: None,
        },
    )
    .await?;
    assert_eq!(detail.summary.compose_file, "compose.yaml");
    assert!(detail.env_vars.is_empty() && !dir.join(".env").exists());

    // A DB failure after both host writes must restore the original files,
    // including the absence of .env.
    sqlx::query("CREATE TRIGGER fail_update BEFORE UPDATE ON stacks BEGIN SELECT RAISE(ABORT,'test'); END")
        .execute(&ctx.db)
        .await?;
    assert!(update_stack(&ctx, &id, &detail.summary.id, update).await.is_err());
    assert_eq!(fs::read_to_string(dir.join("compose.yaml")).await?, YAML);
    assert!(!dir.join(".env").exists());
    assert_eq!(
        get_stack_detail(&ctx, &id, &detail.summary.id).await?.compose_yaml,
        YAML
    );
    Ok(())
}

// A POSIX host with real temporary files and a recording CLI. No system
// Docker socket, user home or network is touched by deployment commands.
struct RecordingHost {
    home: String,
    version: u8,
    calls: Mutex<Vec<String>>,
    remove_error: Mutex<Option<AppError>>,
    allow_broken: std::sync::atomic::AtomicBool,
}
#[async_trait::async_trait]
impl HostExecutor for RecordingHost {
    fn kind(&self) -> HostKind {
        HostKind::Remote
    }

    async fn run_command(
        &self,
        cmd: &str,
        _stdin: &[u8],
        callback: Option<ChunkCallback<'_>>,
        _stop: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> AppResult<ExecOutput> {
        self.calls.lock().unwrap().push(cmd.into());
        let Some(mut callback) = callback else {
            let stdout = match (self.version, cmd) {
                (2, "docker compose version") => "Docker Compose version v2.32.0",
                (1, "docker-compose version") => "docker-compose version 1.29.2, build test",
                _ => "",
            };
            return Ok(ExecOutput {
                stdout: stdout.into(),
                stderr: String::new(),
                exit_code: if stdout.is_empty() { 127 } else { 0 },
            });
        };
        callback("chunk".into());
        if cmd.ends_with("'config' '--quiet'") && cmd.contains("'unset'") {
            return Ok(ExecOutput {
                stdout: String::new(),
                stderr: "The PORT variable is not set. Defaulting to a blank string.".into(),
                exit_code: 0,
            });
        }
        let failed = cmd.contains("'inspect'")
            || (cmd.contains("'fails-up'") && cmd.contains("'up'"))
            || (cmd.contains("'broken'") && !self.allow_broken.load(std::sync::atomic::Ordering::Relaxed))
            || cmd.contains("'pull'");
        Ok(ExecOutput {
            stdout: "chunk".into(),
            stderr: String::new(),
            exit_code: i32::from(failed),
        })
    }
    async fn directory_scan(&self) -> AppResult<(String, Box<dyn DirectoryScan>)> {
        Ok((self.home_dir().await?, Box::new(LocalHostExecutor)))
    }
    async fn dir_exists(&self, path: &str) -> AppResult<bool> {
        LocalHostExecutor.dir_exists(path).await
    }
    async fn file_exists(&self, path: &str) -> AppResult<bool> {
        LocalHostExecutor.file_exists(path).await
    }
    async fn read_file(&self, path: &str) -> AppResult<Vec<u8>> {
        LocalHostExecutor.read_file(path).await
    }
    async fn write_file(&self, path: &str, data: &[u8]) -> AppResult<()> {
        LocalHostExecutor.write_file(path, data).await
    }
    async fn upload_file_if_missing(
        &self,
        src: &Path,
        dst: &str,
        cb: &mut (dyn FnMut(u64) + Send),
    ) -> AppResult<Option<u64>> {
        LocalHostExecutor.upload_file_if_missing(src, dst, cb).await
    }
    async fn mkdir_all(&self, path: &str) -> AppResult<()> {
        LocalHostExecutor.mkdir_all(path).await
    }
    async fn remove_file(&self, path: &str) -> AppResult<()> {
        LocalHostExecutor.remove_file(path).await
    }
    async fn remove_dir_all(&self, path: &str) -> AppResult<()> {
        if let Some(error) = self.remove_error.lock().unwrap().take() {
            return Err(error);
        }
        LocalHostExecutor.remove_dir_all(path).await
    }
    async fn home_dir(&self) -> AppResult<String> {
        Ok(self.home.clone())
    }
}

struct Factory(Arc<RecordingHost>);
#[async_trait::async_trait]
impl SshTransportFactory for Factory {
    async fn build(&self, _: &Environment) -> AppResult<EnvironmentContext> {
        Ok(EnvironmentContext::new(
            Arc::new(LocalDockerTransport::new(crate::transport::parse_docker_host(
                &format!("unix://{}/offline.sock", self.0.home),
            )?)?),
            self.0.clone(),
        ))
    }
}
async fn recording(root: &Path, version: u8) -> AppResult<(AppState, String, Arc<RecordingHost>)> {
    let (mut ctx, id) = context(
        root,
        EnvironmentConnection::Ssh {
            host: "localhost".into(),
            port: 22,
            username: "fixture".into(),
            auth: SshAuthMethod::Agent,
            proxy_jump: None,
            docker_host_override: None,
            elevation: Default::default(),
            proxy: Default::default(),
        },
    )
    .await?;
    let host = Arc::new(RecordingHost {
        home: root.display().to_string(),
        version,
        calls: Default::default(),
        remove_error: Default::default(),
        allow_broken: Default::default(),
    });
    ctx.transports = Arc::new(TransportRegistry::new(Factory(host.clone())));
    Ok((ctx, id, host))
}

#[tokio::test]
async fn delete_retries_after_manual_directory_cleanup() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let dir = temp.path().join("project");
    let stack = create_stack(&ctx, &id, input(&dir)).await?;
    let opts = DeleteStackOptions {
        remove_files: true,
        ..Default::default()
    };
    *host.remove_error.lock().unwrap() = Some(AppError::permission("sftp.remove_failed"));
    let err = delete_stack(&ctx, &id, &stack.id, opts.clone()).await.unwrap_err();
    assert_eq!(err.kind, crate::AppErrorKind::Permission);
    load(&ctx, &id, &stack.id).await?;

    fs::remove_dir_all(&dir).await?;
    let down = DeleteStackOptions {
        down_first: true,
        remove_volumes: true,
        ..opts.clone()
    };
    let err = delete_stack(&ctx, &id, &stack.id, down).await.unwrap_err();
    assert_eq!(err.code, "stack.compose_file_missing");
    assert!(host.calls.lock().unwrap().is_empty());
    delete_stack(&ctx, &id, &stack.id, opts).await?;
    assert!(stacks::get(&ctx.db, &stack.id).await?.is_none());
    assert!(!dir.exists());
    Ok(())
}

#[tokio::test]
async fn delete_protects_remaining_files_when_compose_is_missing() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, _) = recording(temp.path(), 2).await?;
    let dir = temp.path().join("project");
    let stack = create_stack(&ctx, &id, input(&dir)).await?;
    fs::remove_file(dir.join("custom.yml")).await?;
    let opts = DeleteStackOptions {
        remove_files: true,
        ..Default::default()
    };
    let err = delete_stack(&ctx, &id, &stack.id, opts).await.unwrap_err();
    assert_eq!(err.code, "stack.compose_file_missing");
    delete_stack(&ctx, &id, &stack.id, DeleteStackOptions::default()).await?;
    assert!(dir.join(".env").exists());
    Ok(())
}

#[tokio::test]
async fn cli_selection_and_cache() -> AppResult<()> {
    for (v, binary, version) in [
        (2, "docker compose", "2.32.0"),
        (1, "docker-compose", "1.29.2"),
        (0, "", ""),
    ] {
        let temp = tempfile::tempdir()?;
        let (ctx, id, host) = recording(temp.path(), v).await?;
        let info = detect_compose_cli(&ctx, &id).await;
        if v == 0 {
            assert_eq!(info.unwrap_err().code, "stack.compose_cli_missing");
            continue;
        }
        assert_eq!(info?.binary, binary);
        assert_eq!(detect_compose_cli(&ctx, &id).await?.version.as_deref(), Some(version));
        assert_eq!(host.calls.lock().unwrap().len(), if v == 2 { 1 } else { 2 });
    }
    Ok(())
}

#[tokio::test]
async fn stale_drafts_cannot_save_or_deploy_over_host_changes() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let dir = temp.path().join("demo");
    let stack = create_stack(&ctx, &id, input(&dir)).await?;
    let env = dir.join(".env");
    fs::write(&env, "").await?;
    let draft = UpdateStackInput {
        expected_version: get_stack_detail(&ctx, &id, &stack.id).await?.config_version.unwrap(),
        compose_yaml: YAML.replace("nginx", "redis"),
        env_vars: vec![],
    };
    fs::remove_file(&env).await?;
    let error = update_stack(&ctx, &id, &stack.id, draft.clone()).await.unwrap_err();
    assert_eq!(error.code, "stack.config_conflict");
    assert!(!env.exists());
    fs::write(&env, "# external edit\r\n").await?;
    let error = compose::deploy(&ctx, &id, &stack.id, compose::Action::Up, Some(draft.clone()))
        .await
        .unwrap_err();
    assert_eq!(error.code, "stack.config_conflict");
    assert_eq!(fs::read_to_string(&env).await?, "# external edit\r\n");
    assert_eq!(fs::read_to_string(dir.join("custom.yml")).await?, YAML);
    assert!(
        !host
            .calls
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.contains("'up'") || s.contains("'config'"))
    );
    fs::write(&env, "").await?;
    fs::write(dir.join("custom.yml"), "# changed").await?;
    assert_eq!(
        update_stack(&ctx, &id, &stack.id, draft.clone())
            .await
            .unwrap_err()
            .code,
        "stack.config_conflict"
    );
    assert_eq!(fs::read_to_string(dir.join("custom.yml")).await?, "# changed");
    fs::write(dir.join("custom.yml"), YAML).await?;
    ctx.runtime.connection_changed(&id);
    assert_eq!(
        update_stack(&ctx, &id, &stack.id, draft).await.unwrap_err().code,
        "stack.config_conflict"
    );
    Ok(())
}

#[tokio::test]
async fn rollback_preserves_later_edits_and_restores_unchanged_files() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let dir = temp.path();
    let row = new_row("dev", &input(dir), dir.display().to_string(), StackSourceType::Local)?;
    fs::write(dir.join("custom.yml"), YAML).await?;
    let files = ConfigFiles::read(&LocalHostExecutor, &row).await?;
    let backup = write_config(&LocalHostExecutor, &row, "updated", &[], Some((&files.version(0), 0))).await?;
    fs::write(dir.join(".env"), "PORT=8888").await?;
    let error = backup
        .rollback(&LocalHostExecutor, AppError::validation("stack.config_invalid"))
        .await;
    assert_eq!(error.code, "stack.rollback_failed");
    assert_eq!(fs::read_to_string(dir.join(".env")).await?, "PORT=8888");
    assert_eq!(fs::read_to_string(dir.join("custom.yml")).await?, YAML);
    Ok(())
}

#[tokio::test]
async fn unset_variables_block_launch_and_restore_both_files() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let dir = temp.path().join("project");
    let mut request = input(&dir);
    request.name = "unset".into();
    let stack = create_stack(&ctx, &id, request).await?;
    fs::write(dir.join(".env"), "# existing\nPORT=80").await?;
    let draft = UpdateStackInput {
        expected_version: get_stack_detail(&ctx, &id, &stack.id).await?.config_version.unwrap(),
        compose_yaml: YAML.replace("nginx", "redis"),
        env_vars: vec![],
    };
    let error = compose::deploy(&ctx, &id, &stack.id, compose::Action::Up, Some(draft))
        .await
        .unwrap_err();
    assert_eq!(error.code, "stack.unset_variables");
    assert_eq!(fs::read_to_string(dir.join("custom.yml")).await?, YAML);
    assert_eq!(fs::read_to_string(dir.join(".env")).await?, "# existing\nPORT=80");
    assert_eq!(get_stack_detail(&ctx, &id, &stack.id).await?.compose_yaml, YAML);
    assert!(
        compose::deploy(&ctx, &id, &stack.id, compose::Action::PullRedeploy, None)
            .await
            .is_err()
    );
    assert!(
        !host
            .calls
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.contains("'up'") || s.contains("'pull'"))
    );
    Ok(())
}

#[tokio::test]
async fn save_and_deploy_checks_config_once_before_up() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let stack = create_stack(&ctx, &id, input(&temp.path().join("demo"))).await?;
    let draft = UpdateStackInput {
        expected_version: get_stack_detail(&ctx, &id, &stack.id).await?.config_version.unwrap(),
        compose_yaml: YAML.replace("nginx", "redis"),
        env_vars: vec![],
    };
    compose::deploy(&ctx, &id, &stack.id, compose::Action::Up, Some(draft.clone())).await?;
    assert_eq!(
        get_stack_detail(&ctx, &id, &stack.id).await?.compose_yaml,
        draft.compose_yaml
    );
    let calls = host.calls.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[1].ends_with("'config' '--quiet'"));
    assert!(calls[2].ends_with("'up' '-d' '--remove-orphans'"));
    Ok(())
}

#[tokio::test]
async fn lifecycle_streams_and_audits_success_and_failure() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let stack = create_stack(&ctx, &id, input(&temp.path().join("my ' dir"))).await?;
    for action in ["up", "down", "restart", "pull_redeploy"] {
        let cmd = match action {
            "up" => compose::Action::Up,
            "down" => compose::Action::Down(true),
            "restart" => compose::Action::Restart,
            _ => compose::Action::PullRedeploy,
        };
        let (result, frames) = deployment::capture(compose::deploy(&ctx, &id, &stack.id, cmd, None)).await;
        assert!(
            frames
                .iter()
                .any(|frame| matches!(frame,DeploymentFrame::Output(s) if s=="chunk"))
        );
        assert_eq!(result.is_ok(), action != "pull_redeploy");
    }
    let audit = db::activity::list(&ctx.db, Some(&id), 10).await?;
    assert_eq!(
        audit
            .iter()
            .filter(|a| matches!(a.action.as_str(), "up" | "down" | "restart" | "pull_redeploy"))
            .count(),
        4
    );
    assert!(audit.iter().any(|a| a.action == "create" && a.resource_type == "stack"));
    assert!(audit.iter().any(|a| a.action == "pull_redeploy" && a.status == "error"));
    assert_eq!(
        get_stack_logs(&ctx, &id, &stack.id, 15, true, Some("web".into())).await?,
        "chunk"
    );
    assert!(
        get_stack_logs(&ctx, &id, &stack.id, 15, false, Some("--help".into()))
            .await
            .is_err()
    );
    let calls = host.calls.lock().unwrap();
    assert_eq!(calls.len(), 8);
    assert!(calls[1].ends_with("'compose' '-p' 'demo' '-f' 'custom.yml' 'config' '--quiet'"));
    assert!(calls[2].ends_with("'compose' '-p' 'demo' '-f' 'custom.yml' 'up' '-d' '--remove-orphans'"));
    assert!(calls[3].ends_with("'down' '-v'"));
    assert_eq!(calls[5], calls[1]);
    assert!(calls[7].ends_with("'logs' '--tail' '15' '--timestamps' 'web'"));
    Ok(())
}

#[tokio::test]
async fn installation_records_actual_source_and_preserves_template() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let dir = template_cache(&ctx, "okxlin").await?.join("My.App/1");
    fs::create_dir_all(dir.join("data/sub")).await?;
    fs::write(dir.join("data/sub/config"), "payload").await?;
    let template = "services:\n  web:\n    image: nginx\n    environment:\n      TOKEN: ${TOKEN}\nnetworks:\n  1panel-network: {external: true}\n";
    fs::write(dir.join(DEFAULT_FILE), template).await?;
    let mut request: InstallApp = serde_json::from_value(
        json!({"source_id":"okxlin","app_key":"My.App","version":"1","env_values":{"TOKEN":"secret-value"}}),
    )?;
    let (result, frames) = deployment::capture(install_app(&ctx, &id, &request)).await;
    let installed = result?;
    let result = get_stack_detail(&ctx, &id, &installed).await?.summary;
    assert!(
        frames
            .iter()
            .any(|frame| matches!(frame,DeploymentFrame::Registered(id) if id==&result.id))
    );
    assert!(
        frames
            .iter()
            .any(|frame| matches!(frame,DeploymentFrame::Output(text) if text=="chunk"))
    );
    assert_eq!(result.name, "my-app");
    assert_eq!(result.source_type, StackSourceType::Appstore);
    assert_eq!(
        result.source_meta,
        Some(json!({"source_id":"okxlin","app_key":"My.App","version":"1"}))
    );
    let row = load(&ctx, &id, &result.id).await?;
    assert!(row.secret_keys_json.contains("TOKEN"));
    let installed_detail = get_stack_detail(&ctx, &id, &result.id).await?;
    assert_eq!(installed_detail.compose_yaml, template);
    assert_eq!(installed_detail.env_vars[0].value, request.env_values["TOKEN"]);
    assert_eq!(
        fs::read_to_string(temp.path().join("clover/stacks/my-app/data/sub/config")).await?,
        "payload"
    );
    assert!(
        host.calls
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.contains("'network' 'create' '1panel-network'"))
    );
    let second = install_app(&ctx, &id, &request).await?;
    assert!(load(&ctx, &id, &second).await?.name.starts_with("my-app-"));
    request.stack_name = Some("my-app".into());
    assert_eq!(
        install_app(&ctx, &id, &request).await.unwrap_err().code,
        "stack.already_exists"
    );
    request.stack_name = Some("broken".into());
    let error = install_app(&ctx, &id, &request).await.unwrap_err();
    let failed = get_stack_detail(&ctx, &id, &error.params["stack_id"]).await?;
    assert_eq!(failed.summary.name, "broken");
    assert_eq!(failed.summary.source_type, StackSourceType::Appstore);
    assert_eq!(failed.compose_yaml, template);
    assert_eq!(failed.env_vars[0].value, request.env_values["TOKEN"]);
    assert_eq!(list_stacks(&ctx, &id).await?.len(), 3);
    assert_eq!(
        install_app(&ctx, &id, &request).await.unwrap_err().code,
        "stack.already_exists"
    );
    request.stack_name = Some("custom-name".into());
    assert_eq!(
        load(&ctx, &id, &install_app(&ctx, &id, &request).await?).await?.name,
        "custom-name"
    );
    Ok(())
}

#[tokio::test]
async fn discovers_and_adopts_unregistered_files_without_containers() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, _) = recording(temp.path(), 2).await?;
    let root = temp.path().join("clover/stacks");
    let orphan = root.join("dotnet");
    fs::create_dir_all(&orphan).await?;
    fs::write(orphan.join(DEFAULT_FILE), YAML).await?;
    fs::write(orphan.join(".env"), "# preserve comment\nPORT=8000").await?;
    fs::create_dir_all(root.join("env-only")).await?;
    fs::write(root.join("env-only/.env"), "PORT=8001").await?;
    #[cfg(unix)]
    std::os::unix::fs::symlink(&orphan, root.join("link"))?;

    let mut create = input(&root.join("managed"));
    create.compose_file = None;
    create_stack(&ctx, &id, create.clone()).await?;
    create.name = "dotnet".into();
    create.working_dir = None;
    let conflict = create_stack(&ctx, &id, create.clone()).await.unwrap_err();
    assert_eq!(conflict.code, "stack.files_exist");
    assert_eq!(
        conflict.params["working_dir"],
        orphan.to_string_lossy().replace('\\', "/")
    );
    assert_eq!(conflict.params["compose_file"], DEFAULT_FILE);
    create.name = "env-only".into();
    assert_eq!(
        create_stack(&ctx, &id, create).await.unwrap_err().code,
        "stack.env_file_exists"
    );
    let listed = list_stacks(&ctx, &id).await?;
    assert_eq!(listed.len(), 2);
    let discovered = listed.iter().find(|s| s.name == "dotnet").unwrap();
    assert_eq!(discovered.source_type, StackSourceType::Discovered);
    assert!(!discovered.registered);
    assert_eq!(discovered.compose_file, DEFAULT_FILE);
    // Discovered stacks can be opened and edited directly without manual adoption.
    let detail = get_stack_detail(&ctx, &id, "dotnet").await?;
    assert_eq!(detail.compose_yaml, YAML);
    assert_eq!(detail.env_vars[0].value, "8000");
    assert!(!detail.env_vars[0].secret);
    assert_eq!(
        fs::read_to_string(orphan.join(".env")).await?,
        "# preserve comment\nPORT=8000"
    );
    // Saving automatically registers the stack in SQLite.
    let updated = update_stack(
        &ctx,
        &id,
        "dotnet",
        UpdateStackInput {
            expected_version: detail.config_version.unwrap(),
            compose_yaml: YAML.replace("nginx", "caddy"),
            env_vars: detail.env_vars,
        },
    )
    .await?;
    assert!(updated.summary.registered);
    assert_eq!(updated.summary.source_type, StackSourceType::Local);
    assert_eq!(list_stacks(&ctx, &id).await?.len(), 2);
    Ok(())
}

#[tokio::test]
async fn failed_template_registration_rolls_back_config_before_start() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let template = template_cache(&ctx, "okxlin").await?.join("demo/1");
    fs::create_dir_all(&template).await?;
    fs::write(template.join(DEFAULT_FILE), YAML).await?;
    let request: InstallApp = serde_json::from_value(json!({
        "source_id":"okxlin", "app_key":"demo", "version":"1", "stack_name":"demo", "env_values":{}
    }))?;
    let dir = temp.path().join("clover/stacks/demo");
    fs::create_dir_all(&dir).await?;
    fs::write(dir.join("keep"), "original").await?;
    fs::create_dir_all(template.join("data")).await?;
    fs::create_dir_all(dir.join("data")).await?;
    fs::write(template.join("data/settings"), "default").await?;
    fs::write(template.join("data/new"), "seed").await?;
    fs::write(dir.join("data/settings"), "custom").await?;
    sqlx::query("CREATE TRIGGER fail_insert BEFORE INSERT ON stacks BEGIN SELECT RAISE(ABORT,'test'); END")
        .execute(&ctx.db)
        .await?;
    assert!(install_app(&ctx, &id, &request).await.is_err());
    assert!(!dir.join(DEFAULT_FILE).exists());
    assert!(!dir.join(".env").exists());
    assert_eq!(fs::read_to_string(dir.join("keep")).await?, "original");
    assert_eq!(fs::read_to_string(dir.join("data/settings")).await?, "custom");
    assert!(!dir.join("data/new").exists());
    assert!(!host.calls.lock().unwrap().iter().any(|s| s.contains("'up'")));
    sqlx::query("DROP TRIGGER fail_insert").execute(&ctx.db).await?;
    assert_eq!(
        load(&ctx, &id, &install_app(&ctx, &id, &request).await?).await?.name,
        "demo"
    );
    Ok(())
}

#[tokio::test]
async fn gitops_syncs_real_commits_and_rejects_unsafe_files() -> AppResult<()> {
    use crate::{features::gitops::types::*, features::gitops::*};
    let temp = tempfile::tempdir()?;
    let (ctx, env, host) = recording(temp.path(), 2).await?;
    let bare = git2::Repository::init_bare(temp.path().join("origin")).unwrap();
    let local = git2::Repository::init(temp.path().join("local")).unwrap();
    let url = bare.path().to_str().unwrap();
    let push = |tag: &str| {
        let sig = git2::Signature::now("test", "test@example.org").unwrap();
        let yaml = YAML.replace("nginx", &format!("nginx:{tag}"));
        let mut tree = local.treebuilder(None).unwrap();
        for (path, content, mode) in [
            ("compose.yml", yaml, 0o100644),
            (".env", format!("TAG={tag}\nPORT=80"), 0o100644),
            ("escape.yml", "../../escape.yml".into(), 0o120000),
        ] {
            tree.insert(path, local.blob(content.as_bytes()).unwrap(), mode)
                .unwrap();
        }
        let tree = local.find_tree(tree.write().unwrap()).unwrap();
        let parent = local
            .find_reference("refs/heads/main")
            .ok()
            .map(|r| r.peel_to_commit().unwrap());
        let oid = local
            .commit(
                Some("refs/heads/main"),
                &sig,
                &sig,
                tag,
                &tree,
                &parent.iter().collect::<Vec<_>>(),
            )
            .unwrap();
        local
            .remote_anonymous(url)
            .unwrap()
            .push(&["refs/heads/main:refs/heads/main"], None)
            .unwrap();
        oid.to_string()
    };
    let first = push("one");
    let repo = create_git_repository(
        &ctx,
        GitRepositoryInput {
            name: "demo".into(),
            url: url.into(),
            default_branch: "main".into(),
            auth_type: GitAuthType::None,
            username: None,
            secret: None,
            passphrase: None,
            clear_passphrase: false,
        },
    )
    .await?;
    assert_eq!(test_git_repository(&ctx, &repo.id).await?.branches, ["main"]);
    let mut input = CreateGitStackInput {
        name: "gitapp".into(),
        repository_id: repo.id.clone(),
        branch: "main".into(),
        compose_path: "compose.yml".into(),
        env_path: Some(".env".into()),
        env_vars: vec![StackEnvVar {
            key: "PORT".into(),
            value: "443".into(),
            secret: true,
        }],
        working_dir: None,
        auto_sync_interval_secs: None,
        deploy_now: false,
    };
    let summary = create_git_stack(&ctx, &env, input.clone()).await?;
    assert_eq!(summary.source_type, StackSourceType::Git);
    let id = &summary.id;
    assert_eq!(
        delete_git_repository(&ctx, &repo.id).await.unwrap_err().code,
        "gitops.repository_in_use"
    );
    let entries = list_git_stack_bindings(&ctx, &env).await?;
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].stack_name, input.name);
    assert_eq!(entries[0].binding.stack_id, *id);
    assert_eq!(entries[0].binding.repository_id, repo.id);
    assert_eq!(entries[0].binding.last_commit_sha.as_ref(), Some(&first));
    assert!(list_git_stack_bindings(&ctx, "different").await?.is_empty());
    assert!(binding_in_environment(&ctx, "different", id).await.is_err());
    let before_sync = get_stack_detail(&ctx, &env, id).await?;
    let second = push("two");
    let sync = sync_git_stack(&ctx, &env, id, false).await?;
    assert!(sync.changed && sync.deployed && sync.op_id.is_some());
    assert_eq!(sync.previous_commit, Some(first));
    assert_eq!(sync.current_commit, second);
    let stale = UpdateStackInput {
        expected_version: before_sync.config_version.unwrap(),
        compose_yaml: YAML.replace("nginx", "redis"),
        env_vars: before_sync.env_vars,
    };
    let conflict = update_stack(&ctx, &env, id, stale).await.unwrap_err();
    assert_eq!(conflict.code, "stack.config_conflict");
    let dir = Path::new(&summary.working_dir);
    let detail = get_stack_detail(&ctx, &env, id).await?;
    assert_eq!(detail.compose_yaml, YAML.replace("nginx", "nginx:two"));
    assert_eq!(
        fs::read_to_string(dir.join("docker-compose.yml")).await?,
        detail.compose_yaml
    );
    assert_eq!(fs::read_to_string(dir.join(".env")).await?, "PORT=443\nTAG=two");
    let unchanged = sync_git_stack(&ctx, &env, id, false).await?;
    assert!(!unchanged.changed && !unchanged.deployed && unchanged.op_id.is_none());
    assert_eq!(
        get_git_stack_binding(&ctx, id).await?.last_sync_status.as_deref(),
        Some("unchanged")
    );
    let forced = sync_git_stack(&ctx, &env, id, true).await?;
    assert!(!forced.changed && forced.deployed);
    assert_eq!(
        host.calls.lock().unwrap().iter().filter(|s| s.contains("'up'")).count(),
        2
    );
    assert!(host.calls.lock().unwrap().last().unwrap().contains("--force-recreate"));
    for path in [
        "../escape.yml",
        "/tmp/escape.yml",
        "C:\\escape.yml",
        "escape.yml",
        "a/../b",
    ] {
        input.compose_path = path.into();
        assert_eq!(
            create_git_stack(&ctx, &env, input.clone()).await.unwrap_err().code,
            "gitops.path_invalid"
        );
    }
    input.compose_path = "compose.yml".into();
    input.env_path = Some("escape.yml".into());
    assert_eq!(
        create_git_stack(&ctx, &env, input).await.unwrap_err().code,
        "gitops.path_invalid"
    );
    let settings = UpdateGitStackBindingInput {
        branch: "main".into(),
        compose_path: "compose.yml".into(),
        env_path: None,
        auto_sync_interval_secs: Some(60),
    };
    update_git_stack_binding(&ctx, &env, id, settings.clone()).await?;
    sqlx::query("UPDATE git_stack_bindings SET last_sync_at=NULL")
        .execute(&ctx.db)
        .await?;
    let third = push("three");
    crate::features::gitops::poll(&ctx).await?;
    assert_eq!(
        get_git_stack_binding(&ctx, id).await?.last_commit_sha,
        Some(third.clone())
    );
    assert_eq!(fs::read_to_string(dir.join(".env")).await?, "PORT=443");
    fs::remove_dir_all(dir).await?;
    let recovered = sync_git_stack(&ctx, &env, id, false).await?;
    assert!(recovered.changed && recovered.deployed);
    assert_eq!(
        fs::read_to_string(dir.join(DEFAULT_FILE)).await?,
        YAML.replace("nginx", "nginx:three")
    );
    let audit = db::activity::list(&ctx.db, Some(&env), 50).await?;
    assert!(
        audit
            .iter()
            .any(|entry| entry.actor == "gitops" && entry.action == "git_sync" && entry.status == "ok")
    );
    let mut broken = CreateGitStackInput {
        name: "broken".into(),
        repository_id: repo.id.clone(),
        branch: "main".into(),
        compose_path: "compose.yml".into(),
        env_path: None,
        env_vars: vec![],
        working_dir: None,
        auto_sync_interval_secs: None,
        deploy_now: true,
    };
    assert!(create_git_stack(&ctx, &env, broken.clone()).await.is_err());
    let failed = stacks::list(&ctx.db, &env)
        .await?
        .into_iter()
        .find(|s| s.name == "broken")
        .unwrap();
    let failed_binding = get_git_stack_binding(&ctx, &failed.id).await?;
    assert_eq!(failed_binding.last_sync_status.as_deref(), Some("deploy_failed"));
    assert!(failed_binding.last_sync_error.is_some());
    assert!(failed_binding.last_commit_sha.is_none());
    // An intervening fetch failure must not mark the original commit as deployed.
    let missing = UpdateGitStackBindingInput {
        branch: "missing".into(),
        ..settings.clone()
    };
    update_git_stack_binding(&ctx, &env, &failed.id, missing).await?;
    assert!(sync_git_stack(&ctx, &env, &failed.id, false).await.is_err());
    let binding = get_git_stack_binding(&ctx, &failed.id).await?;
    assert_eq!(binding.last_sync_status.as_deref(), Some("error"));
    assert!(binding.last_commit_sha.is_none());
    update_git_stack_binding(&ctx, &env, &failed.id, settings).await?;
    host.allow_broken.store(true, std::sync::atomic::Ordering::Relaxed);
    let retry = sync_git_stack(&ctx, &env, &failed.id, false).await?;
    assert!(retry.deployed);
    assert_eq!(retry.current_commit, third);
    assert!(!sync_git_stack(&ctx, &env, &failed.id, false).await?.deployed);
    delete_stack(&ctx, &env, &failed.id, DeleteStackOptions::default()).await?;
    broken.name = "deploy-now".into();
    let deployed = create_git_stack(&ctx, &env, broken).await?;
    assert_eq!(
        get_git_stack_binding(&ctx, &deployed.id)
            .await?
            .last_sync_status
            .as_deref(),
        Some("deployed")
    );
    delete_stack(&ctx, &env, &deployed.id, DeleteStackOptions::default()).await?;
    crate::features::gitops::verify_history(&ctx, &env, id, &second, &third).await?;
    delete_stack(&ctx, &env, id, DeleteStackOptions::default()).await?;
    delete_git_repository(&ctx, &repo.id).await?;
    Ok(())
}

#[tokio::test]
async fn runtime_template_install_and_adopted_stack_repair() -> AppResult<()> {
    let temp = tempfile::tempdir()?;
    let (ctx, id, host) = recording(temp.path(), 2).await?;
    let app = template_cache(&ctx, "1panel").await?.join("dotnet");
    let version = app.join("10.0");
    fs::create_dir_all(&version).await?;
    fs::write(
        app.join("data.yml"),
        r#"name: dotnet
tags: []
title: dotnet
additionalProperties:
  key: dotnet
  name: dotnet
  tags: []
  shortDescZh: dotnet
  shortDescEn: dotnet
  type: dotnet
  crossVersionUpdate: false
  limit: 0
  description: {}
"#,
    )
    .await?;
    let yaml = r#"services:
  web:
    image: mcr.microsoft.com/dotnet/aspnet:${DOTNET_VERSION}
    container_name: ${CONTAINER_NAME}
    volumes:
      - ${CODE_DIR}:/app
      - ./run.sh:/run.sh
      - ./.env:/.env
    ports:
      - ${HOST_IP}:${PANEL_APP_PORT_HTTP}:${APP_PORT}
    command: bash /run.sh
    networks: [1panel-network]
networks:
  1panel-network:
    external: true
"#;
    fs::write(version.join(DEFAULT_FILE), yaml).await?;
    fs::write(version.join("data.yml"), "additionalProperties:").await?;
    fs::write(version.join("run.sh"), "# fixture").await?;
    let detail = crate::features::appstore::get_app_detail(&ctx, "1panel", "dotnet").await?;
    let fields = &detail.versions[0].form_fields;
    assert_eq!(fields.len(), 6);
    assert!(fields.iter().all(|field| field.required));
    let mut req: InstallApp = serde_json::from_value(json!({
        "source_id":"1panel", "app_key":"dotnet", "version":"10.0", "stack_name":"demo",
        "env_values":{"CONTAINER_NAME":"runtime"}
    }))?;
    let dir = temp.path().join("clover/stacks/demo");
    assert_eq!(
        install_app(&ctx, &id, &req).await.unwrap_err().code,
        "appstore.runtime_missing"
    );
    assert!(!dir.exists());
    for field in fields {
        req.env_values
            .insert(field.env_key.clone(), field.default.clone().unwrap());
    }
    assert_eq!(req.env_values["DOTNET_VERSION"], "10.0");
    req.env_values.insert("CODE_DIR".into(), "/srv/web".into());
    req.env_values.insert("EXEC_SCRIPT".into(), "dotnet Web.dll".into());
    req.env_values.insert("APP_PORT".into(), "65536".into());
    assert_eq!(
        install_app(&ctx, &id, &req).await.unwrap_err().code,
        "appstore.runtime_port_invalid"
    );
    req.env_values.insert("APP_PORT".into(), "8080".into());
    let installed = install_app(&ctx, &id, &req).await?;
    assert_eq!(fs::read_to_string(dir.join("run.sh")).await?, "# fixture");
    let installed = get_stack_detail(&ctx, &id, &installed).await?;
    assert!(installed.missing_env_vars.is_empty());
    assert_eq!(installed.compose_yaml, yaml);

    let orphan = temp.path().join("clover/stacks/dotnet");
    fs::create_dir_all(&orphan).await?;
    fs::write(orphan.join(DEFAULT_FILE), yaml).await?;
    fs::write(orphan.join(".env"), "CONTAINER_NAME=original").await?;
    let old = get_stack_detail(&ctx, &id, "dotnet").await?;
    assert_eq!(old.missing_env_vars.len(), 6);
    assert!(old.missing_env_vars.iter().all(|v| v.key != "CONTAINER_NAME"));
    assert!(!orphan.join("run.sh").exists());
    let mut vars = old.env_vars;
    vars.extend(old.missing_env_vars.into_iter().map(|mut v| {
        v.value = req.env_values[&v.key].clone();
        v
    }));
    let mut input = UpdateStackInput {
        expected_version: old.config_version.unwrap(),
        compose_yaml: yaml.into(),
        env_vars: vars,
    };
    let mut invalid = input.clone();
    invalid.compose_yaml.clear();
    assert!(
        compose::deploy(&ctx, &id, &old.summary.id, compose::Action::Up, Some(invalid))
            .await
            .is_err()
    );
    assert_eq!(
        fs::read_to_string(orphan.join(".env")).await?,
        "CONTAINER_NAME=original"
    );
    compose::deploy(&ctx, &id, &old.summary.id, compose::Action::Up, Some(input.clone())).await?;
    let repaired = get_stack_detail(&ctx, &id, "dotnet").await?;
    assert!(repaired.summary.registered);
    assert!(repaired.missing_env_vars.is_empty());
    assert_eq!(
        repaired
            .env_vars
            .iter()
            .find(|v| v.key == "CONTAINER_NAME")
            .unwrap()
            .value,
        "original"
    );
    assert_eq!(fs::read_to_string(orphan.join("run.sh")).await?, "# fixture");
    assert!(
        host.calls
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.contains("'network' 'create' '1panel-network'"))
    );
    fs::write(orphan.join("run.sh"), "# user file").await?;
    input.expected_version = repaired.config_version.unwrap();
    compose::deploy(&ctx, &id, &repaired.summary.id, compose::Action::Up, Some(input)).await?;
    assert_eq!(fs::read_to_string(orphan.join("run.sh")).await?, "# user file");
    Ok(())
}
