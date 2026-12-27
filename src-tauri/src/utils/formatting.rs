use chrono::{DateTime, Local, TimeDelta, Utc};

const KB: f64 = 1024.0;
const MB: f64 = KB * 1024.0;
const GB: f64 = MB * 1024.0;
const TB: f64 = GB * 1024.0;
pub const MISSING_VALUE: &str = "—";

pub fn missing_string(value: Option<String>) -> String {
    value
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| MISSING_VALUE.into())
}

pub fn format_optional_i64(value: Option<i64>) -> String {
    value
        .map(|value| value.to_string())
        .unwrap_or_else(|| MISSING_VALUE.into())
}

pub fn format_optional_bytes_i64(value: Option<i64>) -> String {
    value.map(format_bytes_i64).unwrap_or_else(|| MISSING_VALUE.into())
}

pub fn format_bytes_u64(bytes: u64) -> String {
    format_bytes(bytes as f64)
}

pub fn format_bytes_i64(bytes: i64) -> String {
    if bytes <= 0 {
        return "0 B".to_string();
    }
    format_bytes(bytes as f64)
}

fn format_bytes(bytes: f64) -> String {
    if !bytes.is_finite() || bytes <= 0.0 {
        return "0 B".to_string();
    }
    if bytes >= TB {
        return format!("{:.2} TiB", bytes / TB);
    }
    if bytes >= GB {
        return format!("{:.2} GiB", bytes / GB);
    }
    if bytes >= MB {
        return format!("{:.2} MiB", bytes / MB);
    }
    if bytes >= KB {
        return format!("{:.2} KiB", bytes / KB);
    }
    format!("{:.0} B", bytes)
}

fn unix_time(ts: i64) -> Option<DateTime<Utc>> {
    if ts <= 0 { None } else { DateTime::from_timestamp(ts, 0) }
}

fn format_local_time(ts: i64, format: &str) -> String {
    match unix_time(ts) {
        Some(dt) => dt.with_timezone(&Local).format(format).to_string(),
        None => MISSING_VALUE.into(),
    }
}

pub fn format_unix_seconds(ts: i64) -> String {
    format_local_time(ts, "%Y/%m/%d %H:%M:%S")
}

pub fn format_unix_seconds_time(ts: i64) -> String {
    format_local_time(ts, "%H:%M:%S")
}

pub fn format_time_ago_from_unix(ts: i64) -> String {
    match unix_time(ts) {
        Some(dt) => format_relative_time(Utc::now().signed_duration_since(dt)),
        None => MISSING_VALUE.into(),
    }
}

pub fn format_datetime_string(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return MISSING_VALUE.to_string();
    }
    match DateTime::parse_from_rfc3339(trimmed) {
        Ok(dt) => dt.with_timezone(&Local).format("%Y/%m/%d %H:%M:%S").to_string(),
        Err(_) => trimmed.to_string(),
    }
}

pub fn format_time_ago_from_datetime_string(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return MISSING_VALUE.to_string();
    }
    let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) else {
        return trimmed.to_string();
    };
    format_relative_time(Utc::now().signed_duration_since(dt))
}

fn format_relative_time(diff: TimeDelta) -> String {
    if diff.num_seconds() < 60 {
        return "just now".to_string();
    }
    let mins = diff.num_minutes();
    if mins < 60 {
        return format!("{mins} minutes ago");
    }
    let hours = diff.num_hours();
    if hours < 24 {
        return format!("{hours} hours ago");
    }
    let days = diff.num_days();
    if days < 30 {
        return format!("{days} days ago");
    }
    if days < 365 {
        return format!("{} months ago", days / 30);
    }
    format!("{} years ago", days / 365)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamp_formats_keep_their_own_fallbacks() {
        assert_eq!(format_unix_seconds(0), MISSING_VALUE);
        assert_eq!(format_unix_seconds_time(i64::MAX), MISSING_VALUE);
        assert_eq!(format_time_ago_from_unix(-1), MISSING_VALUE);
        assert_eq!(format_time_ago_from_datetime_string("  invalid  "), "invalid");
        assert_eq!(format_datetime_string("  "), MISSING_VALUE);
        assert_eq!(
            format_datetime_string("1970-01-01T01:00:01+01:00"),
            format_unix_seconds(1)
        );
    }

    #[test]
    fn relative_time_thresholds() {
        assert_eq!(format_relative_time(TimeDelta::seconds(-1)), "just now");
        assert_eq!(format_relative_time(TimeDelta::days(29)), "29 days ago");
        assert_eq!(format_relative_time(TimeDelta::days(364)), "12 months ago");
        assert_eq!(format_relative_time(TimeDelta::days(730)), "2 years ago");
    }
}
