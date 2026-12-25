use super::*;
use crate::db;
use VulnerabilitySeverity::*;
use serde_json::json;

fn id() -> String {
    format!("sha256:{}", "a".repeat(64))
}

#[test]
fn validates_references_and_rejects_partial_reports() {
    for bad in [
        "-flag",
        "busybox\n",
        "x y",
        "x;y",
        "a|b",
        "a$(b)",
        "/bin/sh",
        "\tx",
        "x&y",
        "x`y`",
        "a:tag>file",
    ] {
        assert!(validate_image_ref(bad).is_err(), "{bad:?}");
    }
    for good in [
        "[::1]:5000/team/app:1",
        "registry.test:5000/team/api:RC-2",
        "alpine",
        &format!("web@{}", id()),
    ] {
        validate_image_ref(good).unwrap();
    }
    for bad in [
        json!({}),
        json!({"matches":[]}),
        json!({"Metadata":{"ImageID":id()},"Results":[{"Class":"secret","Target":"a"}]}),
        json!({"source":{"target":{"imageID":id()}},"matches":[{}]}),
    ] {
        assert!(report::parse(&bad.to_string()).is_err());
    }
}

fn trivy_findings() -> Vec<VulnerabilityFinding> {
    let raw = json!({"SchemaVersion":2,"ArtifactType":"container_image","Metadata":{"ImageID":id()},
        "Results":[{"Target":"app (alpine 3.20)","Class":"os-pkgs","Type":"alpine","Vulnerabilities":[
            {"VulnerabilityID":"CVE-2025-0001","PkgName":"example","InstalledVersion":"1","FixedVersion":"2","Severity":"CRITICAL","Title":"Example","PrimaryURL":"https://example.org"},
            {"VulnerabilityID":"CVE-2025-0002","PkgName":"example","InstalledVersion":"1","Severity":"HIGH","FixedVersion":""}]},
            {"Class":"lang-pkgs","Target":"package-lock.json","Vulnerabilities":[
            {"VulnerabilityID":"GHSA-123","PkgName":"tool","InstalledVersion":"0","Severity":"MEDIUM"}]}]});
    report::parse(&raw.to_string()).unwrap().findings
}

#[test]
fn trivy_targets_and_fixes() {
    let findings = trivy_findings();
    assert_eq!(findings.len(), 3);
    assert_eq!(findings[0].severity, Critical);
    assert_eq!(findings[0].fixed_version.as_deref(), Some("2"));
    assert_eq!(findings[1].fixed_version, None);
    assert_eq!(findings[2].target.as_deref(), Some("package-lock.json"));
    let c = counts(&findings, true);
    assert_eq!((c.critical, c.high, c.medium), (1, 0, 0));
}

#[test]
fn grype_versions_and_locations() {
    let raw = json!({"source":{"type":"image","target":{"imageID":id()}},"matches":[
        {"artifact":{"name":"example","version":"1","locations":[{"path":"/lib/example"}]},
        "vulnerability":{"id":"CVE-2025-0003","severity":"Low","description":"Example","dataSource":"https://example.org",
        "fix":{"state":"fixed","versions":["2","3"]}}},
        {"artifact":{"name":"tool","version":"1"},"vulnerability":{"id":"GHSA-001","severity":"Unknown","fix":{"state":"unknown","versions":[]}}}]});
    let doc = report::parse(&raw.to_string()).unwrap();
    assert_eq!(doc.scanner, "grype");
    let f = &doc.findings[0];
    assert_eq!(f.target.as_deref(), Some("/lib/example"));
    assert_eq!(f.fixed_version.as_deref(), Some("2, 3"));
    assert_eq!(doc.findings[1].fixed_version, None);
    let c = counts(&doc.findings, false);
    assert_eq!((c.low, c.unknown), (1, 1));
}

#[test]
fn inclusive_limits_and_unfixed() {
    let mut p = SecurityPolicy {
        environment_id: "dev".into(),
        safe_pull_enabled: true,
        block_severity: "critical".into(),
        max_critical: 0,
        max_high: None,
        preferred_scanner: "auto".into(),
        ignore_unfixed: false,
        updated_at: db::now(),
    };
    let findings = trivy_findings();
    assert!(evaluate_policy(&p, &[]));
    assert!(!evaluate_policy(&p, &findings));
    p.max_critical = 1;
    assert!(evaluate_policy(&p, &findings));
    p.block_severity = "high".into();
    assert!(!evaluate_policy(&p, &findings));
    p.max_high = Some(1);
    assert!(evaluate_policy(&p, &findings));
    p.max_high = Some(0);
    assert!(!evaluate_policy(&p, &findings));
    p.ignore_unfixed = true;
    assert!(evaluate_policy(&p, &findings));
    p.max_critical = 0;
    assert!(!evaluate_policy(&p, &findings));
}

#[test]
fn chooses_scanner_and_builds_quoted_commands() {
    assert_eq!(
        choose_active_scanner("auto", true, true, true).as_deref(),
        Some("trivy")
    );
    assert_eq!(
        choose_active_scanner("auto", false, true, true).as_deref(),
        Some("grype")
    );
    assert_eq!(
        choose_active_scanner("auto", false, false, true).as_deref(),
        Some("docker-trivy")
    );
    assert_eq!(choose_active_scanner("grype", true, false, true), None);
    assert_eq!(
        choose_active_scanner("trivy", false, true, true).as_deref(),
        Some("docker-trivy")
    );

    let trivy = build_scan_command("trivy", "nginx:1.27", true, None, None);
    assert_eq!(trivy, "trivy image --format json --quiet --ignore-unfixed 'nginx:1.27'");
    let grype = build_scan_command("grype", "nginx:1.27", false, None, None);
    assert_eq!(grype, "grype 'nginx:1.27' -o json");
    let fixed = build_scan_command("grype", "nginx:1.27", true, None, None);
    assert_eq!(fixed, "grype 'nginx:1.27' -o json --only-fixed");
    let docker = build_scan_command(
        "docker-trivy",
        "nginx:1.27",
        false,
        Some("/tmp/docker.sock"),
        Some("clover-trivy-test"),
    );
    assert!(docker.contains("--name 'clover-trivy-test'"));
    assert!(docker.contains("'/tmp/docker.sock':/var/run/docker.sock"));
    assert!(docker.contains("-v clover-trivy-cache:/root/.cache aquasec/trivy:latest"));
    assert!(docker.contains("aquasec/trivy:latest image --format json --quiet 'nginx:1.27'"));
}
