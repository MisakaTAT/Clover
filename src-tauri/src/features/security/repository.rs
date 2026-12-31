use super::{counts, types::*};
use crate::{AppError, AppResult, db};
use sqlx::{FromRow, QueryBuilder, Sqlite, SqlitePool};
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
    if let Err(error) = sqlx::query(
        "INSERT INTO vulnerability_scans
                (id,environment_id,image_ref,image_digest,scanner,status,error_detail,scanned_at)
                VALUES(?,?,?,NULL,?,'failed',?,?)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(env)
    .bind(image_ref)
    .bind(scanner)
    .bind(detail)
    .bind(db::now())
    .execute(pool)
    .await
    {
        log::warn!(
            "failed to persist vulnerability scan failure; environment_id={env} scanner={scanner} error={error}"
        );
    }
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
        .bind(uuid::Uuid::new_v4().to_string())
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
    query: &VulnerabilityScanQuery,
) -> AppResult<VulnerabilityScanPage> {
    let limit = i64::from(
        query
            .limit
            .unwrap_or(super::SCAN_PAGE_DEFAULT)
            .clamp(1, super::SCAN_PAGE_MAX),
    );
    let offset = query.offset.unwrap_or_default() as i64;

    let mut total = QueryBuilder::<Sqlite>::new("SELECT COUNT(*) FROM vulnerability_scans");
    push_filters(&mut total, env, query);
    let total: i64 = total.build_query_scalar().fetch_one(pool).await?;

    let mut rows = QueryBuilder::<Sqlite>::new(
        "SELECT id, environment_id, image_ref, image_digest, scanner, status,
        critical_count, high_count, medium_count, low_count, unknown_count, error_detail, scanned_at
        FROM vulnerability_scans",
    );
    push_filters(&mut rows, env, query);
    let order = match query.sort.as_ref().map(|sort| (sort.id.as_str(), sort.desc)) {
        Some(("image_ref", false)) => "image_ref COLLATE NOCASE, scanned_at DESC, rowid DESC",
        Some(("image_ref", true)) => "image_ref COLLATE NOCASE DESC, scanned_at DESC, rowid DESC",
        Some(("image_digest", false)) => "image_digest, scanned_at DESC, rowid DESC",
        Some(("image_digest", true)) => "image_digest DESC, scanned_at DESC, rowid DESC",
        Some(("scanner", false)) => "scanner, scanned_at DESC, rowid DESC",
        Some(("scanner", true)) => "scanner DESC, scanned_at DESC, rowid DESC",
        Some(("scanned_at", false)) => "scanned_at, rowid",
        _ => "scanned_at DESC, rowid DESC",
    };
    rows.push(" ORDER BY ")
        .push(order)
        .push(" LIMIT ")
        .push_bind(limit)
        .push(" OFFSET ")
        .push_bind(offset);
    let items = rows.build_query_as().fetch_all(pool).await?;
    Ok(VulnerabilityScanPage {
        items,
        total: total.max(0) as u64,
    })
}

const LATEST_PER_IMAGE: &str = "SELECT scan_row FROM (
    SELECT rowid AS scan_row,
           row_number() OVER (PARTITION BY image_digest ORDER BY scanned_at DESC, rowid DESC) AS rank
    FROM vulnerability_scans WHERE status='completed' AND image_digest IS NOT NULL AND environment_id=";

fn push_latest(builder: &mut QueryBuilder<Sqlite>, env: &str) {
    builder
        .push("rowid IN (")
        .push(LATEST_PER_IMAGE)
        .push_bind(env.to_owned())
        .push(") WHERE rank=1)");
}

pub(super) async fn overview(pool: &SqlitePool, env: &str) -> AppResult<VulnerabilityScanOverview> {
    let mut builder = QueryBuilder::new(
        "SELECT COUNT(*), COALESCE(SUM(critical_count),0), COALESCE(SUM(high_count),0),
                COALESCE(SUM(medium_count),0), COALESCE(SUM(low_count),0), COALESCE(SUM(unknown_count),0)
         FROM vulnerability_scans WHERE ",
    );
    push_latest(&mut builder, env);
    let row: (i64, i64, i64, i64, i64, i64) = builder.build_query_as().fetch_one(pool).await?;
    Ok(VulnerabilityScanOverview {
        image_count: row.0.max(0) as u64,
        critical_count: row.1.max(0) as u64,
        high_count: row.2.max(0) as u64,
        medium_count: row.3.max(0) as u64,
        low_count: row.4.max(0) as u64,
        unknown_count: row.5.max(0) as u64,
    })
}

fn push_filters(builder: &mut QueryBuilder<Sqlite>, env: &str, query: &VulnerabilityScanQuery) {
    builder.push(" WHERE ");
    if query.latest_per_image {
        push_latest(builder, env);
    } else {
        builder.push("environment_id=").push_bind(env.to_owned());
    }
    if let Some(status) = query
        .status
        .as_deref()
        .filter(|value| matches!(*value, "completed" | "failed"))
    {
        builder.push(" AND status=").push_bind(status.to_owned());
    }
    if let Some(column) = query.severity.as_deref().and_then(|severity| match severity {
        "critical" => Some("critical_count"),
        "high" => Some("high_count"),
        "medium" => Some("medium_count"),
        "low" => Some("low_count"),
        "unknown" => Some("unknown_count"),
        _ => None,
    }) {
        builder.push(" AND ").push(column).push(" > 0");
    }
    if let Some(image_ref) = query.image_ref.as_deref().filter(|value| !value.trim().is_empty()) {
        builder
            .push(" AND image_ref LIKE ")
            .push_bind(format!("%{}%", image_ref.trim()));
    }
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
