use super::*;
use crate::AppError;
use bollard::query_parameters::RenameContainerOptions;

enum ImageSource {
    Existing,
    Pull,
    Local(String),
}

pub async fn recreate_container(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
    spec: RunContainer,
    pull_image: bool,
) -> AppResult<String> {
    let source = if pull_image {
        ImageSource::Pull
    } else {
        ImageSource::Existing
    };
    recreate(ctx, env_id, container_id, spec, source, |_| {}).await
}

pub(crate) async fn update_container(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
    local_image_id: Option<String>,
    progress: impl FnMut(ContainerUpdateStep),
) -> AppResult<String> {
    let spec = get_container_recreate_spec(ctx, env_id, container_id).await?;
    let source = local_image_id.map_or(ImageSource::Pull, ImageSource::Local);
    recreate(ctx, env_id, container_id, spec, source, progress).await
}

async fn recreate(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
    spec: RunContainer,
    source: ImageSource,
    progress: impl FnMut(ContainerUpdateStep),
) -> AppResult<String> {
    let result = recreate_container_inner(ctx, env_id, container_id, spec, source, progress).await;

    crate::features::activity::record(
        ctx,
        Some(env_id),
        "container",
        Some(result.as_deref().unwrap_or(container_id)),
        "recreate",
        result.is_ok(),
        Some(serde_json::json!({"previous_id":container_id,"error":result.as_ref().err().map(|e|&e.code)}).to_string()),
    )
    .await;
    ctx.runtime.invalidate_container_summaries(env_id);
    result
}

async fn recreate_container_inner(
    ctx: &AppState,
    env_id: &str,
    container_id: &str,
    mut spec: RunContainer,
    source: ImageSource,
    mut progress: impl FnMut(ContainerUpdateStep),
) -> AppResult<String> {
    let env = ctx.environment_context(env_id).await?;
    let docker = env.docker.docker().await?;
    // Keep even an already stopped rollback target alive through inspection and recovery.
    let _protected = ctx.runtime.container_pruning.get(env_id).read_owned().await;
    let original = docker.inspect_container(container_id, None).await?;
    if original
        .config
        .as_ref()
        .and_then(|config| config.labels.as_ref())
        .is_some_and(|labels| {
            labels
                .get("com.docker.compose.project")
                .is_some_and(|name| !name.is_empty())
        })
    {
        return Err(AppError::conflict("container.compose_managed"));
    }
    let name = original.name.as_deref().unwrap_or_default().trim_start_matches('/');
    let id = original.id.as_deref().unwrap_or_default();
    if name.is_empty() || id.is_empty() || spec.image.trim().is_empty() {
        return Err(AppError::validation("container.invalid_recreate"));
    }
    // Stopping a --rm container would irreversibly destroy the rollback target.
    if original.host_config.as_ref().and_then(|h| h.auto_remove) == Some(true) {
        return Err(AppError::conflict("container.auto_remove_recreate"));
    }
    let running = original
        .state
        .as_ref()
        .and_then(|s| s.running)
        .ok_or_else(|| AppError::validation("container.invalid_recreate"))?;
    let _guard = ctx
        .runtime
        .recreating
        .begin((env_id.to_owned(), id.to_owned()))
        .ok_or_else(|| AppError::conflict("container.recreating"))?;
    let image_ref = spec.image.clone();
    let pull_image = matches!(source, ImageSource::Pull);
    if pull_image {
        progress(ContainerUpdateStep::Pull);
        let client = env.docker.docker_streaming().await?;
        super::super::images::pull::run(ctx, &client, &spec.image, &spec.platform, None).await?;
    }
    if !matches!(source, ImageSource::Existing) {
        let approved = crate::features::security::safe_pull(ctx, env_id, &env, &docker, &image_ref).await?;
        // Pin the exact local image the user confirmed, even when the tag moves during the update.
        let pin = if let ImageSource::Local(expected) = source {
            let actual = match approved {
                Some(id) => Some(id),
                None => {
                    docker
                        .inspect_image(&image_ref, None::<bollard::query_parameters::InspectImageOptions>)
                        .await?
                        .id
                }
            };
            if expected.is_empty() || actual.as_ref() != Some(&expected) || original.image.as_ref() == Some(&expected) {
                return Err(AppError::conflict("security.image_mismatch"));
            }
            Some(expected)
        } else {
            approved
        };
        if let Some(approved) = pin {
            let key = crate::docker::mapping::SAFE_PULL_SOURCE;
            spec.labels
                .retain(|entry| entry.split_once('=').is_none_or(|(k, _)| k.trim() != key));
            spec.labels.push(format!("{key}={approved} {image_ref}"));
            spec.image = approved;
        }
    }
    let backup = format!("{name}-clover-backup-{}", chrono::Utc::now().timestamp_millis());
    let mut renamed = false;
    let mut restart = false;
    let mut replacement = None;
    let mut uncertain = false;
    let result: AppResult<String> = async {
        if running {
            progress(ContainerUpdateStep::Stop);
            restart = true;
            docker.stop_container(id, None).await?;
        }
        docker
            .rename_container(id, RenameContainerOptions { name: backup.clone() })
            .await?;
        renamed = true;
        progress(ContainerUpdateStep::Create);
        let new_id = create(&docker, &spec).await?;
        replacement = Some(new_id.clone());
        progress(ContainerUpdateStep::Start);
        docker.start_container(&new_id, None::<StartContainerOptions>).await?;
        if let Err(error) = docker.remove_container(id, None).await {
            // A lost DELETE response may mean Docker has already removed the backup.
            // Never remove our working replacement without a recoverable original.
            if docker.inspect_container(id, None).await.is_err() {
                uncertain = true;
                restart = false;
                renamed = false;
                replacement = None;
            }
            return Err(error.into());
        }
        Ok(new_id)
    }
    .await;
    if let Err(error) = result {
        if uncertain {
            return Err(error.param("rollback", "unknown"));
        }
        if !renamed && !restart {
            return Err(error);
        }
        progress(ContainerUpdateStep::Rollback);
        let mut restored = true;
        if let Some(new_id) = replacement
            && let Err(e) = docker
                .remove_container(
                    &new_id,
                    Some(RemoveContainerOptions {
                        force: true,
                        ..Default::default()
                    }),
                )
                .await
        {
            restored = false;
            log::error!("rollback failed to remove {new_id}: {e}");
        }
        if renamed
            && let Err(e) = docker
                .rename_container(id, RenameContainerOptions { name: name.into() })
                .await
        {
            restored = false;
            log::error!("rollback failed to rename {backup}: {e}");
        }
        if restart && let Err(e) = docker.start_container(id, None::<StartContainerOptions>).await {
            restored = false;
            log::error!("rollback failed to restart {id}: {e}");
        }
        return Err(error.param("rollback", if restored { "restored" } else { "failed" }));
    }
    if pull_image {
        super::super::images::forget_update(ctx, env_id, &image_ref).await;
    }
    result
}
