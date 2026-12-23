use crate::{
    AppError, AppResult, AppState,
    docker::client::{docker_api_error, map_bollard_error},
    features::system::dashboard_types::{DiskUsageCategory, DockerDiskUsage},
    transport::EnvironmentContext,
};
use bollard::models::SystemDataUsageResponse;
use http_body_util::BodyExt;
use serde_json::Value;

pub async fn get_docker_disk_usage(ctx: &AppState, env_id: String) -> AppResult<DockerDiskUsage> {
    let env = ctx.environment_context(&env_id).await?;
    let timeout = std::time::Duration::from_secs(crate::config::timeouts::DOCKER_HTTP_REQUEST_TIMEOUT_SECS);
    tokio::time::timeout(timeout, fetch(&env))
        .await
        .map_err(|_| AppError::timeout("docker.request_timeout").retryable(true))?
}

async fn fetch(env: &EnvironmentContext) -> AppResult<DockerDiskUsage> {
    let docker = env.docker.docker().await?;
    let version = docker.client_version();
    if version.minor_version >= 53 {
        return docker.df(None).await.map(summary).map_err(map_bollard_error);
    }
    // Older engines return per-resource arrays that Bollard's current DTO silently discards.
    let request = hyper::Request::get(format!(
        "http://localhost/v{}.{}/system/df",
        version.major_version, version.minor_version
    ))
    .body(bollard::body_full(bytes::Bytes::new()))
    .map_err(|e| AppError::internal("docker.request_failed").with_source(e))?;
    let response = env.transport.send_pooled(request).await.map_err(map_bollard_error)?;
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
            .map(summary)
            .map_err(|e| AppError::internal("docker.request_failed").with_source(e));
    }
    Ok(legacy(&data))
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

fn summary(data: SystemDataUsageResponse) -> DockerDiskUsage {
    let category = |count: Option<i64>, size: Option<i64>, reclaim: Option<i64>| DiskUsageCategory {
        count: count.unwrap_or_default().clamp(0, u32::MAX as i64) as u32,
        size_bytes: size.unwrap_or_default().max(0) as u64,
        reclaimable_bytes: reclaim.unwrap_or_default().max(0) as u64,
    };
    let i = data.image_usage.unwrap_or_default();
    let c = data.container_usage.unwrap_or_default();
    let v = data.volume_usage.unwrap_or_default();
    let b = data.build_cache_usage.unwrap_or_default();
    totals(
        category(i.total_count, i.total_size, i.reclaimable),
        category(c.total_count, c.total_size, c.reclaimable),
        category(v.total_count, v.total_size, v.reclaimable),
        category(b.total_count, b.total_size, b.reclaimable),
    )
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
        let data = summary(
            serde_json::from_value(serde_json::json!({
                "ImageUsage":{"TotalCount":2,"TotalSize":42,"Reclaimable":8},
                "ContainerUsage":{"TotalCount":1,"TotalSize":10,"Reclaimable":0},
                "VolumeUsage":{"TotalSize":12,"Reclaimable":12},
                "BuildCacheUsage":{"TotalSize":8,"Reclaimable":4}
            }))
            .unwrap(),
        );
        assert_eq!(
            (data.images.count, data.total_bytes, data.total_reclaimable_bytes),
            (2, 72, 24)
        );
    }
}
