use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum VulnerabilitySeverity {
    Critical,
    High,
    Medium,
    Low,
    Unknown,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct VulnerabilityFinding {
    pub cve_id: String,
    pub package_name: String,
    pub installed_version: String,
    pub fixed_version: Option<String>,
    pub severity: VulnerabilitySeverity,
    pub title: Option<String>,
    pub primary_url: Option<String>,
    pub target: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Type, sqlx::FromRow)]
pub struct VulnerabilityScanSummary {
    pub id: String,
    pub environment_id: String,
    pub image_ref: String,
    pub image_digest: Option<String>,
    pub scanner: String,
    pub status: String,
    pub critical_count: u32,
    pub high_count: u32,
    pub medium_count: u32,
    pub low_count: u32,
    pub unknown_count: u32,
    pub error_detail: Option<String>,
    pub scanned_at: String,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct VulnerabilityScanDetail {
    pub summary: VulnerabilityScanSummary,
    pub findings: Vec<VulnerabilityFinding>,
}

#[derive(Deserialize, Type)]
pub struct VulnerabilityScanSort {
    pub id: String,
    pub desc: bool,
}

#[derive(Default, Deserialize, Type)]
pub struct VulnerabilityScanQuery {
    pub latest_per_image: bool,
    pub status: Option<String>,
    pub severity: Option<String>,
    pub image_ref: Option<String>,
    pub sort: Option<VulnerabilityScanSort>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct VulnerabilityScanPage {
    pub items: Vec<VulnerabilityScanSummary>,
    #[specta(type = specta_typescript::Number)]
    pub total: u64,
}

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct VulnerabilityScanOverview {
    #[specta(type = specta_typescript::Number)]
    pub image_count: u64,
    #[specta(type = specta_typescript::Number)]
    pub critical_count: u64,
    #[specta(type = specta_typescript::Number)]
    pub high_count: u64,
    #[specta(type = specta_typescript::Number)]
    pub medium_count: u64,
    #[specta(type = specta_typescript::Number)]
    pub low_count: u64,
    #[specta(type = specta_typescript::Number)]
    pub unknown_count: u64,
}

#[derive(Debug, Serialize, Deserialize, Type, sqlx::FromRow)]
pub struct SecurityPolicy {
    pub environment_id: String,
    pub safe_pull_enabled: bool,
    pub block_severity: String,
    pub max_critical: u32,
    pub max_high: Option<u32>,
    pub preferred_scanner: String,
    pub ignore_unfixed: bool,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Type)]
pub struct UpdateSecurityPolicyInput {
    pub safe_pull_enabled: bool,
    pub block_severity: String,
    pub max_critical: u32,
    pub max_high: Option<u32>,
    pub preferred_scanner: String,
    pub ignore_unfixed: bool,
}

#[derive(Serialize, Deserialize, Type)]
pub struct ScannerAvailability {
    pub trivy_cli: bool,
    pub grype_cli: bool,
    pub docker_fallback: bool,
    pub active_scanner: Option<String>,
}

#[derive(Serialize, Deserialize, Type)]
pub struct ImportSecurityReportInput {
    pub image_ref: String,
    pub report_json: String,
}
