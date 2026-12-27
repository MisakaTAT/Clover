use crate::{
    AppError, AppResult,
    features::{
        activity,
        cleanup::CleanupResult,
        images::{
            self,
            types::{ImageUpdateCheckResult, ImageUpdateStatus},
        },
    },
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub(super) struct Report {
    pub status: &'static str,
    pub output: String,
    pub detail: String,
    failure_summary: String,
}

impl Report {
    pub fn failed(err: AppError) -> Self {
        Self {
            status: "error",
            output: err.code.clone(),
            detail: err.code.clone(),
            failure_summary: err.code,
        }
    }

    pub fn cleanup(deleted: u64) -> Self {
        let output = json!({"kind":"activity_cleanup", "deleted":deleted}).to_string();
        Self {
            status: "ok",
            detail: output.clone(),
            output,
            failure_summary: String::new(),
        }
    }

    pub fn git(total: usize, deployed: usize, errors: Vec<(String, String)>) -> Self {
        let failed = errors.len();
        let status = activity::batch_status(total - failed, failed, 0);
        let summary = json!({ "kind": "git_sync", "total": total, "failed": failed, "deployed": deployed });
        Self::batch(status, summary, errors, &[])
    }

    pub fn prune(steps: [(&str, AppResult<CleanupResult>); 4]) -> Self {
        let mut done = BTreeMap::new();
        let mut errors = Vec::new();
        for (name, result) in steps {
            match result {
                Ok(result) => {
                    done.insert(name, result);
                }
                Err(error) => errors.push((name.to_owned(), error.code)),
            }
        }
        let status = activity::batch_status(done.len(), errors.len(), 0);
        let summary = json!({
            "kind": "docker_prune",
            "total": done.len() + errors.len(),
            "failed": errors.len(),
            "done": done,
        });
        Self::batch(status, summary, errors, &[])
    }

    pub fn images(rows: Vec<ImageUpdateCheckResult>, total: usize) -> (Self, Vec<String>) {
        let counts = images::check_summary(&rows, total);
        let mut summary = json!(counts);
        summary["kind"] = json!("image_update_check");
        let mut updates = Vec::new();
        let mut errors = Vec::new();
        for row in rows {
            match row.status {
                ImageUpdateStatus::UpdateAvailable => updates.push(row.image),
                ImageUpdateStatus::Error => {
                    let code = row.error.unwrap_or_else(|| "unknown".into());
                    // A malformed image reference can contain a credential-bearing URL.
                    let name = if code == "image.invalid_reference" {
                        String::new()
                    } else {
                        row.image
                    };
                    errors.push((name, code));
                }
                _ => {}
            }
        }
        // Concurrent checks finish in arbitrary order. Keep the report and notification key stable.
        updates.sort();
        errors.sort();
        (Self::batch(counts.status, summary, errors, &updates), updates)
    }

    fn batch(status: &'static str, mut summary: Value, errors: Vec<(String, String)>, updates: &[String]) -> Self {
        let mut reasons = BTreeMap::new();
        for (_, code) in &errors {
            *reasons.entry(code).or_insert(0usize) += 1;
        }
        let failure_summary = if errors.is_empty() {
            String::new()
        } else {
            let codes = reasons
                .iter()
                .map(|(code, n)| format!("{code} × {n}"))
                .collect::<Vec<_>>();
            format!("{} of {} failed · {}", errors.len(), summary["total"], codes.join(", "))
        };
        // The activity log gets counts and stable error codes only, never registry or Git error details.
        let mut audit = summary.clone();
        if !reasons.is_empty() {
            audit["errors"] = json!(reasons);
        }
        // Fit complete entries in the existing output limit. Keep failures ahead of available updates.
        summary["errors"] = json!([]);
        summary["available"] = json!([]);
        summary["omitted"] = json!(errors.len() + updates.len());
        let mut remaining = 4096usize.saturating_sub(summary.to_string().len());
        let mut omitted = 0;
        for (field, item) in errors
            .iter()
            .map(|e| ("errors", json!(e)))
            .chain(updates.iter().map(|u| ("available", json!(u))))
        {
            let size = item.to_string().len() + 1;
            if size <= remaining {
                summary[field].as_array_mut().unwrap().push(item);
                remaining -= size;
            } else {
                omitted += 1;
            }
        }
        summary["omitted"] = json!(omitted);
        Self {
            status,
            output: summary.to_string(),
            detail: audit.to_string(),
            failure_summary,
        }
    }

    pub fn alert(&self) -> Option<(&'static str, &'static str, &str)> {
        match self.status {
            "partial" => Some(("Scheduled job partially succeeded", "warning", &self.failure_summary)),
            "error" => Some(("Scheduled job failed", "error", &self.failure_summary)),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_report_keeps_updates_and_failures_without_persisting_raw_errors() {
        let row = |name: &str, status, code: Option<&str>| ImageUpdateCheckResult {
            image: name.into(),
            local_digest: None,
            remote_digest: None,
            status,
            checked_at: String::new(),
            error: code.map(String::from),
            error_detail: Some("private detail".into()),
        };
        let rows = vec![
            row("web", ImageUpdateStatus::UpdateAvailable, None),
            row("private URL", ImageUpdateStatus::Error, Some("image.invalid_reference")),
            row("db", ImageUpdateStatus::Error, Some("docker.request_failed")),
        ];
        let (report, updates) = Report::images(rows, 4);
        assert_eq!(report.status, "partial");
        assert_eq!(report.alert().unwrap().1, "warning");
        assert!(!report.output.contains("private"));
        assert!(!report.detail.contains("private"));
        let data: Value = serde_json::from_str(&report.output).unwrap();
        assert_eq!(data["available"], json!(["web"]));
        assert_eq!(updates, ["web"]);
        assert_eq!(data["failed"], 2);
        assert_eq!(data["skipped"], 1);
        assert_eq!(data["errors"][1], json!(["db", "docker.request_failed"]));
        let (skipped, _) = Report::images(vec![row("local", ImageUpdateStatus::Unknown, None)], 1);
        assert_eq!(skipped.status, "skipped");
        assert!(skipped.alert().is_none());
    }

    #[test]
    fn large_failure_reports_keep_totals_and_complete_entries() {
        let errors = vec![("stack".repeat(20), "stack.not_found".into()); 200];
        let report = Report::git(errors.len(), 0, errors);
        assert_eq!(report.status, "error");
        assert_eq!(report.alert().unwrap().1, "error");
        assert!(report.output.len() <= 4096);
        let data: Value = serde_json::from_str(&report.output).unwrap();
        assert_eq!(data["failed"], 200);
        assert_eq!(data["omitted"], 200 - data["errors"].as_array().unwrap().len());
    }
}
