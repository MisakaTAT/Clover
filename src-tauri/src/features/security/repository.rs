use super::{counts, types::*};
use crate::{AppError, AppResult, db, utils::id::generate_id};
use sqlx::{FromRow, SqlitePool};
pub(super) async fn ensure_environment(pool: &SqlitePool, env: &str) -> AppResult<()> {
    if !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM environments WHERE id=?)")
        .bind(env)
        .fetch_one(pool)
        .await?
    {
        return Err(AppError::not_found("environment.not_found"));
    }
    Ok(())
}

pub(super) async fn failed(pool: &SqlitePool, env: &str, image_ref: &str, scanner: &str, detail: &str) {
    let _ = sqlx::query(
        "INSERT INTO vulnerability_scans
                (id,environment_id,image_ref,image_digest,scanner,status,error_detail,scanned_at)
                VALUES(?,?,?,NULL,?,'failed',?,?)",
    )
    .bind(generate_id())
    .bind(env)
    .bind(image_ref)
    .bind(scanner)
    .bind(detail)
    .bind(db::now())
    .execute(pool)
    .await;
}
pub(super) async fn completed(
    pool: &SqlitePool,
    env: &str,
    image_ref: &str,
    digest: &str,
    scanner: &str,
    findings: Vec<VulnerabilityFinding>,
) -> AppResult<VulnerabilityScanDetail> {
    let counts = counts(&findings, false);
    let sql = "INSERT INTO vulnerability_scans
            (id,environment_id,image_ref,image_digest,scanner,status,critical_count,high_count,medium_count,low_count,unknown_count,findings_json,scanned_at)
            VALUES(?,?,?,?,?,'completed',?,?,?,?,?,?,?) RETURNING id,environment_id,image_ref,image_digest,scanner,status,
            critical_count,high_count,medium_count,low_count,unknown_count,error_detail,scanned_at";
    let summary = sqlx::query_as(sql)
        .bind(generate_id())
        .bind(env)
        .bind(image_ref)
        .bind(digest)
        .bind(scanner)
        .bind(counts.critical)
        .bind(counts.high)
        .bind(counts.medium)
        .bind(counts.low)
        .bind(counts.unknown)
        .bind(serde_json::to_string(&findings)?)
        .bind(db::now())
        .fetch_one(pool)
        .await?;
    Ok(VulnerabilityScanDetail { summary, findings })
}
pub(super) async fn policy(pool: &SqlitePool, env: &str) -> AppResult<SecurityPolicy> {
    sqlx::query_as(
        "SELECT e.id AS environment_id, coalesce(p.safe_pull_enabled,0) AS safe_pull_enabled,
        coalesce(p.block_severity,'critical') AS block_severity, coalesce(p.max_critical,0) AS max_critical,
        p.max_high, coalesce(p.preferred_scanner,'auto') AS preferred_scanner,
        coalesce(p.ignore_unfixed,0) AS ignore_unfixed, coalesce(p.updated_at,e.created_at) AS updated_at
        FROM environments e LEFT JOIN security_policies p ON p.environment_id=e.id WHERE e.id=?",
    )
    .bind(env)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("environment.not_found"))
}

pub(super) async fn save_policy(
    pool: &SqlitePool,
    env: &str,
    input: UpdateSecurityPolicyInput,
) -> AppResult<SecurityPolicy> {
    let sql = "INSERT INTO security_policies
            (environment_id,safe_pull_enabled,block_severity,max_critical,max_high,preferred_scanner,ignore_unfixed,updated_at)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(environment_id) DO UPDATE SET
            safe_pull_enabled=excluded.safe_pull_enabled,block_severity=excluded.block_severity,
            max_critical=excluded.max_critical,max_high=excluded.max_high,preferred_scanner=excluded.preferred_scanner,
            ignore_unfixed=excluded.ignore_unfixed,updated_at=excluded.updated_at RETURNING *";
    Ok(sqlx::query_as(sql)
        .bind(env)
        .bind(input.safe_pull_enabled)
        .bind(input.block_severity)
        .bind(input.max_critical)
        .bind(input.max_high)
        .bind(input.preferred_scanner)
        .bind(input.ignore_unfixed)
        .bind(db::now())
        .fetch_one(pool)
        .await?)
}
pub(super) async fn list(
    pool: &SqlitePool,
    env: &str,
    latest_per_image: bool,
) -> AppResult<Vec<VulnerabilityScanSummary>> {
    // Only rank row IDs, never copy full findings into the window.
    let filter = if latest_per_image {
        "rowid IN (
            SELECT scan_row FROM (
                SELECT rowid AS scan_row,
                       row_number() OVER (PARTITION BY image_digest ORDER BY scanned_at DESC, rowid DESC) AS rank
                FROM vulnerability_scans
                WHERE environment_id=? AND status='completed' AND image_digest IS NOT NULL
            ) WHERE rank=1
        )"
    } else {
        "environment_id=? ORDER BY scanned_at DESC, rowid DESC"
    };
    let sql = format!(
        "SELECT id, environment_id, image_ref, image_digest, scanner, status,
        critical_count, high_count, medium_count, low_count, unknown_count, error_detail, scanned_at
        FROM vulnerability_scans WHERE {filter}"
    );
    Ok(sqlx::query_as(&sql).bind(env).fetch_all(pool).await?)
}

#[derive(FromRow)]
struct StoredReport {
    #[sqlx(flatten)]
    summary: VulnerabilityScanSummary,
    findings_json: String,
}

pub(super) async fn detail(pool: &SqlitePool, env: &str, id: &str) -> AppResult<VulnerabilityScanDetail> {
    let row: StoredReport = sqlx::query_as("SELECT * FROM vulnerability_scans WHERE environment_id=? AND id=?")
        .bind(env)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("security.report_not_found"))?;
    Ok(VulnerabilityScanDetail {
        summary: row.summary,
        findings: serde_json::from_str(&row.findings_json)?,
    })
}

pub(super) async fn latest(
    pool: &SqlitePool,
    env: &str,
    digest: &str,
    preferred_scanner: &str,
) -> AppResult<Option<String>> {
    let existing: Option<String> = sqlx::query_scalar(
        "SELECT findings_json FROM vulnerability_scans
            WHERE environment_id=? AND image_digest=? AND status='completed' AND (?='auto' OR scanner=?)
            ORDER BY scanned_at DESC,rowid DESC LIMIT 1",
    )
    .bind(env)
    .bind(digest)
    .bind(preferred_scanner)
    .bind(preferred_scanner)
    .fetch_optional(pool)
    .await?;

    Ok(existing)
}
