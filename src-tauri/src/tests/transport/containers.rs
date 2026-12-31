use super::*;
use crate::{features::containers::types::*, features::containers::*};
use std::sync::Mutex;

#[derive(Default)]
struct Engine {
    calls: Mutex<Vec<String>>,
    fail: &'static str,
    samples: AtomicUsize,
    pause_start: std::sync::atomic::AtomicBool,
    starting: tokio::sync::Notify,
    resume: tokio::sync::Notify,
    created_config: Mutex<serde_json::Value>,
    pull_auth: Mutex<Option<serde_json::Value>>,
}

async fn fixture(fail: &'static str) -> AppResult<(tempfile::TempDir, Arc<AppState>, String, Arc<Engine>)> {
    let dir = tempfile::tempdir()?;
    let ctx = Arc::new(context(&dir).await?);
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let engine = Arc::new(Engine {
        fail,
        ..Default::default()
    });
    let mock = engine.clone();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            tokio::spawn(respond(socket, mock.clone()));
        }
    });
    let env = create(
        &ctx,
        EnvironmentConnection::TcpTls {
            endpoint: format!("tcp://{addr}"),
            tls_verify: false,
            ca_cert_pem: None,
            client_cert_pem: None,
            client_key_pem: None,
        },
    )
    .await?;
    Ok((dir, ctx, env.id, engine))
}

async fn respond(socket: tokio::net::TcpStream, engine: Arc<Engine>) -> std::io::Result<()> {
    let mut socket = BufReader::new(socket);
    let mut line = String::new();
    socket.read_line(&mut line).await?;
    let Some(path) = line.split_whitespace().nth(1).map(str::to_string) else {
        return Ok(());
    };
    let mut size = 0;
    loop {
        line.clear();
        if socket.read_line(&mut line).await? == 0 || line == "\r\n" {
            break;
        }
        if path.contains("/images/create") && line.to_ascii_lowercase().starts_with("x-registry-auth:") {
            use base64::{Engine as _, engine::general_purpose::STANDARD};
            let encoded = line.split_once(':').unwrap().1.trim();
            let bytes = STANDARD.decode(encoded).unwrap();
            *engine.pull_auth.lock().unwrap() = serde_json::from_slice(&bytes).ok();
        }
        if let Some(length) = line.to_lowercase().strip_prefix("content-length: ") {
            size = length.trim().parse().unwrap()
        }
    }
    let mut payload = vec![0; size];
    socket.read_exact(&mut payload).await?;
    let failure = !engine.fail.is_empty() && path.contains(engine.fail);
    engine.calls.lock().unwrap().push(path.clone());
    if path.contains("/new/start") && engine.pause_start.load(Ordering::Relaxed) {
        engine.starting.notify_one();
        engine.resume.notified().await;
    }
    let body = if failure {
        json!({"message":"mock failure"}).to_string()
    } else if path.contains("/containers/prune") {
        json!({"ContainersDeleted":[],"SpaceReclaimed":0}).to_string()
    } else if path.ends_with("/version") {
        json!({"ApiVersion":"1.41"}).to_string()
    } else if path.contains("/new/json") {
        json!({"Id":"new","Image":mock_image_id(),"Config":engine.created_config.lock().unwrap().clone()}).to_string()
    } else if path.contains("/managed/json") {
        json!({"Id":"managed","Name":"/managed","State":{"Running":true},"Config":{"Image":"web:latest","Labels":{"com.docker.compose.project":"demo","com.docker.compose.service":"web"}}}).to_string()
    } else if path.contains("/old/json") {
        json!({"Id":"old","Name":"/web","RestartCount":3,"State":{"Running":true,"Status":"running","Health":{"Status":"healthy"}},
            "Config":{"Image":"web:latest","Env":["A=x=y "],"Cmd":["echo","a b"],"Entrypoint":["sh"],"Tty":true,"OpenStdin":true,"Labels":{"example":"demo"}},
            "HostConfig":{"Tmpfs":{"/cache":"size=1m"},"CpuShares":512,"NanoCpus":1500000000,"Memory":134217728,"Privileged":true,"NetworkMode":"app",
              "RestartPolicy":{"Name":"on-failure","MaximumRetryCount":3},
              "PortBindings":{"80/tcp":[{"HostIp":"127.0.0.1","HostPort":"8080"},{"HostIp":"::1","HostPort":"8080"}]}},
            "Mounts":[{"Type":"volume","Name":"data","Source":"/var/lib/docker/volumes/data","Destination":"/data","RW":false},
                {"Type":"bind","Source":"/tmp/src","Destination":"/src","RW":true}],
            "NetworkSettings":{"Networks":{"app":{"Aliases":["api"],"IPAMConfig":{"IPv4Address":"172.19.0.8","IPv6Address":"fd00::8"}},"other":{"IPAddress":"10.0.0.2"}}}
        }).to_string()
    } else if path.contains("/images/") && path.contains("/json") {
        json!({"Id":mock_image_id()}).to_string()
    } else if path.contains("/containers/create") {
        let body: serde_json::Value = serde_json::from_slice(&payload).unwrap();
        assert_eq!(
            body["HostConfig"]["PortBindings"]["80/tcp"].as_array().unwrap().len(),
            2
        );
        *engine.created_config.lock().unwrap() = body.clone();
        assert_eq!(body["Env"][0], "A=x=y ");
        assert_eq!(body["HostConfig"]["Tmpfs"]["/cache"], "size=1m");
        assert_eq!(body["NetworkingConfig"]["EndpointsConfig"]["app"]["Aliases"][0], "api");
        json!({"Id":"new","Warnings":[]}).to_string()
    } else if path.contains("/images/create") {
        "{\"status\":\"done\"}\n".into()
    } else if path.ends_with("/containers/non-tty/json") {
        json!({"Config":{"Tty":false}}).to_string()
    } else if path.contains("/containers/non-tty/logs?") {
        "\x01\0\0\0\0\0\0\x04out\n\x02\0\0\0\0\0\0\x04err\n".into()
    } else if path.contains("/stats?") {
        let n = engine.samples.fetch_add(1, Ordering::SeqCst) + 1;
        format!(
            "{}\n",
            json!({"read":format!("2026-01-01T00:00:00.{n}00Z"),"cpu_stats":{"cpu_usage":{"total_usage":200},"system_cpu_usage":1800,"online_cpus":4},
            "precpu_stats":{"cpu_usage":{"total_usage":100},"system_cpu_usage":1000},
            "memory_stats":{"usage":n*100,"limit":1000},"networks":{"eth0":{"rx_bytes":42,"tx_bytes":16}},
            "blkio_stats":{"io_service_bytes_recursive":[{"op":"read","value":512},{"op":"Write","value":256},{"op":"Total","value":768}]}})
        )
    } else {
        String::new()
    };
    let status = if failure { "500 Error" } else { "200 OK" };
    socket
        .write_all(
            format!(
                "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .as_bytes(),
        )
        .await
}

#[tokio::test]
async fn get_container_recreate_spec_preserves_bindings_mounts_and_static_ips() -> AppResult<()> {
    let (_dir, ctx, env, _) = fixture("").await?;
    let s = get_container_recreate_spec(&ctx, &env, "old").await?;
    assert_eq!(s.name.as_deref(), Some("web"));
    assert_eq!(s.image, "web:latest");
    assert_eq!(s.env, ["A=x=y "]);
    assert_eq!(s.command, ["echo", "a b"]);
    assert_eq!(s.entrypoint, ["sh"]);
    assert_eq!(s.labels, ["example=demo"]);
    assert!(s.privileged && s.tty && s.open_stdin);
    assert_eq!((s.cpu_shares, s.cpu_quota_cores, s.memory_mb), (512, 1.5, 128));
    assert_eq!(s.restart_policy, "on-failure");
    assert_eq!(s.restart_max_retry, Some(3));
    assert_eq!(s.ports[0].host_ip, "127.0.0.1");
    assert_eq!(s.ports[0].host_port, Some(8080));
    assert_eq!(s.volumes[0].host_path, "data");
    assert!(s.volumes[0].read_only);
    assert_eq!(s.volumes[1].host_path, "/tmp/src");
    assert_eq!(s.network, "app");
    assert_eq!(s.ipv4_address, "172.19.0.8");
    assert_eq!(s.ipv6_address, "fd00::8");
    assert_eq!(s.extra_networks[0].ipv4_address, "");
    let d = get_container_detail(&ctx, &env, "old").await?;
    assert_eq!(d.health_status, "healthy");
    assert_eq!(get_container_detail(&ctx, &env, "managed").await?.stack, "demo");
    assert_eq!(d.networks[1].ipv4_address, "10.0.0.2");
    Ok(())
}

#[tokio::test]
async fn local_update_validates_before_stopping_and_pins_without_pulling() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("").await?;
    let err = update_container(&ctx, &env, "managed", None, |_| {}).await.unwrap_err();
    assert_eq!(err.code, "container.compose_managed");
    let err = update_container(&ctx, &env, "old", Some("sha256:old".into()), |_| {})
        .await
        .unwrap_err();
    assert_eq!(err.code, "security.image_mismatch");
    assert!(!engine.calls.lock().unwrap().iter().any(|p| p.contains("/stop")));
    let mut stages = vec![];
    update_container(&ctx, &env, "old", Some(mock_image_id()), |step| stages.push(step)).await?;
    assert_eq!(
        stages,
        [
            ContainerUpdateStep::Stop,
            ContainerUpdateStep::Create,
            ContainerUpdateStep::Start
        ]
    );
    assert_eq!(engine.created_config.lock().unwrap()["Image"], mock_image_id());
    assert!(
        !engine
            .calls
            .lock()
            .unwrap()
            .iter()
            .any(|p| p.contains("/images/create"))
    );
    Ok(())
}

#[tokio::test]
async fn recreate_container_pulls_before_stop_and_audits_success() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("").await?;
    let s = get_container_recreate_spec(&ctx, &env, "old").await?;
    crate::features::registries::create_registry(
        &ctx,
        crate::features::registries::types::CreateRegistryInput {
            name: "Hub".into(),
            server_address: "docker.io".into(),
            username: "alice".into(),
            password: format!("mock-{}", "password"),
            is_default: true,
        },
    )
    .await?;
    let key = format!("image_updates:{env}");
    db::kv::set(
        &ctx.db,
        &key,
        &json!([{"image":s.image,"status":"up_to_date","checked_at":"yesterday"}]),
    )
    .await?;
    let new_id = recreate_container(&ctx, &env, "old", s, true).await?;
    assert_eq!(new_id, "new");
    assert_eq!(db::kv::get(&ctx.db, &key).await?, Some(json!([])));
    let auth = engine.pull_auth.lock().unwrap().take().unwrap();
    assert_eq!(auth["username"], "alice");
    assert_eq!(auth["password"], "mock-password");
    let audit = db::activity::list(&ctx.db, Some(&env), 10).await?;
    assert_eq!(audit[0].resource_id.as_deref(), Some("new"));
    let calls = engine.calls.lock().unwrap();
    let last = &calls[calls.len() - 6..];
    for (path, expected) in last.iter().zip([
        "/images/create",
        "/old/stop",
        "/old/rename?name=web-clover-backup-",
        "/containers/create?name=web",
        "/new/start",
        "/containers/old",
    ]) {
        assert!(path.contains(expected), "{calls:?}");
    }
    Ok(())
}

#[tokio::test]
async fn recreate_container_rolls_back_start_failure() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("/new/start").await?;
    let s = get_container_recreate_spec(&ctx, &env, "old").await?;
    let err = recreate_container(&ctx, &env, "old", s, false).await.unwrap_err();
    assert_eq!(err.detail.as_deref(), Some("mock failure"));
    assert_eq!(err.params["rollback"], "restored");
    let logs = db::activity::list(&ctx.db, Some(&env), 10).await?;
    assert_eq!(logs[0].action, "recreate");
    assert_eq!(logs[0].status, "error");
    let calls = engine.calls.lock().unwrap();
    let last = &calls[calls.len() - 3..];
    assert!(last[0].contains("/containers/new?") && last[0].contains("force=true"));
    assert!(last[1].ends_with("/old/rename?name=web"));
    assert!(last[2].contains("/old/start"));
    Ok(())
}

#[tokio::test]
async fn prune_waits_until_recreate_has_restored_the_original() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("/new/start").await?;
    let spec = get_container_recreate_spec(&ctx, &env, "old").await?;
    engine.pause_start.store(true, Ordering::Relaxed);
    let recreate = recreate_container(&ctx, &env, "old", spec, false);
    let cleanup = async {
        engine.starting.notified().await;
        assert!(ctx.runtime.container_pruning.get(&env).try_write().is_err());
        assert!(ctx.runtime.container_pruning.get(&env).try_read().is_ok());
        assert!(ctx.runtime.container_pruning.get("other").try_write().is_ok());
        let prune = prune_stopped_containers(&ctx, &env);
        tokio::pin!(prune);
        assert!(futures_util::poll!(&mut prune).is_pending());
        engine.resume.notify_one();
        prune.await
    };
    let (recreated, pruned) = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        tokio::join!(recreate, cleanup)
    })
    .await
    .expect("prune and recreate deadlocked");
    assert!(recreated.is_err());
    pruned?;
    let calls = engine.calls.lock().unwrap();
    assert!(calls[calls.len() - 2].contains("/old/start"));
    assert!(calls.last().unwrap().contains("/containers/prune"));
    Ok(())
}

#[tokio::test]
async fn batch_container_action_keeps_errors_in_order() -> AppResult<()> {
    let (_dir, ctx, env, _) = fixture("/bad/start").await?;
    let result = batch_container_action(
        &ctx,
        &env,
        vec!["one".into(), "bad".into(), "two".into()],
        BatchContainerAction::Start,
    )
    .await?;
    assert_eq!(
        result.items.iter().map(|i| i.success).collect::<Vec<_>>(),
        [true, false, true]
    );
    assert_eq!(result.items[1].error.as_ref().unwrap().code, "docker.api_server_error");
    let logs = crate::db::activity::list(&ctx.db, Some(&env), 4).await?;
    let batch = logs.iter().find(|entry| entry.action == "batch").unwrap();
    assert_eq!(batch.status, "partial");
    let detail: serde_json::Value = serde_json::from_str(batch.detail.as_deref().unwrap())?;
    assert_eq!(detail["total"], 3);
    assert_eq!(detail["failed"], 1);
    Ok(())
}

#[tokio::test]
async fn get_container_logs_structured_demultiplexes_frames() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("").await?;
    let snapshot = get_container_logs_structured(
        &ctx,
        &env,
        "non-tty",
        ContainerLogsQuery {
            tail: 12,
            timestamps: true,
            stdout: true,
            stderr: true,
            since: Some(20),
            until: Some(40),
        },
    )
    .await?;
    assert!(!snapshot.truncated);
    let lines = snapshot.lines;
    assert_eq!(lines.len(), 2);
    assert_eq!((&*lines[0].stream, &*lines[0].line), ("stdout", "out"));
    assert_eq!((&*lines[1].stream, &*lines[1].line), ("stderr", "err"));
    let calls = engine.calls.lock().unwrap();
    let path = calls
        .iter()
        .find(|path| path.contains("/containers/non-tty/logs?"))
        .unwrap();
    assert!(
        path.contains("since=20")
            && path.contains("until=40")
            && path.contains("tail=12")
            && path.contains("timestamps=true")
    );
    Ok(())
}

#[tokio::test]
async fn inline_stats_keep_available_samples_and_report_total_failure() -> AppResult<()> {
    let (_dir, ctx, env, _) = fixture("/broken/stats").await?;
    let stats = list_containers_inline_stats(&ctx, &env, vec!["broken".into(), "old".into()]).await?;
    assert_eq!(stats.len(), 1);
    assert_eq!(stats[0].container_id, "old");
    assert_eq!((stats[0].net_rx_bytes, stats[0].net_tx_bytes), (42, 16));
    assert_eq!((stats[0].blk_read_bytes, stats[0].blk_write_bytes), (512, 256));
    assert!(
        list_containers_inline_stats(&ctx, &env, vec!["broken".into()])
            .await
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn restart_counts_cache_until_invalidated_and_report_total_failure() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("/broken/json").await?;
    let counts =
        list_containers_restart_counts(&ctx, &env, vec!["broken".into(), "old".into(), "managed".into()]).await?;
    assert_eq!(counts.len(), 2);
    assert_eq!(
        counts
            .iter()
            .find(|item| item.container_id == "old")
            .unwrap()
            .restart_count,
        3
    );
    assert_eq!(
        counts
            .iter()
            .find(|item| item.container_id == "managed")
            .unwrap()
            .restart_count,
        0
    );
    let calls_before = engine.calls.lock().unwrap().len();
    let cached = list_containers_restart_counts(&ctx, &env, vec!["old".into(), "managed".into()]).await?;
    assert_eq!(cached.len(), 2);
    assert_eq!(engine.calls.lock().unwrap().len(), calls_before);

    ctx.runtime.invalidate_container_summaries(&env);
    let refreshed = list_containers_restart_counts(&ctx, &env, vec!["old".into()]).await?;
    assert_eq!(refreshed[0].restart_count, 3);
    assert!(engine.calls.lock().unwrap().len() > calls_before);

    assert!(
        list_containers_restart_counts(&ctx, &env, vec!["broken".into()])
            .await
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn container_stats_returns_recent_live_samples_in_chronological_order() -> AppResult<()> {
    let (_dir, ctx, env, _) = fixture("").await?;
    for n in 1..=4 {
        let history = get_container_stats_history(&ctx, &env, "old").await?;
        let current = history.last().unwrap();
        assert_eq!(current.mem_used_bytes, n * 100);
        assert_eq!(current.mem_percent, n as f64 * 10.);
        assert_eq!(current.rx_per_sec, (n > 1).then_some(0.));
        assert_eq!(current.cpu_percent, Some(50.));
        assert!(history.windows(2).all(|pair| pair[0].sampled_at < pair[1].sampled_at));
    }
    Ok(())
}

#[tokio::test]
async fn recreate_container_does_not_stop_on_pull_failure() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("/images/create").await?;
    let s = get_container_recreate_spec(&ctx, &env, "old").await?;
    let key = format!("image_updates:{env}");
    let cached = json!([{"image":s.image,"status":"up_to_date","checked_at":"yesterday"}]);
    db::kv::set(&ctx.db, &key, &cached).await?;
    let err = recreate_container(&ctx, &env, "old", s, true).await.unwrap_err();
    assert_eq!(db::kv::get(&ctx.db, &key).await?, Some(cached));
    assert_eq!(err.detail.as_deref(), Some("mock failure"));
    assert!(!engine.calls.lock().unwrap().iter().any(|p| p.contains("/stop")));
    Ok(())
}

#[tokio::test]
async fn recreate_container_restores_after_rename_or_create_failure() -> AppResult<()> {
    for fail in ["/old/rename?name=web-clover", "/containers/create"] {
        let (_dir, ctx, env, engine) = fixture(fail).await?;
        let s = get_container_recreate_spec(&ctx, &env, "old").await?;
        let err = recreate_container(&ctx, &env, "old", s, false).await.unwrap_err();
        assert_eq!(err.detail.as_deref(), Some("mock failure"));
        let calls = engine.calls.lock().unwrap();
        assert!(calls.last().unwrap().contains("/old/start"));
        assert_eq!(
            calls.iter().any(|p| p.ends_with("/old/rename?name=web")),
            fail == "/containers/create"
        );
    }
    Ok(())
}

#[tokio::test]
async fn duplicate_start_failure_cleans_up_only_the_new_container() -> AppResult<()> {
    let (_dir, ctx, env, engine) = fixture("/new/start").await?;
    let mut s = get_container_recreate_spec(&ctx, &env, "old").await?;
    s.name = Some("web-copy".into());
    let err = run_container(&ctx, &env, s).await.unwrap_err();
    assert_eq!(err.detail.as_deref(), Some("mock failure"));
    let calls = engine.calls.lock().unwrap();
    assert!(calls.last().unwrap().ends_with("/containers/new"));
    assert!(
        !calls
            .iter()
            .any(|p| p.contains("/old/stop") || p.contains("/old/rename"))
    );
    Ok(())
}

#[tokio::test]
async fn container_history_rolls_over_one_minute_per_container() -> AppResult<()> {
    let (_dir, ctx, env, _) = fixture("").await?;
    let sample = get_container_stats_history(&ctx, &env, "other").await?.remove(0);
    let history = ctx.runtime.metrics_for(&env);
    let mut points = Vec::new();
    for sampled_at in sample.sampled_at - 90..=sample.sampled_at {
        points = history.record_container(
            "old",
            ContainerStatsPoint {
                sampled_at,
                ..sample.clone()
            },
        );
    }
    assert_eq!(points.len(), 61);
    assert_eq!(points[0].sampled_at, sample.sampled_at - 60);
    let updated = history.record_container(
        "old",
        ContainerStatsPoint {
            mem_used_bytes: 123,
            ..sample.clone()
        },
    );
    assert_eq!(updated.len(), 61);
    assert_eq!(updated.last().unwrap().mem_used_bytes, 123);
    let other = history.record_container(
        "other",
        ContainerStatsPoint {
            sampled_at: sample.sampled_at + 2,
            ..sample
        },
    );
    assert_eq!(other.len(), 2);
    assert_eq!(other[0].mem_used_bytes, 100);
    Ok(())
}

fn mock_image_id() -> String {
    format!("sha256:{}", "a".repeat(64))
}

#[tokio::test]
async fn safe_pull_checks_exact_report_before_any_disruption() -> AppResult<()> {
    use crate::{features::security::types::*, features::security::*};
    let (_dir, ctx, env, engine) = fixture("").await?;
    let policy = |max_critical| UpdateSecurityPolicyInput {
        safe_pull_enabled: true,
        block_severity: "critical".into(),
        max_critical,
        max_high: None,
        preferred_scanner: "auto".into(),
        ignore_unfixed: false,
    };
    update_security_policy(&ctx, &env, policy(0)).await?;
    let report = |id: String| ImportSecurityReportInput {
        image_ref: "web:latest".into(),
        report_json: json!({
            "Metadata":{"ImageID":id},
            "Results":[{
                "Target":"demo", "Class":"os-pkgs",
                "Vulnerabilities":[{
                    "VulnerabilityID":"CVE-2025-0001", "PkgName":"demo", "InstalledVersion":"1", "Severity":"CRITICAL"
                }]
            }]
        })
        .to_string(),
    };
    assert_eq!(
        import_security_report(&ctx, &env, report(format!("sha256:{}", "b".repeat(64))))
            .await
            .unwrap_err()
            .code,
        "security.image_mismatch"
    );
    for reason in ["security.report_not_found", "security.threshold_exceeded"] {
        let spec = get_container_recreate_spec(&ctx, &env, "old").await?;
        engine.calls.lock().unwrap().clear();
        let err = recreate_container(&ctx, &env, "old", spec, true).await.unwrap_err();
        assert_eq!(err.code, "security.safe_pull_blocked");
        assert_eq!(err.detail.as_deref(), Some(reason));
        let calls = engine.calls.lock().unwrap().clone();
        let pull = calls.iter().position(|p| p.contains("/images/create")).unwrap();
        assert!(calls[pull + 1].contains("/images/") && calls[pull + 1].contains("/json"));
        assert!(
            !calls
                .iter()
                .any(|p| p.contains("/stop") || p.contains("/rename") || p.contains("/containers/create"))
        );
        let activity = db::activity::list(&ctx.db, Some(&env), 10).await?;
        assert!(
            activity
                .iter()
                .any(|a| a.action == "safe_pull" && a.detail.as_deref() == Some(reason))
        );
        assert!(!activity.iter().any(|a| a.action == "scan_image"));
        if reason == "security.report_not_found" {
            let doc = import_security_report(&ctx, &env, report(mock_image_id())).await?;
            assert_eq!(doc.summary.critical_count, 1);
            let newest = import_security_report(&ctx, &env, report(mock_image_id())).await?;
            let rows = list_vulnerability_scans(
                &ctx,
                &env,
                crate::features::security::types::VulnerabilityScanQuery {
                    latest_per_image: false,
                    ..Default::default()
                },
            )
            .await?;
            assert_eq!((rows.total, rows.items.len()), (2, 2));
            let oldest = list_vulnerability_scans(
                &ctx,
                &env,
                crate::features::security::types::VulnerabilityScanQuery {
                    sort: Some(crate::features::security::types::VulnerabilityScanSort {
                        id: "scanned_at".into(),
                        desc: false,
                    }),
                    limit: Some(1),
                    ..Default::default()
                },
            )
            .await?;
            assert_eq!(oldest.items[0].id, doc.summary.id);
            let latest = list_vulnerability_scans(
                &ctx,
                &env,
                crate::features::security::types::VulnerabilityScanQuery {
                    latest_per_image: true,
                    ..Default::default()
                },
            )
            .await?;
            assert_eq!((latest.total, latest.items.len()), (1, 1));
            assert_eq!(latest.items[0].id, newest.summary.id);
            assert_eq!(
                get_vulnerability_scan_detail(&ctx, &env, &rows.items[0].id)
                    .await?
                    .findings
                    .len(),
                1
            );
            assert!(
                get_vulnerability_scan_detail(&ctx, "other", &rows.items[0].id)
                    .await
                    .is_err()
            );
        }
    }
    update_security_policy(&ctx, &env, policy(1)).await?;
    let spec = get_container_recreate_spec(&ctx, &env, "old").await?;
    assert_eq!(recreate_container(&ctx, &env, "old", spec, true).await?, "new");
    assert_eq!(engine.created_config.lock().unwrap()["Image"], mock_image_id());
    let next = get_container_recreate_spec(&ctx, &env, "new").await?;
    assert_eq!(next.image, "web:latest");
    assert!(engine.calls.lock().unwrap().iter().any(|p| p.contains("/new/start")));
    Ok(())
}
