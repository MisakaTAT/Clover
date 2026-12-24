pub(crate) mod commands;
mod report;
mod repository;
pub(crate) mod types;

use super::{activity, registries::ImageReference};
use crate::transport::EnvironmentContext;
use crate::{AppError, AppResult, AppState, features::security::types::*};

fn validate_image_ref(image: &str) -> AppResult<()> {
    if image.len() > 512
        || !image.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        || !image
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-/:@".contains(&b))
    {
        return Err(AppError::validation("image.invalid_reference"));
    }
    ImageReference::parse(image).map(|_| ())
}

fn choose_active_scanner(preferred: &str, trivy_cli: bool, grype_cli: bool, docker_fallback: bool) -> Option<String> {
    match preferred {
        "trivy" => trivy_cli
            .then(|| "trivy".to_string())
            .or_else(|| docker_fallback.then(|| "docker-trivy".to_string())),
        "grype" => grype_cli.then(|| "grype".to_string()),
        _ => trivy_cli
            .then(|| "trivy".to_string())
            .or_else(|| grype_cli.then(|| "grype".to_string()))
            .or_else(|| docker_fallback.then(|| "docker-trivy".to_string())),
    }
}

fn build_scan_command(scanner: &str, image_ref: &str, ignore_unfixed: bool, socket_path: Option<&str>) -> String {
    let quoted_ref = format!("'{}'", image_ref.replace('\'', "'\"'\"'"));
    let unfixed_flag = if ignore_unfixed { " --ignore-unfixed" } else { "" };
    match scanner {
        "grype" => format!("grype {quoted_ref} -o json"),
        "docker-trivy" => {
            let sock = socket_path.unwrap_or("/var/run/docker.sock");
            let quoted_sock = format!("'{}'", sock.replace('\'', "'\"'\"'"));
            format!(
                "docker run --rm -v {quoted_sock}:/var/run/docker.sock aquasec/trivy:latest image --format json --quiet{unfixed_flag} {quoted_ref}"
            )
        }
        _ => format!("trivy image --format json --quiet{unfixed_flag} {quoted_ref}"),
    }
}

/// Probes host CLI availability for Trivy, Grype, and Docker container fallback.
/// Environments without a host shell (such as TCP-only engines) gracefully fall back to report ingestion.
pub async fn scanner_availability(ctx: &AppState, env: &str) -> AppResult<ScannerAvailability> {
    let policy = get_security_policy(ctx, env).await?;
    let Ok(env_ctx) = ctx.environment_context(env).await else {
        return Ok(unavailable_scanners());
    };
    Ok(probe_scanners(&policy, &env_ctx).await)
}

fn unavailable_scanners() -> ScannerAvailability {
    ScannerAvailability {
        trivy_cli: false,
        grype_cli: false,
        docker_fallback: false,
        active_scanner: None,
    }
}

async fn probe_scanners(policy: &SecurityPolicy, env_ctx: &EnvironmentContext) -> ScannerAvailability {
    let probe = env_ctx
        .executor
        .exec("sh -c 'command -v trivy >/dev/null 2>&1 && echo trivy; command -v grype >/dev/null 2>&1 && echo grype; command -v docker >/dev/null 2>&1 && echo docker; true'")
        .await;
    let Ok(output) = probe else {
        return unavailable_scanners();
    };
    let lines: Vec<&str> = output.stdout.lines().map(str::trim).collect();
    let trivy_cli = lines.contains(&"trivy");
    let grype_cli = lines.contains(&"grype");
    let docker_fallback = lines.contains(&"docker");
    let active_scanner = choose_active_scanner(&policy.preferred_scanner, trivy_cli, grype_cli, docker_fallback);
    ScannerAvailability {
        trivy_cli,
        grype_cli,
        docker_fallback,
        active_scanner,
    }
}

pub async fn scan_image(ctx: &AppState, env: &str, image_ref: &str) -> AppResult<VulnerabilityScanDetail> {
    validate_image_ref(image_ref)?;
    let result = async {
        let policy = get_security_policy(ctx, env).await?;
        let env_ctx = ctx.environment_context(env).await?;
        let availability = probe_scanners(&policy, &env_ctx).await;
        let scanner = availability
            .active_scanner
            .ok_or_else(|| AppError::unavailable("security.scanner_unavailable"))?;
        let socket_path = env_ctx
            .docker_host
            .as_deref()
            .and_then(|raw| raw.strip_prefix("unix://"));
        let cmd = build_scan_command(&scanner, image_ref, policy.ignore_unfixed, socket_path);
        let output = env_ctx.executor.exec(&cmd).await?;
        if output.exit_code != 0 {
            let detail = if output.stderr.trim().is_empty() {
                output.stdout.trim().to_string()
            } else {
                output.stderr.trim().to_string()
            };
            repository::failed(&ctx.db, env, image_ref, &scanner, &detail).await;
            return Err(AppError::unavailable("security.scan_failed").with_detail(detail));
        }
        let report = report::parse(&output.stdout)?;
        let docker = env_ctx.docker.docker().await?;
        let inspected_id = docker
            .inspect_image(image_ref, None::<bollard::query_parameters::InspectImageOptions>)
            .await
            .map_err(crate::docker::client::map_bollard_error)?
            .id;
        let digest = inspected_id.unwrap_or(report.image_id);
        repository::completed(&ctx.db, env, image_ref, &digest, report.scanner, report.findings).await
    }
    .await;
    activity::audit(ctx, Some(env), "image", Some(image_ref), "scan_image", &result).await;
    result
}

pub async fn get_security_policy(ctx: &AppState, env: &str) -> AppResult<SecurityPolicy> {
    repository::policy(&ctx.db, env).await
}

pub async fn update_security_policy(
    ctx: &AppState,
    env: &str,
    input: UpdateSecurityPolicyInput,
) -> AppResult<SecurityPolicy> {
    let result = async {
        if !matches!(input.block_severity.as_str(), "critical" | "high")
            || !matches!(input.preferred_scanner.as_str(), "auto" | "trivy" | "grype")
        {
            return Err(AppError::validation("security.invalid_policy"));
        }
        repository::ensure_environment(&ctx.db, env).await?;
        repository::save_policy(&ctx.db, env, input).await
    }
    .await;
    activity::audit(ctx, Some(env), "security", None, "update_policy", &result).await;
    result
}

pub async fn list_vulnerability_scans(
    ctx: &AppState,
    env: &str,
    query: VulnerabilityScanQuery,
) -> AppResult<VulnerabilityScanPage> {
    repository::ensure_environment(&ctx.db, env).await?;
    repository::list(&ctx.db, env, &query).await
}

pub async fn get_vulnerability_scan_overview(ctx: &AppState, env: &str) -> AppResult<VulnerabilityScanOverview> {
    repository::ensure_environment(&ctx.db, env).await?;
    repository::overview(&ctx.db, env).await
}

pub async fn get_vulnerability_scan_detail(ctx: &AppState, env: &str, id: &str) -> AppResult<VulnerabilityScanDetail> {
    repository::detail(&ctx.db, env, id).await
}

pub async fn import_security_report(
    ctx: &AppState,
    env: &str,
    input: ImportSecurityReportInput,
) -> AppResult<VulnerabilityScanDetail> {
    validate_image_ref(&input.image_ref)?;
    let image = &input.image_ref;
    let result = async {
        repository::ensure_environment(&ctx.db, env).await?;
        let report = report::parse(&input.report_json)?;
        let docker = ctx.environment_context(env).await?.docker.docker().await?;
        let id = docker
            .inspect_image(image, None::<bollard::query_parameters::InspectImageOptions>)
            .await
            .map_err(crate::docker::client::map_bollard_error)?
            .id;
        if id.as_deref() != Some(&report.image_id) {
            return Err(AppError::validation("security.image_mismatch"));
        }
        repository::completed(&ctx.db, env, image, &report.image_id, report.scanner, report.findings).await
    }
    .await;
    activity::audit(ctx, Some(env), "image", Some(image), "import_security_report", &result).await;
    result
}

#[derive(Default)]
struct Counts {
    critical: u32,
    high: u32,
    medium: u32,
    low: u32,
    unknown: u32,
}

fn counts(findings: &[VulnerabilityFinding], ignore_unfixed: bool) -> Counts {
    use VulnerabilitySeverity::*;
    let mut c = Counts::default();
    for f in findings {
        if ignore_unfixed && f.fixed_version.as_ref().is_none_or(|s| s.trim().is_empty()) {
            continue;
        }
        match f.severity {
            Critical => c.critical += 1,
            High => c.high += 1,
            Medium => c.medium += 1,
            Low => c.low += 1,
            Unknown => c.unknown += 1,
        }
    }
    c
}

/// Limits are inclusive. High adds a second independent limit to the critical check.
pub fn evaluate_policy(policy: &SecurityPolicy, findings: &[VulnerabilityFinding]) -> bool {
    let c = counts(findings, policy.ignore_unfixed);
    c.critical <= policy.max_critical
        && match policy.block_severity.as_str() {
            "critical" => true,
            "high" => c.high <= policy.max_high.unwrap_or(0),
            _ => false,
        }
}

/// Pin creation to the exact image covered by the report, even if a concurrent pull moves the tag.
pub(super) async fn safe_pull(
    ctx: &AppState,
    env: &str,
    docker: &bollard::Docker,
    image: &str,
) -> AppResult<Option<String>> {
    let policy = get_security_policy(ctx, env).await?;
    if !policy.safe_pull_enabled {
        return Ok(None);
    }
    let result = async {
        validate_image_ref(image)?;
        let digest = docker
            .inspect_image(image, None::<bollard::query_parameters::InspectImageOptions>)
            .await
            .map_err(crate::docker::client::map_bollard_error)?
            .id
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::unavailable("security.image_mismatch"))?;
        let existing = repository::latest(&ctx.db, env, &digest, &policy.preferred_scanner).await?;
        let findings: Vec<VulnerabilityFinding> = match existing {
            Some(raw) => serde_json::from_str(&raw)?,
            None => {
                let avail = scanner_availability(ctx, env).await?;
                if avail.active_scanner.is_some() {
                    scan_image(ctx, env, image).await?.findings
                } else {
                    return Err(AppError::not_found("security.report_not_found"));
                }
            }
        };
        if !evaluate_policy(&policy, &findings) {
            return Err(AppError::conflict("security.threshold_exceeded"));
        }
        Ok(Some(digest))
    }
    .await;
    activity::audit(ctx, Some(env), "image", Some(image), "safe_pull", &result).await;
    if result.is_err() {
        super::notifications::dispatch_alert(
            ctx,
            "safe_pull_blocked",
            "Safe-Pull blocked",
            image,
            Some(env),
            "warning",
        );
    }
    result.map_err(|err| AppError::conflict("security.safe_pull_blocked").with_detail(err.code))
}

#[cfg(test)]
mod tests;
