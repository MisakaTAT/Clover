use crate::{
    AppError, AppResult, AppState,
    docker::client::docker_api_error,
    features::system::dashboard_types::{
        DiskItemStatus, DiskUsageCategory, DiskUsageItem, DockerDiskDetails, DockerDiskUsage,
    },
    features::volumes::types::VolumeTarget,
    transport::EnvironmentContext,
};
use bollard::{models::SystemDataUsageResponse, query_parameters::DataUsageOptionsBuilder};
use http_body_util::BodyExt;
use serde_json::Value;

pub async fn get_docker_disk_usage(ctx: &AppState, env_id: &str) -> AppResult<DockerDiskUsage> {
    Ok(read(ctx, env_id, false).await?.usage)
}

pub(super) async fn get_docker_disk_details(ctx: &AppState, env_id: &str) -> AppResult<DockerDiskDetails> {
    read(ctx, env_id, true).await
}

async fn read(ctx: &AppState, env_id: &str, verbose: bool) -> AppResult<DockerDiskDetails> {
    let revision = ctx.runtime.connection_revision(env_id);
    let env = ctx.environment_context(env_id).await?;
    let timeout = crate::config::timeouts::DOCKER_HTTP_REQUEST_TIMEOUT;
    tokio::time::timeout(timeout, fetch(&env, verbose, env_id, revision))
        .await
        .map_err(|_| {
            AppError::timeout("docker.request_timeout")
                .with_detail(format!(
                    "Docker disk usage request exceeded {} seconds",
                    timeout.as_secs()
                ))
                .retryable(true)
        })?
}

async fn fetch(env: &EnvironmentContext, verbose: bool, env_id: &str, revision: u32) -> AppResult<DockerDiskDetails> {
    let docker = env.docker.docker().await?;
    let version = docker.client_version();
    if version.minor_version >= 53 {
        let opts = DataUsageOptionsBuilder::default().verbose(verbose).build();
        return Ok(report(docker.df(Some(opts)).await?, env_id, revision));
    }
    // Older engines return per-resource arrays that Bollard's current DTO silently discards.
    let request = hyper::Request::get(format!(
        "http://localhost/v{}.{}/system/df",
        version.major_version, version.minor_version
    ))
    .body(bollard::body_full(bytes::Bytes::new()))
    .map_err(|e| AppError::internal("docker.request_failed").with_source(e))?;
    let response = env.docker.transport.send_pooled(request).await?;
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .map_err(|e| AppError::unavailable("docker.request_failed").with_source(e))?
        .to_bytes();
    if !status.is_success() {
        return Err(docker_api_error(
            status.as_u16(),
            Some(String::from_utf8_lossy(&bytes).into_owned()),
        ));
    }
    let data: Value =
        serde_json::from_slice(&bytes).map_err(|e| AppError::internal("docker.request_failed").with_source(e))?;
    if data.get("ImageUsage").is_some() {
        return serde_json::from_value(data)
            .map(|data| report(data, env_id, revision))
            .map_err(|e| AppError::internal("docker.request_failed").with_source(e));
    }
    Ok(legacy_report(data, verbose, env_id, revision))
}

fn legacy_report(mut data: Value, verbose: bool, env_id: &str, revision: u32) -> DockerDiskDetails {
    let mut result = DockerDiskDetails::new(legacy(&data));
    if verbose {
        let mut items = |key: &str| match data.get_mut(key).map(Value::take) {
            Some(Value::Array(rows)) => Some(rows),
            _ => None,
        };
        result.populate(
            items("Images"),
            items("Containers"),
            items("Volumes"),
            items("BuildCache"),
            env_id,
            revision,
        );
    }
    result
}

fn totals(
    images: DiskUsageCategory,
    containers: DiskUsageCategory,
    volumes: DiskUsageCategory,
    build_cache: DiskUsageCategory,
) -> DockerDiskUsage {
    let categories = [&images, &containers, &volumes, &build_cache];
    let total_bytes = categories.iter().map(|c| c.size_bytes).sum();
    let total_reclaimable_bytes = categories.iter().map(|c| c.reclaimable_bytes).sum();
    DockerDiskUsage {
        images,
        containers,
        volumes,
        build_cache,
        total_bytes,
        total_reclaimable_bytes,
    }
}

fn report(data: SystemDataUsageResponse, env_id: &str, revision: u32) -> DockerDiskDetails {
    let category = |count: Option<i64>, size: Option<i64>, reclaim: Option<i64>| DiskUsageCategory {
        count: count.unwrap_or_default().clamp(0, u32::MAX as i64) as u32,
        size_bytes: size.unwrap_or_default().max(0) as u64,
        reclaimable_bytes: reclaim.unwrap_or_default().max(0) as u64,
    };
    let i = data.image_usage.unwrap_or_default();
    let c = data.container_usage.unwrap_or_default();
    let v = data.volume_usage.unwrap_or_default();
    let b = data.build_cache_usage.unwrap_or_default();
    let usage = totals(
        category(i.total_count, i.total_size, i.reclaimable),
        category(c.total_count, c.total_size, c.reclaimable),
        category(v.total_count, v.total_size, v.reclaimable),
        category(b.total_count, b.total_size, b.reclaimable),
    );
    let mut result = DockerDiskDetails::new(usage);
    result.populate(i.items, c.items, v.items, b.items, env_id, revision);
    result
}

impl DockerDiskDetails {
    fn new(usage: DockerDiskUsage) -> Self {
        Self {
            usage,
            images: vec![],
            containers: vec![],
            volumes: vec![],
            build_cache: vec![],
        }
    }

    fn populate(
        &mut self,
        images: Option<Vec<Value>>,
        containers: Option<Vec<Value>>,
        volumes: Option<Vec<Value>>,
        cache: Option<Vec<Value>>,
        env_id: &str,
        revision: u32,
    ) {
        use DiskItemStatus::*;
        let refs = |value: &Value| match value.as_u64() {
            Some(0) => Reclaimable,
            Some(_) => InUse,
            None => Unknown,
        };
        self.images = rows(images, |v| {
            let name = v["RepoTags"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .find(|tag| *tag != "<none>:<none>");
            item(v, name, v["Size"].as_u64(), refs(&v["Containers"]))
        });
        self.containers = rows(containers, |v| {
            let name = v["Names"][0].as_str().map(|n| n.trim_start_matches('/'));
            let status = match v["State"].as_str() {
                Some("exited" | "dead" | "created") => Reclaimable,
                Some("running" | "paused" | "restarting") => InUse,
                _ => Unknown,
            };
            item(v, name, v["SizeRw"].as_u64(), status)
        });
        self.volumes = rows(volumes, |v| {
            let usage = &v["UsageData"];
            let status = match refs(&usage["RefCount"]) {
                Reclaimable if v["Driver"] != "local" => Retained,
                status => status,
            };
            let mut row = item(v, v["Name"].as_str(), usage["Size"].as_u64(), status)?;
            if status == Reclaimable {
                row.volume_target = serde_json::from_value(v.clone())
                    .ok()
                    .and_then(|volume| VolumeTarget::from_volume(&volume, env_id, revision));
                if row.volume_target.is_none() {
                    row.status = Unknown;
                }
            }
            Some(row)
        });
        self.build_cache = rows(cache, |v| {
            let status = match v["InUse"].as_bool() {
                Some(false) => Reclaimable,
                Some(true) => InUse,
                None => Unknown,
            };
            item(v, v["Type"].as_str(), v["Size"].as_u64(), status)
        });
    }
}

// Keep raw labels, commands and build descriptions out of IPC.
fn item(v: &Value, name: Option<&str>, size_bytes: Option<u64>, status: DiskItemStatus) -> Option<DiskUsageItem> {
    let id = v["Id"]
        .as_str()
        .or_else(|| v["ID"].as_str())
        .or_else(|| v["Name"].as_str())?;
    Some(DiskUsageItem {
        id: id.to_owned(),
        name: name.unwrap_or(id).to_owned(),
        size_bytes,
        status,
        volume_target: None,
    })
}

fn rows(values: Option<Vec<Value>>, map: impl Fn(&Value) -> Option<DiskUsageItem>) -> Vec<DiskUsageItem> {
    let mut rows: Vec<_> = values.unwrap_or_default().iter().filter_map(map).collect();
    rows.sort_unstable_by_key(|row| std::cmp::Reverse(row.size_bytes));
    rows
}

fn legacy(data: &Value) -> DockerDiskUsage {
    let mut images = DiskUsageCategory::default();
    let mut containers = DiskUsageCategory::default();
    let mut volumes = DiskUsageCategory::default();
    let mut build_cache = DiskUsageCategory::default();
    let items = |key: &str| data[key].as_array().map(Vec::as_slice).unwrap_or_default();
    let mut active_layers = 0;
    for image in items("Images") {
        images.count += 1;
        let size = image["Size"].as_u64().unwrap_or_default();
        images.size_bytes += size;
        if image["Containers"] == 0 {
            images.reclaimable_bytes += size.saturating_sub(image["SharedSize"].as_u64().unwrap_or_default());
        } else {
            active_layers += size;
        }
    }
    // LayersSize counts shared layers only once. Match the legacy CLI's active-image deduction.
    if let Some(size) = data["LayersSize"].as_u64() {
        images.size_bytes = size;
        images.reclaimable_bytes = size.saturating_sub(active_layers);
    }
    for c in items("Containers") {
        containers.count += 1;
        let size = c["SizeRw"].as_u64().unwrap_or_default();
        containers.size_bytes += size;
        if matches!(c["State"].as_str(), Some("exited" | "dead" | "created")) {
            containers.reclaimable_bytes += size;
        }
    }
    for v in items("Volumes") {
        volumes.count += 1;
        let size = v["UsageData"]["Size"].as_u64().unwrap_or_default();
        volumes.size_bytes += size;
        if v["UsageData"]["RefCount"] == 0 {
            volumes.reclaimable_bytes += size;
        }
    }
    for b in items("BuildCache") {
        build_cache.count += 1;
        if b["Shared"] == true {
            continue;
        }
        let size = b["Size"].as_u64().unwrap_or_default();
        build_cache.size_bytes += size;
        if b["InUse"] == false {
            build_cache.reclaimable_bytes += size;
        }
    }
    totals(images, containers, volumes, build_cache)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn daemon_totals() {
        let data = report(
            serde_json::from_value(serde_json::json!({
                "ImageUsage":{"TotalCount":2,"TotalSize":42,"Reclaimable":8},
                "ContainerUsage":{"TotalCount":1,"TotalSize":10,"Reclaimable":0},
                "VolumeUsage":{"TotalSize":12,"Reclaimable":12},
                "BuildCacheUsage":{"TotalSize":8,"Reclaimable":4}
            }))
            .unwrap(),
            "dev",
            1,
        )
        .usage;
        assert_eq!(
            (data.images.count, data.total_bytes, data.total_reclaimable_bytes),
            (2, 72, 24)
        );
    }

    #[test]
    fn detailed_report_keeps_daemon_totals_and_limits_volume_scope() {
        use DiskItemStatus::*;
        let data=report(serde_json::from_value(serde_json::json!({
        "ImageUsage":{"TotalCount":2,"TotalSize":100,"Reclaimable":30,"Items":[
          {"Id":"unused","RepoTags":["<none>:<none>","demo:v2"],"Containers":0,"Size":80},
          {"Id":"live","Containers":1,"Size":70}]},
        "VolumeUsage":{"TotalCount":3,"Items":[
          {"Name":"data","Driver":"local","CreatedAt":"2026-01-01T00:00:00Z","Scope":"local","Options":{},"Mountpoint":"/data","Labels":{},"UsageData":{"RefCount":0,"Size":40}},
          {"Name":"anon","Driver":"local","CreatedAt":"2026-01-01T00:00:00Z","Scope":"local","Options":{},"Mountpoint":"/data","Labels":{"com.docker.volume.anonymous":""},"UsageData":{"RefCount":0,"Size":20}},
          {"Name":"remote","Driver":"other","UsageData":{"RefCount":0,"Size":-1}}]},
        "BuildCacheUsage":{"TotalCount":1,"Items":[{"ID":"layer","InUse":false,"Type":"regular","Size":50}]}
    })).unwrap(), "dev", 1);
        assert_eq!(data.usage.images.reclaimable_bytes, 30);
        assert_eq!(data.images[0].name, "demo:v2");
        assert_eq!(data.images[1].status, InUse);
        assert_eq!(data.volumes[0].status, Reclaimable);
        assert_eq!(data.volumes[1].status, Reclaimable);
        assert_eq!(data.volumes[2].size_bytes, None);
        assert_eq!(data.volumes[2].status, Retained);
        assert_eq!(data.build_cache[0].id, "layer");
        assert_eq!(data.build_cache[0].status, Reclaimable);
    }

    #[test]
    fn volume_preview_requires_identity_and_tracks_recreation() {
        let preview = |created: Option<&str>| {
            let json = serde_json::json!({"Volumes": [{
                "Name":"data", "Driver":"local", "Mountpoint":"/data", "Scope":"local",
                "CreatedAt":created, "Labels":null, "Options":null, "UsageData":{"Size":10,"RefCount":0}
            }]});
            legacy_report(json, true, "dev", 1).volumes.remove(0)
        };
        assert_eq!(preview(None).status, DiskItemStatus::Unknown);
        let original = preview(Some("2026-01-01T00:00:00Z")).volume_target.unwrap();
        let replacement = preview(Some("2026-01-01T00:00:01Z")).volume_target.unwrap();
        assert_eq!(original.name, replacement.name);
        assert_ne!(original, replacement);
    }

    #[test]
    fn legacy_details_preserve_unknowns_and_do_not_double_count_shared_layers() {
        use DiskItemStatus::*;
        let json = serde_json::json!({
            "LayersSize":120,"Images":[{"Id":"a","Size":90,"Containers":1},{"Id":"b","Size":60,"Containers":0}],
            "Containers":[{"Id":"c","Names":["/web"],"State":"exited","SizeRw":4},{"Id":"d","State":"unknown"}],
            "Volumes":[{"Name":"data","Driver":"local","CreatedAt":"2026-01-01T00:00:00Z","Scope":"local","Options":{},"Mountpoint":"/data","Labels":{},"UsageData":{"RefCount":0,"Size":12}}],
            "BuildCache":[{"ID":"x","InUse":false,"Shared":true,"Size":30}]
        });
        let summary = legacy_report(json.clone(), false, "dev", 1);
        assert!(summary.images.is_empty());
        let data = legacy_report(json, true, "dev", 1);
        assert_eq!(data.usage.total_reclaimable_bytes, 46);
        assert_eq!(data.containers[0].name, "web");
        assert_eq!(data.containers[0].status, Reclaimable);
        assert_eq!(data.containers[1].status, Unknown);
        assert_eq!(data.volumes[0].status, Reclaimable);
    }
}
