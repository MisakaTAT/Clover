pub(crate) mod commands;
mod report;
mod repository;
pub(crate) mod types;

use super::{activity, registries::ImageReference, support::docker_client};
use crate::{AppError, AppResult, AppState, features::security::types::*};
use crate::{
    scripts::shell_quote,
    transport::{EnvironmentContext, executor::HostKind},
};
use tokio::sync::watch;
use tokio::time::{Duration, timeout};
use uuid::Uuid;

pub(crate) const SCAN_PAGE_DEFAULT: u32 = 50;
pub(crate) const SCAN_PAGE_MAX: u32 = 100;

const SCAN_TIMEOUT: Duration = Duration::from_secs(600);
const SCAN_CANCEL_GRACE: Duration = Duration::from_secs(2);
const SCAN_CONTAINER_CLEANUP_TIMEOUT: Duration = Duration::from_secs(5);

fn validate_image_ref(image: &str) -> AppResult<()> {
    if image.trim() != image {
        return Err(AppError::validation("image.invalid_reference"));
    }
    ImageReference::parse(image)?;
    Ok(())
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

fn build_scan_command(
    scanner: &str,
    image_ref: &str,
    ignore_unfixed: bool,
    socket_path: Option<&str>,
    container_name: Option<&str>,
) -> String {
    let quoted_ref = shell_quote(image_ref);
    let unfixed_flag = match (ignore_unfixed, scanner) {
        (false, _) => "",
        (true, "grype") => " --only-fixed",
        (true, _) => " --ignore-unfixed",
    };
    match scanner {
        "grype" => format!("grype {quoted_ref} -o json{unfixed_flag}"),
        "docker-trivy" => {
            let sock = socket_path.unwrap_or("/var/run/docker.sock");
            let quoted_sock = shell_quote(sock);
            let name_flag = container_name
                .map(|name| format!(" --name {}", shell_quote(name)))
                .unwrap_or_default();
            format!(
                "docker run --rm{name_flag} -v {quoted_sock}:/var/run/docker.sock -v clover-trivy-cache:/root/.cache aquasec/trivy:latest image --format json --quiet{unfixed_flag} {quoted_ref}"
            )
        }
        _ => format!("trivy image --format json --quiet{unfixed_flag} {quoted_ref}"),
    }
}

/// Probes host CLI availability for Trivy, Grype, and Docker container fallback.
/// Environments without a host shell (such as TCP-only engines) gracefully fall back to report ingestion.
pub async fn scanner_availability(ctx: &AppState, env: &str) -> AppResult<ScannerAvailability> {
    let policy = get_security_policy(ctx, env).await?;
    let env_ctx = ctx.environment_context(env).await?;
    probe_scanners(&policy, &env_ctx).await
}

async fn probe_scanners(policy: &SecurityPolicy, env_ctx: &EnvironmentContext) -> AppResult<ScannerAvailability> {
    if matches!(env_ctx.executor.kind(), HostKind::Unsupported) {
        return Ok(ScannerAvailability {
            trivy_cli: false,
            grype_cli: false,
            docker_fallback: false,
            active_scanner: None,
        });
    }
    let output = env_ctx
        .executor
        .exec_docker_script("sh -c 'command -v trivy >/dev/null 2>&1 && echo trivy; command -v grype >/dev/null 2>&1 && echo grype; command -v docker >/dev/null 2>&1 && echo docker; true'")
        .await?.checked()?;
    let lines: Vec<&str> = output.lines().map(str::trim).collect();
    let trivy_cli = lines.contains(&"trivy");
    let grype_cli = lines.contains(&"grype");
    let docker_fallback = lines.contains(&"docker");
    let active_scanner = choose_active_scanner(&policy.preferred_scanner, trivy_cli, grype_cli, docker_fallback);
    Ok(ScannerAvailability {
        trivy_cli,
        grype_cli,
        docker_fallback,
        active_scanner,
    })
}

pub async fn scan_image(ctx: &AppState, env: &str, image_ref: &str) -> AppResult<VulnerabilityScanDetail> {
    validate_image_ref(image_ref)?;
    activity::audited(ctx, Some(env), "image", Some(image_ref), "scan_image", async {
        let policy = get_security_policy(ctx, env).await?;
        let env_ctx = ctx.environment_context(env).await?;
        let scanner = probe_scanners(&policy, &env_ctx)
            .await?
            .active_scanner
            .ok_or_else(|| AppError::unavailable("security.scanner_unavailable"))?;
        scan_image_with_context(ctx, &env_ctx, &policy, &scanner, image_ref, None).await
    })
    .await
}

async fn scan_image_with_context(
    ctx: &AppState,
    env_ctx: &EnvironmentContext,
    policy: &SecurityPolicy,
    scanner: &str,
    image_ref: &str,
    known_digest: Option<&str>,
) -> AppResult<VulnerabilityScanDetail> {
    let env = &policy.environment_id;
    let socket_path = env_ctx
        .docker_host
        .as_deref()
        .and_then(|raw| raw.strip_prefix("unix://"));
    let container_name = (scanner == "docker-trivy").then(|| format!("clover-trivy-{}", Uuid::new_v4()));
    let cmd = build_scan_command(
        scanner,
        image_ref,
        policy.ignore_unfixed,
        socket_path,
        container_name.as_deref(),
    );
    let (stop_tx, stop_rx) = watch::channel(false);
    let mut run = std::pin::pin!(env_ctx.executor.run_docker_script(&cmd, None, None, Some(stop_rx)));
    let output = tokio::select! {
        result = &mut run => result?,
        _ = tokio::time::sleep(SCAN_TIMEOUT) => {
            let _ = stop_tx.send(true);
            let _ = timeout(SCAN_CANCEL_GRACE, run).await;
            if let Some(name) = container_name.as_deref()
                && let Ok(docker) = env_ctx.docker.docker().await
            {
                let _ = timeout(
                    SCAN_CONTAINER_CLEANUP_TIMEOUT,
                    docker.remove_container(
                        name,
                        Some(bollard::query_parameters::RemoveContainerOptions {
                            force: true,
                            ..Default::default()
                        }),
                    ),
                )
                .await;
            }
            let error = AppError::timeout("security.scan_timeout").retryable(true);
            repository::failed(&ctx.db, env, image_ref, scanner, &error.code).await;
            return Err(error);
        }
    };
    let output = match output.checked() {
        Ok(output) => output,
        Err(error) => {
            let detail = error.detail.as_deref().unwrap_or(&error.code).trim();
            repository::failed(&ctx.db, env, image_ref, scanner, detail).await;
            return Err(AppError::unavailable("security.scan_failed").with_detail(detail));
        }
    };
    let report = report::parse(&output)?;
    // A concurrent pull can move the tag while the scanner is reading it.
    let inspected_id = match known_digest {
        Some(_) => None,
        None => {
            env_ctx
                .docker
                .docker()
                .await?
                .inspect_image(image_ref, None::<bollard::query_parameters::InspectImageOptions>)
                .await?
                .id
        }
    };
    if known_digest
        .or(inspected_id.as_deref())
        .is_some_and(|expected| expected != report.image_id)
    {
        return Err(AppError::validation("security.image_mismatch"));
    }
    repository::completed(
        &ctx.db,
        env,
        image_ref,
        &report.image_id,
        report.scanner,
        report.findings,
    )
    .await
}

pub async fn get_security_policy(ctx: &AppState, env: &str) -> AppResult<SecurityPolicy> {
    repository::policy(&ctx.db, env).await
}

pub async fn update_security_policy(
    ctx: &AppState,
    env: &str,
    input: UpdateSecurityPolicyInput,
) -> AppResult<SecurityPolicy> {
    activity::audited(ctx, Some(env), "security", None, "update_policy", async {
        if !matches!(input.block_severity.as_str(), "critical" | "high")
            || !matches!(input.preferred_scanner.as_str(), "auto" | "trivy" | "grype")
        {
            return Err(AppError::validation("security.invalid_policy"));
        }
        repository::ensure_environment(&ctx.db, env).await?;
        repository::save_policy(&ctx.db, env, input).await
    })
    .await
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
    activity::audited(ctx, Some(env), "image", Some(image), "import_security_report", async {
        let report = report::parse(&input.report_json)?;
        let docker = docker_client(ctx, env).await?;
        let id = docker
            .inspect_image(image, None::<bollard::query_parameters::InspectImageOptions>)
            .await?
            .id;
        if id.as_deref() != Some(&report.image_id) {
            return Err(AppError::validation("security.image_mismatch"));
        }
        repository::completed(&ctx.db, env, image, &report.image_id, report.scanner, report.findings).await
    })
    .await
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
    env_ctx: &EnvironmentContext,
    docker: &bollard::Docker,
    image: &str,
) -> AppResult<Option<String>> {
    let policy = get_security_policy(ctx, env).await?;
    if !policy.safe_pull_enabled {
        return Ok(None);
    }
    let result = activity::audited(ctx, Some(env), "image", Some(image), "safe_pull", async {
        validate_image_ref(image)?;
        let digest = docker
            .inspect_image(image, None::<bollard::query_parameters::InspectImageOptions>)
            .await?
            .id
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::unavailable("security.image_mismatch"))?;
        let existing = repository::latest(&ctx.db, env, &digest, &policy.preferred_scanner).await?;
        let findings: Vec<VulnerabilityFinding> = match existing {
            Some(raw) => serde_json::from_str(&raw)?,
            None => {
                let scanner = probe_scanners(&policy, env_ctx)
                    .await?
                    .active_scanner
                    .ok_or_else(|| AppError::not_found("security.report_not_found"))?;
                activity::audited(
                    ctx,
                    Some(env),
                    "image",
                    Some(image),
                    "scan_image",
                    scan_image_with_context(ctx, env_ctx, &policy, &scanner, image, Some(&digest)),
                )
                .await?
                .findings
            }
        };
        if !evaluate_policy(&policy, &findings) {
            return Err(AppError::conflict("security.threshold_exceeded"));
        }
        Ok(Some(digest))
    })
    .await;
    if result.is_err() {
        super::notifications::dispatch_alert(
            ctx,
            "safe_pull_blocked",
            "Safe-Pull blocked",
            super::notifications::AlertBody::Text(image.to_owned()),
            Some(env),
            "warning",
        );
    }
    result.map_err(|err| AppError::conflict("security.safe_pull_blocked").with_detail(err.code))
}

#[cfg(test)]
mod tests;
