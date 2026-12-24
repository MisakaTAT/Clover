pub(crate) mod commands;
pub(crate) mod types;
use crate::{
    AppResult, AppState,
    features::host_keys::types::{HostKeyPrompt, KnownHostEntry},
};

pub async fn list_pending_host_keys(ctx: &AppState) -> AppResult<Vec<HostKeyPrompt>> {
    Ok(ctx.ssh_pool.known_hosts.pending_prompts().await)
}

pub async fn dismiss_host_key(ctx: &AppState, host: String, port: u16, fingerprint: String) -> AppResult<()> {
    ctx.ssh_pool.known_hosts.dismiss(&host, port, &fingerprint).await;
    Ok(())
}

pub async fn trust_host_key(ctx: &AppState, host: String, port: u16, fingerprint: String) -> AppResult<()> {
    ctx.ssh_pool.known_hosts.trust(&host, port, &fingerprint).await
}

pub async fn list_known_hosts(ctx: &AppState) -> AppResult<Vec<KnownHostEntry>> {
    Ok(ctx
        .ssh_pool
        .known_hosts
        .list()
        .await?
        .into_iter()
        .map(|row| KnownHostEntry {
            host: row.host,
            port: row.port,
            fingerprint: row.fingerprint,
        })
        .collect())
}

pub async fn forget_host_key(ctx: &AppState, host: String, port: u16) -> AppResult<bool> {
    ctx.ssh_pool.known_hosts.forget(&host, port).await
}

pub async fn clear_known_hosts(ctx: &AppState) -> AppResult<u32> {
    Ok(ctx.ssh_pool.known_hosts.clear().await? as u32)
}

pub async fn probe_host_key(_ctx: &AppState, host: String, port: u16) -> AppResult<String> {
    crate::ssh::probe_host_key(&host, port).await
}
