// Only consume existing image reports. A missing or malformed findings array must
// never silently turn a partial document into an approval.
use super::*;
use serde::Deserialize;

pub(super) struct Report {
    pub scanner: &'static str,
    pub image_id: String,
    pub findings: Vec<VulnerabilityFinding>,
}

fn invalid() -> AppError {
    AppError::validation("security.invalid_report")
}

fn severity(value: &str) -> VulnerabilitySeverity {
    use VulnerabilitySeverity::*;
    match value.to_ascii_lowercase().as_str() {
        "critical" => Critical,
        "high" => High,
        "medium" => Medium,
        "low" | "negligible" => Low,
        _ => Unknown,
    }
}

#[derive(Deserialize)]
struct ScanDocument {
    #[serde(rename = "Metadata")]
    metadata: Option<TrivyMetadata>,
    #[serde(rename = "Results")]
    results: Option<Vec<TrivyResult>>,
    source: Option<Source>,
    matches: Option<Vec<GrypeMatch>>,
}
#[derive(Deserialize)]
struct TrivyMetadata {
    #[serde(rename = "ImageID")]
    image_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct TrivyResult {
    target: String,
    class: String,
    vulnerabilities: Option<Vec<TrivyFinding>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct TrivyFinding {
    #[serde(rename = "VulnerabilityID")]
    id: String,
    pkg_name: String,
    installed_version: String,
    fixed_version: Option<String>,
    severity: String,
    title: Option<String>,
    #[serde(rename = "PrimaryURL")]
    url: Option<String>,
}

fn trivy(metadata: TrivyMetadata, results: Vec<TrivyResult>) -> AppResult<Report> {
    if !results
        .iter()
        .any(|r| matches!(r.class.as_str(), "os-pkgs" | "lang-pkgs"))
    {
        return Err(invalid());
    }
    let mut findings = Vec::new();
    for result in results {
        // Trivy omits Vulnerabilities for a clean target.
        for item in result.vulnerabilities.unwrap_or_default() {
            findings.push(VulnerabilityFinding {
                cve_id: item.id,
                package_name: item.pkg_name,
                installed_version: item.installed_version,
                fixed_version: item.fixed_version.filter(|s| !s.trim().is_empty()),
                severity: severity(&item.severity),
                title: item.title,
                primary_url: item.url,
                target: Some(result.target.clone()),
            });
        }
    }
    Ok(Report {
        scanner: "trivy",
        image_id: metadata.image_id,
        findings,
    })
}

#[derive(Deserialize)]
struct Source {
    target: Target,
}
#[derive(Deserialize)]
struct Target {
    #[serde(rename = "imageID")]
    image_id: String,
}
#[derive(Deserialize)]
struct GrypeMatch {
    artifact: Artifact,
    vulnerability: Advisory,
}
#[derive(Deserialize)]
struct Artifact {
    name: String,
    version: String,
    locations: Option<Vec<Location>>,
}
#[derive(Deserialize)]
struct Location {
    path: String,
}
#[derive(Deserialize)]
struct Advisory {
    id: String,
    severity: String,
    description: Option<String>,
    #[serde(rename = "dataSource")]
    data_source: Option<String>,
    urls: Option<Vec<String>>,
    fix: Option<Fix>,
}
#[derive(Deserialize)]
struct Fix {
    versions: Option<Vec<String>>,
}

fn grype(source: Source, matches: Vec<GrypeMatch>) -> Report {
    let findings = matches
        .into_iter()
        .map(|item| {
            let v = item.vulnerability;
            let pkg = item.artifact;
            let fixed = v
                .fix
                .and_then(|f| f.versions)
                .unwrap_or_default()
                .into_iter()
                .filter(|s| !s.trim().is_empty())
                .collect::<Vec<_>>()
                .join(", ");
            VulnerabilityFinding {
                cve_id: v.id,
                package_name: pkg.name,
                installed_version: pkg.version,
                fixed_version: (!fixed.is_empty()).then_some(fixed),
                severity: severity(&v.severity),
                title: v.description,
                primary_url: v.data_source.or_else(|| v.urls?.into_iter().next()),
                target: pkg.locations.and_then(|items| items.into_iter().next()).map(|l| l.path),
            }
        })
        .collect();
    Report {
        scanner: "grype",
        image_id: source.target.image_id,
        findings,
    }
}

pub(super) fn parse(raw: &str) -> AppResult<Report> {
    if raw.len() > 16 * 1024 * 1024 {
        return Err(invalid());
    }
    let doc: ScanDocument = serde_json::from_str(raw).map_err(|_| invalid())?;
    let report = match (doc.results, doc.matches) {
        (Some(results), None) => trivy(doc.metadata.ok_or_else(invalid)?, results)?,
        (None, Some(matches)) => grype(doc.source.ok_or_else(invalid)?, matches),
        _ => return Err(invalid()),
    };
    if !report
        .image_id
        .strip_prefix("sha256:")
        .is_some_and(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        || report
            .findings
            .iter()
            .any(|v| v.cve_id.trim().is_empty() || v.package_name.trim().is_empty())
    {
        return Err(invalid());
    }
    Ok(report)
}
