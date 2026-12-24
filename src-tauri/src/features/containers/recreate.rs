use super::*;
use crate::AppError;
use bollard::query_parameters::RenameContainerOptions;

pub async fn recreate_container(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
    spec: RunContainer,
    pull_image: bool,
) -> AppResult<String> {
    let result = recreate_container_inner(ctx, env_id.clone(), container_id.clone(), spec, pull_image).await;

    crate::features::activity::record(
        ctx,
        Some(&env_id),
        "container",
        Some(result.as_deref().unwrap_or(&container_id)),
        "recreate",
        result.is_ok(),
        Some(serde_json::json!({"previous_id":container_id,"error":result.as_ref().err().map(|e|&e.code)}).to_string()),
    )
    .await;
    ctx.runtime.invalidate_container_summaries(&env_id);
    result
}

async fn recreate_container_inner(
    ctx: &Arc<AppState>,
    env_id: String,
    container_id: String,
    mut spec: RunContainer,
    pull_image: bool,
) -> AppResult<String> {
    let env = ctx.environment_context(&env_id).await?;
    let docker = env.docker.docker().await?;
    // Keep even an already stopped rollback target alive through inspection and recovery.
    let _protected = ctx.runtime.container_pruning.get(&env_id).read_owned().await;
    let original = inspect::inspect(ctx, &env_id, &container_id).await?;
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
        .begin((env_id.clone(), id.to_owned()))
        .ok_or_else(|| AppError::conflict("container.recreating"))?;
    let image_ref = spec.image.clone();
    if pull_image {
        let client = env.docker.docker_streaming().await?;
        let mut stream = client.create_image(
            Some(super::super::images::pull_options(&spec.image, &spec.platform).build()),
            None,
            crate::features::registries::resolve_credentials_for_image(ctx, &spec.image).await?,
        );
        while let Some(event) = stream.next().await {
            if let Some(error) = event.map_err(map_bollard_error)?.error_detail {
                return Err(AppError::unavailable("image.pull_failed").with_detail(error.message.unwrap_or_default()));
            }
        }
        if let Some(approved) = crate::features::security::safe_pull(ctx, &env_id, &docker, &image_ref).await? {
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
    let result = async {
        if running {
            restart = true;
            docker.stop_container(id, None).await.map_err(map_bollard_error)?;
        }
        docker
            .rename_container(id, RenameContainerOptions { name: backup.clone() })
            .await
            .map_err(map_bollard_error)?;
        renamed = true;
        let new_id = create(&docker, &spec).await?;
        replacement = Some(new_id.clone());
        docker
            .start_container(&new_id, None::<StartContainerOptions>)
            .await
            .map_err(map_bollard_error)?;
        if let Err(error) = docker.remove_container(id, None).await {
            // A lost DELETE response may mean Docker has already removed the backup.
            // Never remove our working replacement without a recoverable original.
            if docker.inspect_container(id, None).await.is_err() {
                restart = false;
                renamed = false;
                replacement = None;
            }
            return Err(map_bollard_error(error));
        }
        Ok(new_id)
    }
    .await;
    if result.is_err() {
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
            log::error!("rollback failed to remove {new_id}: {e}");
        }
        if renamed
            && let Err(e) = docker
                .rename_container(id, RenameContainerOptions { name: name.into() })
                .await
        {
            log::error!("rollback failed to rename {backup}: {e}");
        }
        if restart && let Err(e) = docker.start_container(id, None::<StartContainerOptions>).await {
            log::error!("rollback failed to restart {id}: {e}");
        }
    } else if pull_image {
        super::super::images::forget_update(ctx, &env_id, &image_ref).await;
    }
    result
}
