use super::{COMPOSE_FILES, ResolvedStack, config, read_env_disk, read_yaml_disk};
use crate::{
    AppError, AppResult, AppState,
    db::stacks::{self, Stack},
    docker::mapping::api_container_to_dto,
    features::containers::container_summaries,
    features::containers::types::Container,
    features::stacks::types::*,
    transport::executor::HostKind,
};
use bollard::models::ContainerSummary;
use futures_util::{StreamExt, stream};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Default)]
pub(super) struct Project {
    pub(super) working_dir: Option<String>,
    pub(super) compose_file: Option<String>,
    pub(super) containers: Vec<Container>,
    pub(super) container_services: BTreeMap<String, String>,
    pub(super) running: u32,
}

pub(super) type Projects = BTreeMap<String, Project>;

pub(super) fn group(rows: &[ContainerSummary]) -> Projects {
    let mut projects = Projects::new();
    for row in rows {
        let Some(labels) = row.labels.as_ref() else {
            continue;
        };
        let label = |key: &str| labels.get(key).filter(|v| !v.is_empty());
        let Some(name) = label("com.docker.compose.project") else {
            continue;
        };
        let p = projects.entry(name.clone()).or_default();
        if p.working_dir.is_none() {
            p.working_dir = label("com.docker.compose.project.working_dir").cloned();
        }
        if p.compose_file.is_none()
            && let Some(files) = label("com.docker.compose.project.config_files")
        {
            let first = files.split(',').next().unwrap_or_default().trim();
            p.compose_file = first
                .rsplit(['/', '\\'])
                .next()
                .filter(|name| !name.is_empty())
                .map(str::to_owned);
        }
        let service = label("com.docker.compose.service").cloned();
        let container = api_container_to_dto(row);
        if let Some(service) = service {
            p.container_services.insert(container.id.clone(), service);
        }
        p.running += u32::from(container.state == "running");
        p.containers.push(container);
    }
    projects
}

pub(super) async fn forget_pulled_images(ctx: &AppState, row: &Stack, service: Option<&str>) {
    let env_id = &row.environment_id;
    ctx.runtime.invalidate_container_summaries(env_id);
    let rows = match container_summaries(ctx, env_id).await {
        Ok(rows) => rows,
        Err(error) => {
            log::warn!(
                "Could not refresh stack images; env_id={env_id} stack={} code={}",
                row.name,
                error.code
            );
            return;
        }
    };
    let Some(project) = group(&rows).remove(&row.name) else {
        return;
    };
    let images: BTreeSet<_> = project
        .containers
        .iter()
        .filter(|c| service.is_none_or(|name| project.container_services.get(&c.id).is_some_and(|s| s == name)))
        .map(|c| c.image.as_str())
        .collect();
    for image in images {
        crate::features::images::forget_update(ctx, env_id, image).await;
    }
}

pub(super) async fn snapshot(ctx: &AppState, env_id: &str) -> Option<Projects> {
    container_summaries(ctx, env_id)
        .await
        .inspect_err(|err| log::debug!("stack snapshot unavailable; env_id={env_id} code={}", err.code))
        .ok()
        .map(|rows| group(&rows))
}

struct DiskProject {
    name: String,
    working_dir: String,
    compose_file: String,
}

const DIRECTORY_SCAN_CONCURRENCY: usize = 8;

async fn scan_default_dirs(ctx: &AppState, env_id: &str) -> (bool, Vec<DiskProject>) {
    let Ok(env) = ctx.environment_context(env_id).await else {
        return (false, Vec::new());
    };
    let Ok((home, scan)) = env.executor.directory_scan().await else {
        return (false, Vec::new());
    };
    let root = config::default_root(&home);
    let Ok(names) = scan.list_dirs(&root).await else {
        return (true, Vec::new());
    };
    let valid_names = names.into_iter().filter(|name| config::validate_name(name).is_ok());
    let scan_ref = scan.as_ref();
    let root_ref = root.as_str();
    let mut found: Vec<DiskProject> = stream::iter(valid_names)
        .map(|name| async move {
            let dir = format!("{root_ref}/{name}");
            match scan_ref.first_file(&dir, COMPOSE_FILES).await {
                Ok(Some(file)) => Some(DiskProject {
                    name,
                    working_dir: dir,
                    compose_file: file,
                }),
                Ok(None) => None,
                Err(error) => {
                    log::debug!(
                        "skipping unreadable stack directory; env_id={env_id} stack={name} code={}",
                        error.code
                    );
                    None
                }
            }
        })
        .buffer_unordered(DIRECTORY_SCAN_CONCURRENCY)
        .filter_map(|item| async move { item })
        .collect()
        .await;
    found.sort_unstable_by(|a, b| a.name.cmp(&b.name));
    (true, found)
}

fn project_ports(project: Option<&Project>) -> Vec<String> {
    project
        .into_iter()
        .flat_map(|p| &p.containers)
        .flat_map(|c| c.ports.split(", "))
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn project_volumes(project: Option<&Project>) -> Vec<String> {
    project
        .into_iter()
        .flat_map(|p| &p.containers)
        .flat_map(|c| &c.volumes)
        .filter(|s| !s.is_empty())
        .cloned()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn project_networks(project: Option<&Project>) -> Vec<String> {
    project
        .into_iter()
        .flat_map(|p| &p.containers)
        .flat_map(|c| &c.networks)
        .filter(|s| !s.is_empty())
        .cloned()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn project_service_names(project: Option<&Project>) -> Vec<String> {
    project
        .into_iter()
        .flat_map(|p| p.container_services.values())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .cloned()
        .collect()
}

fn summary_for_row(
    row: &Stack,
    registered: bool,
    has_host_shell: bool,
    projects: Option<&Projects>,
    service_count_override: Option<u32>,
) -> AppResult<StackSummary> {
    let project = projects.and_then(|p| p.get(&row.name));
    let total = project.map_or(0, |p| p.containers.len() as u32);
    let running = project.map_or(0, |p| p.running);
    let status = if projects.is_some() {
        StackStatus::from_counts(running, total)
    } else {
        StackStatus::Unknown
    };
    let service_count = service_count_override.unwrap_or_else(|| project_service_names(project).len() as u32);
    let editable = has_host_shell && !row.working_dir.trim().is_empty();
    Ok(StackSummary {
        id: row.id.clone(),
        environment_id: row.environment_id.clone(),
        name: row.name.clone(),
        source_type: row.source_type.parse()?,
        working_dir: row.working_dir.clone(),
        compose_file: row.compose_file.clone(),
        status,
        running_containers: running,
        total_containers: total,
        service_count,
        editable,
        registered,
        ports: project_ports(project),
        volumes: project_volumes(project),
        networks: project_networks(project),
        source_meta: row.source_meta_json.as_deref().map(serde_json::from_str).transpose()?,
        created_at: row.created_at.clone(),
        updated_at: row.updated_at.clone(),
    })
}

pub async fn list_stacks(ctx: &AppState, env_id: &str) -> AppResult<Vec<StackSummary>> {
    let rows = stacks::list(&ctx.db, env_id).await?;
    let (projects, (has_host_shell, disk_dirs)) = tokio::join!(snapshot(ctx, env_id), scan_default_dirs(ctx, env_id));

    let mut seen_names = HashSet::new();
    let mut seen_dirs = HashSet::new();
    let mut items = Vec::new();

    for row in &rows {
        seen_names.insert(row.name.clone());
        if !row.working_dir.is_empty() {
            seen_dirs.insert(row.working_dir.clone());
        }
        items.push(summary_for_row(row, true, has_host_shell, projects.as_ref(), None)?);
    }

    if let Some(projects_map) = projects.as_ref() {
        for (name, project) in projects_map {
            if seen_names.contains(name) {
                continue;
            }
            let dir = project.working_dir.clone().unwrap_or_default();
            let file = project.compose_file.clone().unwrap_or_default();
            seen_names.insert(name.clone());
            if !dir.is_empty() {
                seen_dirs.insert(dir.clone());
            }
            let row = ephemeral_stack(env_id, name, dir, file);
            items.push(summary_for_row(&row, false, has_host_shell, projects.as_ref(), None)?);
        }
    }

    for disk in disk_dirs {
        if seen_names.contains(&disk.name) || seen_dirs.contains(&disk.working_dir) {
            continue;
        }
        seen_names.insert(disk.name.clone());
        seen_dirs.insert(disk.working_dir.clone());
        let row = ephemeral_stack(env_id, &disk.name, disk.working_dir, disk.compose_file);
        items.push(summary_for_row(&row, false, has_host_shell, projects.as_ref(), None)?);
    }

    items.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
    Ok(items)
}

pub(super) fn ephemeral_stack(env_id: &str, name: &str, working_dir: String, compose_file: String) -> Stack {
    Stack {
        id: name.to_owned(),
        environment_id: env_id.to_owned(),
        name: name.to_owned(),
        source_type: StackSourceType::Discovered.as_str().into(),
        working_dir,
        compose_file,
        secret_keys_json: "[]".into(),
        source_meta_json: None,
        created_at: String::new(),
        updated_at: String::new(),
    }
}

pub(crate) async fn current_summary(ctx: &AppState, row: &Stack) -> AppResult<StackSummary> {
    let shell = ctx
        .environment_context(&row.environment_id)
        .await
        .is_ok_and(|env| !matches!(env.executor.kind(), HostKind::Unsupported));
    summary_for_row(
        row,
        true,
        shell,
        snapshot(ctx, &row.environment_id).await.as_ref(),
        None,
    )
}

pub(crate) async fn resolve(ctx: &AppState, env_id: &str, stack_ref: &str) -> AppResult<ResolvedStack> {
    if let Some(row) = stacks::find(&ctx.db, env_id, stack_ref).await? {
        return Ok(ResolvedStack { row, registered: true });
    }
    if let Some(projects) = snapshot(ctx, env_id).await
        && let Some(project) = projects.get(stack_ref)
    {
        return Ok(ResolvedStack {
            row: ephemeral_stack(
                env_id,
                stack_ref,
                project.working_dir.clone().unwrap_or_default(),
                project.compose_file.clone().unwrap_or_default(),
            ),
            registered: false,
        });
    }
    if config::validate_name(stack_ref).is_ok()
        && let Ok(env) = ctx.environment_context(env_id).await
        && let Ok((home, scan)) = env.executor.directory_scan().await
    {
        let dir = format!("{}/{stack_ref}", config::default_root(&home));
        if let Ok(Some(file)) = scan.first_file(&dir, COMPOSE_FILES).await {
            return Ok(ResolvedStack {
                row: ephemeral_stack(env_id, stack_ref, dir, file),
                registered: false,
            });
        }
    }
    Err(AppError::not_found("stack.not_found"))
}

pub async fn get_stack_detail(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<StackDetail> {
    let resolved = resolve(ctx, env_id, stack_id).await?;
    detail(ctx, resolved).await
}

pub(super) async fn detail(ctx: &AppState, mut resolved: ResolvedStack) -> AppResult<StackDetail> {
    let env_id = resolved.row.environment_id.clone();
    let mut projects = snapshot(ctx, &env_id).await;
    let project = projects
        .as_mut()
        .and_then(|p| p.remove(&resolved.row.name))
        .unwrap_or_default();

    // If a discovered stack has a working_dir from Docker labels but no compose_file yet, probe it.
    let disk_status;
    let mut compose_yaml = String::new();
    let mut env_vars = Vec::new();
    let mut has_host_shell = false;

    if resolved.row.working_dir.trim().is_empty() {
        if let Ok(env) = ctx.environment_context(&env_id).await {
            has_host_shell = !matches!(env.executor.kind(), HostKind::Unsupported);
        }
        disk_status = if has_host_shell {
            StackDiskStatus::MissingDir
        } else {
            StackDiskStatus::ReadOnly
        };
    } else if let Ok(env) = ctx.environment_context(&env_id).await {
        let host = env.executor.as_ref();
        if matches!(host.kind(), HostKind::Unsupported) {
            disk_status = StackDiskStatus::ReadOnly;
        } else {
            has_host_shell = true;
            let file = if !resolved.row.compose_file.is_empty() {
                Some(resolved.row.compose_file.clone())
            } else if let Ok((_, scan)) = host.directory_scan().await {
                scan.first_file(&resolved.row.working_dir, COMPOSE_FILES)
                    .await
                    .ok()
                    .flatten()
            } else {
                None
            };
            if let Some(file) = file {
                if resolved.row.compose_file.is_empty() {
                    resolved.row.compose_file = file.clone();
                }
                let path = format!("{}/{file}", resolved.row.working_dir);
                if host.file_exists(&path).await.unwrap_or(false) {
                    let (yaml_res, env_res) = tokio::join!(
                        read_yaml_disk(host, &path),
                        read_env_disk(host, &resolved.row.working_dir)
                    );
                    compose_yaml = yaml_res.unwrap_or_default();
                    env_vars = env_res.unwrap_or_default();
                    config::apply_secret_flags(
                        &mut env_vars,
                        resolved.registered.then_some(resolved.row.secret_keys_json.as_str()),
                    );
                    disk_status = StackDiskStatus::Ready;
                } else {
                    disk_status = StackDiskStatus::MissingFile;
                }
            } else {
                disk_status = StackDiskStatus::MissingFile;
            }
        }
    } else {
        disk_status = StackDiskStatus::MissingFile;
    }

    let services = if !compose_yaml.is_empty() {
        config::services(&compose_yaml).unwrap_or_else(|_| project_service_names(Some(&project)))
    } else {
        project_service_names(Some(&project))
    };

    // Put project back temporarily to build summary with consistent counts and ports.
    let mut projects_for_summary = projects;
    let service_count = services.len() as u32;
    let containers = project.containers.clone();
    let container_services = project.container_services.clone();
    if let Some(map) = projects_for_summary.as_mut() {
        map.insert(resolved.row.name.clone(), project);
    }

    let summary = summary_for_row(
        &resolved.row,
        resolved.registered,
        has_host_shell,
        projects_for_summary.as_ref(),
        Some(service_count),
    )?;
    let missing_env_vars = crate::features::appstore::runtime::missing_vars(&resolved.row, &compose_yaml, &env_vars);
    Ok(StackDetail {
        summary,
        disk_status,
        compose_yaml,
        env_vars,
        missing_env_vars,
        containers,
        services,
        container_services,
    })
}

pub(crate) async fn unified_stack_count(
    ctx: &AppState,
    env_id: &str,
    containers: &[ContainerSummary],
) -> AppResult<u32> {
    let rows = stacks::identities(&ctx.db, env_id).await?;
    let mut names: HashSet<String> = rows.into_iter().map(|(_, name)| name).collect();
    for name in group(containers).into_keys() {
        names.insert(name);
    }
    Ok(names.len() as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn container(name: &str, service: &str, state: &str) -> ContainerSummary {
        serde_json::from_value(json!({
            "Id":format!("{service}-{state}"),"State":state,"Labels":{
                "com.docker.compose.project":name,"com.docker.compose.service":service,
                "com.docker.compose.project.working_dir":"/srv/demo",
                "com.docker.compose.project.config_files":"/srv/demo/custom.yaml,/srv/demo/override.yml"
            },
            "Ports":[{"PrivatePort":80,"PublicPort":8080,"Type":"tcp","IP":"127.0.0.1"}]
        }))
        .unwrap()
    }

    #[test]
    fn groups_replicas_and_computes_statuses_and_ports() -> AppResult<()> {
        let row = Stack {
            name: "managed".into(),
            id: "id".into(),
            environment_id: "env".into(),
            source_type: "local".into(),
            working_dir: "/srv/demo".into(),
            compose_file: "compose.yaml".into(),
            secret_keys_json: "[]".into(),
            source_meta_json: None,
            created_at: String::new(),
            updated_at: String::new(),
        };
        let mut projects = group(&[
            container("managed", "web", "running"),
            container("legacy", "web", "running"),
            container("legacy", "web", "exited"),
            container("legacy", "db", "running"),
            serde_json::from_value(json!({"Labels":{"com.docker.stack.namespace":"swarm"}}))?,
            ContainerSummary::default(),
        ]);
        assert_eq!(
            summary_for_row(&row, true, true, None, None)?.status,
            StackStatus::Unknown
        );
        assert_eq!(
            summary_for_row(&row, true, true, Some(&projects), None)?.status,
            StackStatus::Running
        );
        let mixed = projects.remove("legacy").unwrap();
        assert_eq!(mixed.container_services["web-exited"], "web");
        assert_eq!(mixed.container_services["web-running"], "web");
        projects.insert(row.name.clone(), mixed);
        let state = summary_for_row(&row, true, true, Some(&projects), None)?;
        assert_eq!(state.status, StackStatus::Partial);
        assert_eq!(state.service_count, 2);
        assert_eq!(state.ports, ["127.0.0.1:8080->80/tcp"]);
        projects.get_mut(&row.name).unwrap().running = 0;
        assert_eq!(
            summary_for_row(&row, true, true, Some(&projects), None)?.status,
            StackStatus::Stopped
        );
        projects.clear();
        assert_eq!(
            summary_for_row(&row, true, true, Some(&projects), None)?.status,
            StackStatus::Empty
        );
        Ok(())
    }
}
