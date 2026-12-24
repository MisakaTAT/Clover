mod transport;

use crate::{AppState, bindings::app_events, crypto::SecretProvider, state::AppEvents};
use std::{path::Path, sync::Arc};
use tauri_specta::{Builder, Event};
use tokio::sync::mpsc;

impl AppState {
    pub(crate) async fn for_test(dir: &Path, key: [u8; 32]) -> crate::AppResult<Self> {
        Self::init(dir, Arc::new(InMemorySecretProvider::new(key)), AppEvents::mock()).await
    }
}

impl AppEvents {
    pub(crate) fn mock() -> Self {
        let app = tauri::test::mock_app();
        Builder::new()
            .events(app_events())
            .mount_events(&app)
            .expect("mount Specta events");
        Self::Mock(app.handle().clone())
    }

    pub(crate) fn listen<E: Event + serde::de::DeserializeOwned + Send>(&self) -> mpsc::UnboundedReceiver<E> {
        let Self::Mock(handle) = self else {
            panic!("expected a mock runtime")
        };
        let (tx, rx) = mpsc::unbounded_channel();
        E::listen(handle, move |event| {
            let _ = tx.send(event.payload);
        });
        rx
    }
}

#[tokio::test]
async fn specta_delivers_structured_errors_to_each_listener() {
    use crate::AppError;
    use crate::events::{DockerStreamEvent, DockerStreamFrame};
    let events = AppEvents::mock();
    let mut a = events.listen::<DockerStreamEvent>();
    let mut b = events.listen::<DockerStreamEvent>();
    let error = AppError::auth(crate::error::HOST_KEY_CHANGED)
        .param("port", 22)
        .retryable(true);
    events.emit(&DockerStreamEvent {
        stream_id: "s".into(),
        frame: DockerStreamFrame::Error(error),
    });
    for payload in [a.try_recv().unwrap(), b.try_recv().unwrap()] {
        assert_eq!(payload.stream_id, "s");
        let DockerStreamFrame::Error(error) = payload.frame else {
            panic!("expected an error frame");
        };
        assert!(error.is_host_key());
        assert_eq!(error.params["port"], "22");
        assert!(error.retryable);
    }
}

struct InMemorySecretProvider([u8; 32]);

impl InMemorySecretProvider {
    fn new(key: [u8; 32]) -> Self {
        Self(key)
    }
}

impl SecretProvider for InMemorySecretProvider {
    fn master_key(&self) -> crate::AppResult<[u8; 32]> {
        Ok(self.0)
    }
}
