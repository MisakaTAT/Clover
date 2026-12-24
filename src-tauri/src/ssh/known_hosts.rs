use std::time::Instant;

use serde::{Deserialize, Serialize};
use specta::Type;
use sqlx::SqlitePool;
use tokio::sync::Mutex;

use crate::{
    AppError, AppResult,
    db::known_hosts as db,
    error::{HOST_KEY_CHANGED, HOST_KEY_UNKNOWN},
    state::AppEvents,
};

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
pub struct HostKeyPrompt {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
    pub known_fingerprint: Option<String>,
}

/// 主机密钥校验失败时通知前端弹出确认框
#[derive(Debug, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct HostKeyPromptRequired {
    pub prompt: HostKeyPrompt,
}

type Pending = std::collections::HashMap<(String, u16), (Instant, HostKeyPrompt)>;
pub struct KnownHosts {
    db: SqlitePool,
    events: AppEvents,
    pending: Mutex<Pending>,
}

fn key(host: &str, port: u16) -> (String, u16) {
    (host.trim().to_lowercase(), port)
}

fn remove_matching(pending: &mut Pending, host: &str, port: u16, fingerprint: &str) {
    let endpoint = key(host, port);
    if pending
        .get(&endpoint)
        .is_some_and(|(_, prompt)| prompt.fingerprint == fingerprint)
    {
        pending.remove(&endpoint);
    }
}

impl KnownHosts {
    pub(crate) fn new(db: SqlitePool, events: AppEvents) -> Self {
        Self {
            db,
            events,
            pending: Mutex::default(),
        }
    }

    pub async fn lookup(&self, host: &str, port: u16) -> AppResult<Option<String>> {
        Ok(db::get(&self.db, host, port).await?.map(|entry| entry.fingerprint))
    }

    pub async fn list(&self) -> AppResult<Vec<db::KnownHost>> {
        db::list(&self.db).await
    }

    pub async fn trust(&self, host: &str, port: u16, fingerprint: &str) -> AppResult<()> {
        let mut pending = self.pending.lock().await;
        db::trust(&self.db, host, port, fingerprint).await?;
        remove_matching(&mut pending, host, port, fingerprint);
        Ok(())
    }

    pub async fn forget(&self, host: &str, port: u16) -> AppResult<bool> {
        let mut pending = self.pending.lock().await;
        let removed = db::delete(&self.db, host, port).await?;
        pending.remove(&key(host, port));
        Ok(removed)
    }

    pub async fn clear(&self) -> AppResult<u64> {
        let mut pending = self.pending.lock().await;
        let count = db::clear(&self.db).await?;
        pending.clear();
        Ok(count)
    }

    #[cfg(test)]
    pub async fn pending(&self, host: &str, port: u16) -> Option<HostKeyPrompt> {
        self.pending
            .lock()
            .await
            .get(&key(host, port))
            .map(|(_, prompt)| prompt.clone())
    }

    pub async fn pending_prompts(&self) -> Vec<HostKeyPrompt> {
        let pending = self.pending.lock().await;
        let mut prompts: Vec<_> = pending.values().collect();
        prompts.sort_by_key(|(time, _)| *time);
        prompts.into_iter().map(|(_, prompt)| prompt.clone()).collect()
    }

    pub async fn dismiss(&self, host: &str, port: u16, fingerprint: &str) {
        let mut pending = self.pending.lock().await;
        remove_matching(&mut pending, host, port, fingerprint);
    }

    pub async fn verify(&self, host: &str, port: u16, fingerprint: &str) -> AppResult<()> {
        // Serialize the lookup and prompt with trust/forget so a late prompt cannot undo confirmation.
        let mut pending = self.pending.lock().await;
        let known_fingerprint = self.lookup(host, port).await?;
        let (code, detail) = match &known_fingerprint {
            Some(expected) if expected == fingerprint => return Ok(()),
            Some(expected) => (HOST_KEY_CHANGED, format!("known: {expected}; current: {fingerprint}")),
            None => (HOST_KEY_UNKNOWN, fingerprint.to_owned()),
        };
        let prompt = HostKeyPrompt {
            host: host.into(),
            port,
            fingerprint: fingerprint.into(),
            known_fingerprint,
        };
        pending.insert(key(host, port), (Instant::now(), prompt.clone()));
        self.events.emit(&HostKeyPromptRequired { prompt });
        Err(AppError::auth(code)
            .param("host", host)
            .param("port", port)
            .with_detail(detail))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn pending_snapshot_includes_each_host_and_dismissal_matches_the_fingerprint() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let hosts = KnownHosts::new(crate::db::init_pool(dir.path()).await?, AppEvents::mock());
        hosts.verify("example.com", 22, "old").await.unwrap_err();
        hosts.verify("example.com", 2222, "other").await.unwrap_err();
        hosts.verify("EXAMPLE.com", 22, "new").await.unwrap_err();
        hosts.dismiss("example.com", 22, "old").await;
        assert_eq!(hosts.pending_prompts().await.len(), 2);
        hosts.dismiss("example.com", 22, "new").await;
        let prompts = hosts.pending_prompts().await;
        assert_eq!(prompts.len(), 1);
        assert_eq!(prompts[0].port, 2222);
        Ok(())
    }

    #[test]
    fn normalizes_entry_keys() {
        assert_eq!(key(" Example.COM ", 22), ("example.com".to_owned(), 22));
        assert_ne!(key("example.com", 22), key("example.com", 2222));
    }

    #[tokio::test]
    async fn trust_prompts_are_per_instance_and_per_endpoint() -> AppResult<()> {
        let dir = tempfile::tempdir()?;
        let pool = crate::db::init_pool(dir.path()).await?;
        let events = AppEvents::mock();
        let mut rx = events.listen::<HostKeyPromptRequired>();
        let hosts = KnownHosts::new(pool.clone(), events);
        let other = KnownHosts::new(pool, AppEvents::mock());
        assert_eq!(
            hosts.verify("Example.COM", 22, "first").await.unwrap_err().code,
            HOST_KEY_UNKNOWN
        );
        let prompt = hosts.pending(" example.com ", 22).await.unwrap();
        assert_eq!(prompt.known_fingerprint, None);
        assert!(other.pending("example.com", 22).await.is_none());
        assert_eq!(rx.try_recv().unwrap().prompt, prompt);
        hosts.trust("example.com", 22, "first").await?;
        assert!(hosts.pending("Example.COM", 22).await.is_none());
        other.verify("example.com", 22, "first").await?;
        hosts.verify("Example.COM", 22, "first").await?;
        assert!(rx.try_recv().is_err());
        let err = hosts.verify("example.com", 22, "second").await.unwrap_err();
        assert_eq!(err.code, HOST_KEY_CHANGED);
        assert_eq!(err.params["port"], "22");
        let changed = rx.try_recv().unwrap().prompt;
        assert_eq!(changed.known_fingerprint.as_deref(), Some("first"));
        assert_eq!(changed.fingerprint, "second");
        assert_eq!(hosts.list().await?[0].fingerprint, "first");
        assert!(hosts.forget("example.com", 22).await?);
        assert!(hosts.lookup("example.com", 22).await?.is_none());
        hosts.trust("::1", 2222, "key").await?;
        assert_eq!(hosts.clear().await?, 1);
        assert!(hosts.list().await?.is_empty());
        Ok(())
    }
}
