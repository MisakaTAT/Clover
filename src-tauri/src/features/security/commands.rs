use crate::{AppResult, AppState, features::security, features::security::types::*};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
#[specta::specta]
pub async fn scanner_availability(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<ScannerAvailability> {
    security::scanner_availability(ctx.inner(), &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_security_policy(ctx: State<'_, Arc<AppState>>, env_id: String) -> AppResult<SecurityPolicy> {
    security::get_security_policy(ctx.inner(), &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_security_policy(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: UpdateSecurityPolicyInput,
) -> AppResult<SecurityPolicy> {
    security::update_security_policy(ctx.inner(), &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn list_vulnerability_scans(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    query: VulnerabilityScanQuery,
) -> AppResult<VulnerabilityScanPage> {
    security::list_vulnerability_scans(ctx.inner(), &env_id, query).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_vulnerability_scan_overview(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
) -> AppResult<VulnerabilityScanOverview> {
    security::get_vulnerability_scan_overview(ctx.inner(), &env_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_vulnerability_scan_detail(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    scan_id: String,
) -> AppResult<VulnerabilityScanDetail> {
    security::get_vulnerability_scan_detail(ctx.inner(), &env_id, &scan_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn import_security_report(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    input: ImportSecurityReportInput,
) -> AppResult<VulnerabilityScanDetail> {
    security::import_security_report(ctx.inner(), &env_id, input).await
}

#[tauri::command]
#[specta::specta]
pub async fn scan_image(
    ctx: State<'_, Arc<AppState>>,
    env_id: String,
    image_ref: String,
) -> AppResult<VulnerabilityScanDetail> {
    security::scan_image(ctx.inner(), &env_id, &image_ref).await
}
