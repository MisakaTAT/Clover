use super::{
    task,
    types::{BuildContext, ImageBuildOptions},
};
use crate::{AppError, AppResult, AppState, events::ImageTaskFrame, features::registries};
use bollard::query_parameters::BuildImageOptionsBuilder;
use futures_util::StreamExt;
use tauri::ipc::Channel;
use tokio::fs::File;

fn inline_archive(content: &str) -> AppResult<Vec<u8>> {
    if content.trim().is_empty() || content.len() > 1024 * 1024 {
        return Err(AppError::validation("image.invalid_build_context"));
    }
    let mut archive = tar::Builder::new(Vec::new());
    let mut header = tar::Header::new_gnu();
    header.set_size(content.len() as u64);
    header.set_mode(0o644);
    archive.append_data(&mut header, "Dockerfile", content.as_bytes())?;
    Ok(archive.into_inner()?)
}

fn dockerfile_path(path: &str) -> AppResult<&str> {
    if path.contains([':', '\u{0000}', '\\']) || path.split('/').any(|part| matches!(part, "" | "." | "..")) {
        return Err(AppError::validation("image.invalid_build_context"));
    }
    Ok(path)
}

pub(super) async fn run(
    ctx: &AppState,
    docker: &bollard::Docker,
    image: &str,
    options: ImageBuildOptions,
    output: &Channel<ImageTaskFrame>,
) -> AppResult<()> {
    let mut builder = BuildImageOptionsBuilder::default()
        .t(image)
        .rm(true)
        .nocache(options.no_cache);
    if options.pull {
        builder = builder.pull("1");
    }
    if !options.platform.is_empty() {
        builder = builder.platform(&options.platform);
    }
    if !options.target.is_empty() {
        builder = builder.target(&options.target);
    }
    let body = match options.context {
        BuildContext::Inline { content } => bollard::body_full(inline_archive(&content)?.into()),
        BuildContext::Archive { path, dockerfile } => {
            builder = builder.dockerfile(dockerfile_path(&dockerfile)?);
            let meta = tokio::fs::metadata(&path).await?;
            if !meta.is_file() {
                return Err(AppError::validation("image.invalid_build_context"));
            }
            let file = File::open(path).await?;
            bollard::body_try_stream(super::transfer::upload(file, meta.len(), output))
        }
    };
    let auth = registries::build_credentials(ctx).await?;
    let mut stream = docker.build_image(builder.build(), (!auth.is_empty()).then_some(auth), Some(body));
    while let Some(event) = stream.next().await {
        let event = event?;
        if let Some(error) = event.error_detail {
            return Err(AppError::unavailable("image.build_failed").with_detail(error.message.unwrap_or_default()));
        }
        if let Some(text) = event.stream {
            let _ = output.send(ImageTaskFrame::Output(text));
        } else {
            task::status(output, event.id, event.status, event.progress_detail);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn context_contains_only_the_supplied_dockerfile() {
        let text = "FROM scratch\nLABEL note=测试\n";
        let mut archive = tar::Archive::new(std::io::Cursor::new(inline_archive(text).unwrap()));
        let mut entries = archive.entries().unwrap();
        let mut file = entries.next().unwrap().unwrap();
        assert_eq!(file.path().unwrap().to_str(), Some("Dockerfile"));
        let mut body = String::new();
        file.read_to_string(&mut body).unwrap();
        assert_eq!(body, text);
        assert!(entries.next().is_none());
        assert!(inline_archive(" ").is_err());
    }

    #[test]
    fn dockerfile_stays_within_the_archive() {
        assert!(dockerfile_path("docker/app.Dockerfile").is_ok());
        for path in ["", "/file", "../file", "a/../file", "C:/file", "..\\file"] {
            assert!(dockerfile_path(path).is_err());
        }
    }

    #[tokio::test]
    async fn sends_build_options_and_relays_output_before_a_daemon_error() {
        use base64::{Engine as _, engine::general_purpose::URL_SAFE};
        use hyper::client::conn::http1;
        use hyper_util::rt::TokioIo;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let dir = tempfile::tempdir().unwrap();
        let ctx = AppState::for_test(dir.path(), [7; 32]).await.unwrap();
        registries::create_registry(
            &ctx,
            registries::types::CreateRegistryInput {
                name: "base".into(),
                server_address: "https://base.example.org:5000/v2/".into(),
                username: "Builder".into(),
                password: "test-only".into(),
                is_default: true,
            },
        )
        .await
        .unwrap();
        let docker = bollard::Docker::connect_with_custom_transport(
            |request: bollard::BollardRequest| async move {
                assert!(request.uri().path().ends_with("/build"));
                assert_eq!(request.headers()["content-type"], "application/x-tar");
                let auth = URL_SAFE
                    .decode(request.headers()["x-registry-config"].as_bytes())
                    .unwrap();
                let auth: serde_json::Value = serde_json::from_slice(&auth).unwrap();
                assert_eq!(auth.as_object().unwrap().len(), 1);
                assert_eq!(auth["base.example.org:5000"]["username"], "Builder");
                assert_eq!(auth["base.example.org:5000"]["password"], "test-only");
                let uri = reqwest::Url::parse(&request.uri().to_string()).unwrap();
                let options = uri.query_pairs().collect::<std::collections::HashMap<_, _>>();
                for (key, value) in [
                    ("t", "app:v2"),
                    ("platform", "linux/arm64"),
                    ("target", "prod"),
                    ("pull", "1"),
                    ("nocache", "true"),
                ] {
                    assert_eq!(options[key], value);
                }
                let (socket, mut daemon) = tokio::io::duplex(16384);
                let (mut sender, connection) = http1::handshake(TokioIo::new(socket)).await?;
                tokio::spawn(connection);
                tokio::spawn(async move {
                    let mut data = [0; 1];
                    daemon.read_exact(&mut data).await.unwrap();
                    let body =
                        "{\"stream\":\"Step 1/2\\n\"}\n{\"errorDetail\":{\"message\":\"invalid instruction\"}}\n";
                    daemon
                        .write_all(
                            format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                                body.len()
                            )
                            .as_bytes(),
                        )
                        .await
                        .unwrap();
                });
                sender.send_request(request).await.map_err(Into::into)
            },
            Some("http://localhost"),
            5,
            bollard::API_DEFAULT_VERSION,
        )
        .unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let channel = Channel::new(move |message| {
            tx.send(message.deserialize::<ImageTaskFrame>().unwrap()).unwrap();
            Ok(())
        });
        let options = ImageBuildOptions {
            context: BuildContext::Inline {
                content: "FROM base.example.org:5000/app AS prod".into(),
            },
            platform: "linux/arm64".into(),
            target: "prod".into(),
            pull: true,
            no_cache: true,
        };
        let err = run(&ctx, &docker, "app:v2", options, &channel).await.unwrap_err();
        assert_eq!(err.detail.as_deref(), Some("invalid instruction"));
        assert!(matches!(rx.try_recv(),Ok(ImageTaskFrame::Output(line)) if line == "Step 1/2\n"));
    }
}
