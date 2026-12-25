use super::{NetworkSettings, ProxyPasswords, TestProxyInput};
use crate::{AppResult, AppState};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn get_network_settings(ctx: State<'_, Arc<AppState>>) -> AppResult<NetworkSettings> {
    super::load(ctx.inner()).await
}

#[tauri::command]
pub async fn update_network_settings(
    settings: NetworkSettings,
    passwords: ProxyPasswords,
    ctx: State<'_, Arc<AppState>>,
) -> AppResult<NetworkSettings> {
    super::save(ctx.inner(), settings, passwords).await
}

#[tauri::command]
pub async fn test_network_proxy(input: TestProxyInput, ctx: State<'_, Arc<AppState>>) -> AppResult<()> {
    super::test(ctx.inner(), input).await
}
