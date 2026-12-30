use super::*;
use bollard::{
    models::{ContainerCreateBody, HostConfig, Mount, MountType, MountVolumeOptions},
    query_parameters::{CreateContainerOptionsBuilder, RemoveContainerOptions},
};
use futures_util::FutureExt;
use std::{panic::AssertUnwindSafe, time::Duration};

async fn remove(docker: &Docker, id: &str) {
    for attempt in 0..3 {
        let options = RemoveContainerOptions {
            force: true,
            ..Default::default()
        };
        match docker.remove_container(id, Some(options)).await.map_err(AppError::from) {
            Ok(()) => return,
            Err(e) if e.kind == AppErrorKind::NotFound => return,
            Err(e) if attempt == 2 => {
                log::warn!(
                    "failed to remove temporary volume helper container; container_id={id} code={}",
                    e.code
                );
            }
            Err(_) => tokio::time::sleep(Duration::from_millis(150)).await,
        }
    }
}

async fn image(docker: &Docker) -> AppResult<String> {
    let images = docker
        .list_images(None::<bollard::query_parameters::ListImagesOptions>)
        .await?;
    // Pin the ID once selected. Never run an arbitrary repository ending in /busybox.
    for repo in ["busybox", "alpine"] {
        if let Some(img) = images.iter().find(|img| {
            img.repo_tags.iter().any(|tag| {
                let tag = tag.strip_prefix("docker.io/library/").unwrap_or(tag);
                tag.split_once(':').is_some_and(|(name, _)| name == repo)
            })
        }) {
            return Ok(img.id.clone());
        }
    }
    Err(AppError::unavailable("files.helper_image"))
}

pub(super) async fn run<T: Send + 'static, F: Future<Output = AppResult<T>> + Send + 'static>(
    ctx: &AppState,
    env_id: &str,
    mut session: Session,
    read_only: bool,
    op: impl FnOnce(Session) -> F + Send + 'static,
) -> AppResult<T> {
    let docker = &session.docker;
    // A named Docker mount would otherwise silently create a missing volume.
    docker.inspect_volume(&session.id).await?;
    let cached_image = ctx.runtime.cached_volume_helper_image(env_id);
    let helper_image = match cached_image.clone() {
        Some(id) => id,
        None => {
            let resolved = image(docker).await?;
            ctx.runtime.cache_volume_helper_image(env_id, resolved.clone());
            resolved
        }
    };
    let volume_name = session.id.clone();
    let make_body = move |image_id: String| ContainerCreateBody {
        image: Some(image_id),
        entrypoint: Some(vec!["/bin/sleep".into()]),
        cmd: Some(vec!["3600".into()]),
        host_config: Some(HostConfig {
            auto_remove: Some(true),
            network_mode: Some("none".into()),
            readonly_rootfs: Some(true),
            mounts: Some(vec![Mount {
                typ: Some(MountType::VOLUME),
                source: Some(volume_name.clone()),
                target: Some("/volume".into()),
                read_only: Some(read_only),
                volume_options: Some(MountVolumeOptions {
                    no_copy: Some(true),
                    ..Default::default()
                }),
                ..Default::default()
            }]),
            ..Default::default()
        }),
        ..Default::default()
    };
    // A separate owner survives cancellation even during create/start. An expired
    // sleep with AutoRemove is a second line of defence on process shutdown.
    let (_lifetime, mut cancelled) = tokio::sync::oneshot::channel::<()>();
    let runtime = ctx.runtime.clone();
    let env_key = env_id.to_owned();
    let from_cache = cached_image.is_some();
    let body = make_body(helper_image);
    let owner = async move {
        let docker = session.docker.clone();
        let name = format!("clover-files-{}", uuid::Uuid::new_v4());
        let opts = CreateContainerOptionsBuilder::default().name(&name).build();
        let created = match docker
            .create_container(Some(opts.clone()), body)
            .await
            .map_err(AppError::from)
        {
            Ok(created) => Ok(created),
            Err(e) if from_cache && e.kind == AppErrorKind::NotFound => {
                runtime.clear_volume_helper_image(&env_key);
                let fresh = image(&docker).await?;
                runtime.cache_volume_helper_image(&env_key, fresh.clone());
                docker
                    .create_container(Some(opts), make_body(fresh))
                    .await
                    .map_err(AppError::from)
            }
            Err(e) => Err(e),
        };
        let id = match created {
            Ok(created) => created.id,
            Err(e) => {
                // A lost create response may still leave an unstarted helper. It
                // cannot auto-remove until started, so use the unique name here.
                if matches!(
                    e.kind,
                    AppErrorKind::Timeout | AppErrorKind::Unavailable | AppErrorKind::Internal
                ) {
                    remove(&docker, &name).await;
                }
                return Err(e);
            }
        };
        session.id = id.clone();
        let work = async {
            docker
                .start_container(&id, None::<bollard::query_parameters::StartContainerOptions>)
                .await?;
            op(session).await
        };
        let result = tokio::select! {
            biased;
            _ = &mut cancelled => Err(AppError::unavailable("docker.request_failed")),
            result = AssertUnwindSafe(work).catch_unwind() =>
                result.unwrap_or_else(|_| Err(AppError::internal("files.archive"))),
        };
        remove(&docker, &id).await;
        result
    };
    tokio::spawn(owner).await?
}
