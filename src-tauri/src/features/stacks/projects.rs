use super::{config, load};
use crate::{
    AppResult, AppState,
    db::stacks::{self, Stack},
    docker::mapping::api_container_to_dto,
    features::containers::container_summaries,
    features::containers::types::Container,
    features::stacks::types::*,
};
use bollard::models::ContainerSummary;
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Default)]
struct Project {
    working_dir: Option<String>,
    compose_file: Option<String>,
    containers: Vec<Container>,
    container_services: BTreeMap<String, String>,
    running: u32,
}

type Projects = BTreeMap<String, Project>;

fn group(rows: &[ContainerSummary]) -> Projects {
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

fn external(projects: &Projects, managed: &[Stack]) -> Vec<DiscoveredExternalStack> {
    let names: HashSet<_> = managed.iter().map(|s| &s.name).collect();
    projects
        .iter()
        .filter(|(name, _)| !names.contains(name))
        .map(|(project_name, p)| DiscoveredExternalStack {
            project_name: project_name.clone(),
            working_dir: p.working_dir.clone(),
            compose_file: p.compose_file.clone(),
            running_containers: p.running,
            total_containers: p.containers.len() as u32,
            services: p
                .container_services
                .values()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .cloned()
                .collect(),
        })
        .collect()
}

pub async fn discover_external_stacks(ctx: &AppState, env_id: &str) -> AppResult<Vec<DiscoveredExternalStack>> {
    let managed = stacks::list(&ctx.db, env_id).await?;
    let docker = container_summaries(ctx, env_id).await.map(|rows| group(&rows));
    let mut found = docker.as_ref().map(|p| external(p, &managed)).unwrap_or_default();
    // A failed first deployment may have configuration files but no container labels.
    let scan = discover_directories(ctx, env_id, &managed, &mut found).await;
    if found.is_empty() {
        docker?;
        scan?;
    }
    Ok(found)
}

async fn discover_directories(
    ctx: &AppState,
    env_id: &str,
    managed: &[Stack],
    found: &mut Vec<DiscoveredExternalStack>,
) -> AppResult<()> {
    let env = ctx.environment_context(env_id).await?;
    let (home, scan) = env.executor.directory_scan().await?;
    let root = config::default_root(&home);
    let mut names = scan.list_dirs(&root).await?;
    names.sort_unstable();
    for name in names {
        if config::validate_name(&name).is_err() {
            continue;
        }
        let dir = format!("{root}/{name}");
        if managed.iter().any(|s| s.name == name || s.working_dir == dir)
            || found
                .iter()
                .any(|p| p.project_name == name || p.working_dir.as_ref() == Some(&dir))
        {
            continue;
        }
        // Only check filenames here. Read and validate the YAML and .env on explicit adoption.
        let file = match scan.first_file(&dir, super::COMPOSE_FILES).await {
            Ok(Some(file)) => file,
            Ok(None) => continue,
            Err(error) => {
                log::debug!(
                    "skipping unreadable stack directory; env_id={env_id} stack={name} code={}",
                    error.code
                );
                continue;
            }
        };
        found.push(DiscoveredExternalStack {
            project_name: name,
            working_dir: Some(dir),
            compose_file: Some(file),
            running_containers: 0,
            total_containers: 0,
            services: Vec::new(),
        });
    }
    Ok(())
}

// Offline hosts still allow reading the last saved configuration. Only a
// successful Docker response with no matching containers means "empty".
async fn snapshot(ctx: &AppState, env_id: &str) -> Option<Projects> {
    container_summaries(ctx, env_id)
        .await
        .inspect_err(|err| log::debug!("stack snapshot unavailable; env_id={env_id} code={}", err.code))
        .ok()
        .map(|rows| group(&rows))
}

fn summary(row: &Stack, projects: Option<&Projects>) -> AppResult<StackSummary> {
    let project = projects.and_then(|p| p.get(&row.name));
    let total = project.map_or(0, |p| p.containers.len() as u32);
    let running = project.map_or(0, |p| p.running);
    let status = if projects.is_some() {
        StackStatus::from_counts(running, total)
    } else {
        StackStatus::Unknown
    };
    let ports = project
        .into_iter()
        .flat_map(|p| &p.containers)
        .flat_map(|c| c.ports.split(", "))
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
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
        ports,
        source_meta: row.source_meta_json.as_deref().map(serde_json::from_str).transpose()?,
        created_at: row.created_at.clone(),
        updated_at: row.updated_at.clone(),
    })
}

pub async fn list_stacks(ctx: &AppState, env_id: &str) -> AppResult<Vec<StackSummary>> {
    let rows = stacks::list(&ctx.db, env_id).await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let projects = snapshot(ctx, env_id).await;
    rows.iter().map(|r| summary(r, projects.as_ref())).collect()
}

pub(crate) async fn current_summary(ctx: &AppState, row: &Stack) -> AppResult<StackSummary> {
    summary(row, snapshot(ctx, &row.environment_id).await.as_ref())
}

pub async fn get_stack_detail(ctx: &AppState, env_id: &str, stack_id: &str) -> AppResult<StackDetail> {
    detail(ctx, load(ctx, env_id, stack_id).await?).await
}

pub(super) async fn detail(ctx: &AppState, row: Stack) -> AppResult<StackDetail> {
    let mut projects = snapshot(ctx, &row.environment_id).await;
    let env_vars = config::decode(ctx, row.env_enc.as_deref())?;
    let summary = summary(&row, projects.as_ref())?;
    let project = projects.as_mut().and_then(|p| p.remove(&row.name)).unwrap_or_default();
    Ok(StackDetail {
        summary,
        services: config::services(&row.compose_yaml)?,
        missing_env_vars: crate::features::appstore::runtime::missing_vars(&row, &env_vars),
        env_vars,
        containers: project.containers,
        compose_yaml: row.compose_yaml,
        container_services: project.container_services,
    })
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
    fn discover_external_stacks_groups_replicas_and_filters_managed_projects() -> AppResult<()> {
        let row = Stack {
            name: "managed".into(),
            id: "id".into(),
            environment_id: "env".into(),
            source_type: "manual".into(),
            working_dir: String::new(),
            compose_file: String::new(),
            compose_yaml: String::new(),
            env_enc: None,
            source_meta_json: None,
            status: "unknown".into(),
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
        let list = external(&projects, std::slice::from_ref(&row));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].project_name, "legacy");
        assert_eq!(list[0].working_dir.as_deref(), Some("/srv/demo"));
        assert_eq!(list[0].compose_file.as_deref(), Some("custom.yaml"));
        assert_eq!((list[0].running_containers, list[0].total_containers), (2, 3));
        assert_eq!(list[0].services, ["db", "web"]);
        assert_eq!(summary(&row, None)?.status, StackStatus::Unknown);
        assert_eq!(summary(&row, Some(&projects))?.status, StackStatus::Running);
        let mixed = projects.remove("legacy").unwrap();
        assert_eq!(mixed.container_services["web-exited"], "web");
        assert_eq!(mixed.container_services["web-running"], "web");
        projects.insert(row.name.clone(), mixed);
        let state = summary(&row, Some(&projects))?;
        assert_eq!(state.status, StackStatus::Partial);
        assert_eq!(state.ports, ["127.0.0.1:8080->80/tcp"]);
        projects.get_mut(&row.name).unwrap().running = 0;
        assert_eq!(summary(&row, Some(&projects))?.status, StackStatus::Stopped);
        projects.clear();
        assert_eq!(summary(&row, Some(&projects))?.status, StackStatus::Empty);
        Ok(())
    }
}
