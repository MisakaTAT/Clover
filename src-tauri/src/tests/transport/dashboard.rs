use super::*;

pub(super) fn dashboard_response(path: &str, payload: &[u8]) -> Option<String> {
    let path = path.split('?').next()?;
    let path = path.strip_prefix("/v1.41").unwrap_or(path);
    let result = match path {
        "/info" => json!({"Name":"mock","Containers":5,"ServerVersion":"27.5.1"}),
        "/system/df" => json!({
            "LayersSize":120,"Images":[{"Containers":1,"Size":80},{"Containers":0,"Size":60,"SharedSize":20}],
            "Containers":[{"State":"running","SizeRw":5},{"State":"exited","SizeRw":2}],
            "Volumes":[{"UsageData":{"Size":10,"RefCount":0}},{"UsageData":{"Size":-1,"RefCount":1}}],
            "BuildCache":[{"Size":4,"InUse":false},{"Size":12,"InUse":true},{"Size":77,"Shared":true,"InUse":false}]
        }),
        "/containers/json" => json!([
            {"Id":"a","Names":["/api"],"State":"running","Status":"Up 2 minutes (unhealthy)"},
            {"Id":"b","State":"exited","Status":"Exited (0) 2 days ago"},
            {"Id":"c","State":"exited","Status":"Exited (137) 1 minute ago"},
            {"Id":"d","State":"dead"},{"Id":"e","State":"restarting"}
        ]),
        "/containers/a/json" => json!({"RestartCount":3,"State":{"Health":{"Status":"unhealthy"}}}),
        "/containers/c/json" => json!({"State":{"ExitCode":137}}),
        "/containers/d/json" | "/containers/e/json" => json!({}),
        "/networks/lan" => {
            json!({"Name":"lan","Id":"n1","IPAM":{"Config":[{"Subnet":"10.0.0.0/24","Gateway":"10.0.0.1"}]},
            "Containers":{"abc":{"Name":"api","IPv4Address":"10.0.0.2/24","IPv6Address":"::2/64","MacAddress":"00:11:22:33:44:55"}}})
        }
        "/networks/lan/connect" => {
            let input: serde_json::Value = serde_json::from_slice(payload).unwrap();
            assert_eq!(input["Container"], "abc");
            assert_eq!(input["EndpointConfig"]["Aliases"], json!(["web"]));
            assert_eq!(
                input["EndpointConfig"]["IPAMConfig"],
                json!({"IPv4Address":"10.0.0.2","IPv6Address":"::2"})
            );
            return Some(String::new());
        }
        "/networks/lan/disconnect" => {
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(payload).unwrap(),
                json!({"Container":"abc","Force":true})
            );
            return Some(String::new());
        }
        _ => return None,
    };
    Some(result.to_string())
}

#[cfg(unix)]
async fn fixture() -> AppResult<(tempfile::TempDir, Arc<AppState>, String)> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("df");
    let listener = tokio::net::UnixListener::bind(&path)?;
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(serve(stream, Arc::default()));
        }
    });
    let ctx = Arc::new(context(&dir).await?);
    let env = create(
        &ctx,
        EnvironmentConnection::Local {
            socket_path: Some(path.to_string_lossy().into_owned()),
        },
    )
    .await?;
    Ok((dir, ctx, env.id))
}

#[cfg(unix)]
#[tokio::test]
async fn diagnostics_keep_the_live_transport() -> AppResult<()> {
    let (_dir, ctx, id) = fixture().await?;
    let live = ctx.environment_context(&id).await?;
    let info = crate::features::system::check_docker_access(&ctx, id.clone()).await?;
    assert_eq!(info.name, "mock");
    assert!(Arc::ptr_eq(&live, &ctx.environment_context(&id).await?));
    assert!(live.docker.api_version().await.is_ok());
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn dashboard_round_trip() -> AppResult<()> {
    use crate::features::system::get_dashboard_summary;
    let (_dir, ctx, id) = fixture().await?;
    for i in 1..=61 {
        let sample = db::metrics::MetricSample {
            id: 0,
            environment_id: id.clone(),
            container_id: None,
            cpu_percent: 1.,
            mem_used_bytes: 10,
            mem_limit_bytes: 20,
            net_rx_bytes: 0,
            net_tx_bytes: 0,
            blk_read_bytes: 0,
            blk_write_bytes: 0,
            sampled_at: i,
        };
        db::metrics::insert(&ctx.db, &sample).await?;
    }
    let d = get_dashboard_summary(&ctx, id.clone()).await?;
    assert_eq!(d.info.name, "mock");
    assert_eq!(
        (d.disk_usage.total_bytes, d.disk_usage.total_reclaimable_bytes),
        (153, 56)
    );
    assert_eq!(d.disk_usage.images.count, 2);
    assert_eq!(d.disk_usage.volumes.reclaimable_bytes, 10);
    assert_eq!(d.disk_usage.build_cache.reclaimable_bytes, 4);
    assert_eq!(d.problem_containers.len(), 4);
    assert!(!d.problem_containers.iter().any(|p| p.id == "b"));
    let api = d.problem_containers.iter().find(|p| p.id == "a").unwrap();
    assert_eq!(api.health_status.as_deref(), Some("unhealthy"));
    assert_eq!(api.restart_count, 3);
    assert_eq!(d.metrics_history.len(), 30);
    assert_eq!(d.metrics_history[0].sampled_at, 33);
    assert_eq!(
        d.metrics_history[29].mem_used_bytes,
        d.host_metrics.unwrap().mem_used_bytes
    );
    assert_eq!(db::metrics::list(&ctx.db, &id, None, 100).await?.len(), 60);
    delete_environment(&ctx, &id).await?;
    assert!(db::metrics::list(&ctx.db, &id, None, 100).await?.is_empty());
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn network_round_trip() -> AppResult<()> {
    use crate::{features::networks::types::*, features::networks::*};
    let (_dir, ctx, id) = fixture().await?;
    let n = get_network_detail(&ctx, id.clone(), "lan".into()).await?;
    assert_eq!(n.subnet, "10.0.0.0/24");
    assert_eq!(n.containers[0].ipv4_address, "10.0.0.2/24");
    assert_eq!(n.containers[0].mac_address, "00:11:22:33:44:55");
    connect_container_to_network(
        &ctx,
        id.clone(),
        "lan".into(),
        NetworkConnectInput {
            container_id: "abc".into(),
            ipv4_address: Some("10.0.0.2".into()),
            ipv6_address: Some("::2".into()),
            aliases: vec!["web".into()],
        },
    )
    .await?;
    disconnect_container_from_network(
        &ctx,
        id.clone(),
        "lan".into(),
        NetworkDisconnectInput {
            container_id: "abc".into(),
            force: true,
        },
    )
    .await?;
    let logs = db::activity::list(&ctx.db, Some(&id), 10).await?;
    let logs: Vec<_> = logs.iter().filter(|r| r.resource_type == "network").collect();
    assert_eq!(logs.len(), 3);
    assert!(logs.iter().all(|l| l.status == "ok" && l.resource_type == "network"));
    Ok(())
}
