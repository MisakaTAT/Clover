use crate::{
    AppError, AppResult,
    features::stacks::types::{StackConfigIssue, StackConfigValidation, StackEnvVar},
};
use serde_yaml::Value;
use std::collections::{BTreeSet, HashSet};

pub(crate) fn validate_name(name: &str) -> AppResult<()> {
    if !name.starts_with(|c: char| c.is_ascii_alphanumeric())
        || !name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_'))
    {
        return Err(AppError::validation("stack.name_invalid"));
    }
    Ok(())
}

pub(super) fn validate_file(file: &str) -> AppResult<()> {
    if file.starts_with(['-', '.'])
        || file.is_empty()
        || file.contains("..")
        || !file
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(AppError::validation("stack.compose_file_invalid"));
    }
    Ok(())
}

pub(crate) fn default_root(home: &str) -> String {
    format!("{}/clover/stacks", home.replace('\\', "/").trim_end_matches('/'))
}

pub(super) fn working_dir(home: &str, custom: Option<&str>, name: &str) -> AppResult<String> {
    let invalid = || AppError::validation("stack.working_dir_invalid");
    let home = home.replace('\\', "/");
    let home = home.trim_end_matches('/');
    let dir = match custom {
        None => format!("{}/{name}", default_root(home)),
        Some(path) if path.starts_with("~/") => format!("{home}/{}", &path[2..]),
        Some(path) => path.replace('\\', "/"),
    };
    let dir = dir.trim_end_matches('/');
    let absolute = dir.starts_with('/') || (cfg!(windows) && dir.as_bytes().get(1..3) == Some(b":/"));
    if !absolute
        || dir.starts_with("//")
        || (cfg!(windows) && !dir.starts_with('/') && !dir.starts_with(|c: char| c.is_ascii_alphabetic()))
        || dir.chars().any(char::is_control)
        || dir.split('/').skip(1).any(|part| matches!(part, "" | "." | ".."))
        || home == dir
        || home.starts_with(&format!("{dir}/"))
    {
        return Err(invalid());
    }
    Ok(dir.to_string())
}

pub(super) fn service_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

pub(super) fn services(yaml: &str) -> AppResult<Vec<String>> {
    let invalid = || AppError::validation("stack.compose_yaml_invalid");
    let mut root: Value = serde_yaml::from_str(yaml).map_err(|e| invalid().with_source(e))?;
    root.apply_merge().map_err(|e| invalid().with_source(e))?;
    let mapping = root
        .get("services")
        .and_then(Value::as_mapping)
        .filter(|m| !m.is_empty())
        .ok_or_else(invalid)?;
    mapping
        .iter()
        .map(|(key, value)| {
            key.as_str()
                .filter(|s| service_name(s) && value.is_mapping())
                .map(str::to_owned)
                .ok_or_else(invalid)
        })
        .collect()
}

pub(super) fn validate_env(vars: &[StackEnvVar]) -> AppResult<()> {
    let mut keys = HashSet::with_capacity(vars.len());
    if vars.iter().any(|var| !keys.insert(&var.key)) {
        return Err(AppError::validation("stack.env_invalid"));
    }
    validate_env_values(vars.iter().map(|v| (&v.key, &v.value)))
}

pub(crate) fn secret_keys_json(vars: &[StackEnvVar]) -> String {
    let mut keys: Vec<&str> = vars.iter().filter(|v| v.secret).map(|v| v.key.as_str()).collect();
    keys.sort_unstable();
    keys.dedup();
    serde_json::to_string(&keys).unwrap_or_else(|_| "[]".into())
}

pub(crate) fn apply_secret_flags(vars: &mut [StackEnvVar], secret_keys_json: Option<&str>) {
    if let Some(json) = secret_keys_json
        && let Ok(keys) = serde_json::from_str::<Vec<String>>(json)
    {
        let set: HashSet<String> = keys.into_iter().collect();
        for var in vars {
            var.secret = set.contains(&var.key);
        }
        return;
    }
    for var in vars {
        var.secret = is_sensitive_env_key(&var.key);
    }
}

fn is_sensitive_env_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    ["PASS", "SECRET", "TOKEN", "KEY", "AUTH", "CREDENTIAL", "PRIVATE", "DSN"]
        .iter()
        .any(|needle| upper.contains(needle))
}

pub(crate) fn extract_env_references(yaml: &str) -> (BTreeSet<String>, BTreeSet<String>) {
    let mut required = BTreeSet::new();
    let mut all = BTreeSet::new();
    let bytes = yaml.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'$' {
            i += 1;
            continue;
        }
        if i + 1 < bytes.len() && bytes[i + 1] == b'$' {
            i += 2;
            continue;
        }
        if i + 1 < bytes.len() && bytes[i + 1] == b'{' {
            let start = i + 2;
            let mut end = start;
            while end < bytes.len() && bytes[end] != b'}' && bytes[end] != b'\n' {
                end += 1;
            }
            if end < bytes.len() && bytes[end] == b'}' {
                let inner = &yaml[start..end];
                let mut name_end = 0;
                for (idx, ch) in inner.char_indices() {
                    if idx == 0 {
                        if !(ch.is_ascii_alphabetic() || ch == '_') {
                            break;
                        }
                    } else if !(ch.is_ascii_alphanumeric() || ch == '_') {
                        break;
                    }
                    name_end = idx + ch.len_utf8();
                }
                if name_end > 0 {
                    let name = &inner[..name_end];
                    let rest = &inner[name_end..];
                    let has_default = rest.starts_with(":-")
                        || rest.starts_with('-')
                        || rest.starts_with(":+")
                        || rest.starts_with('+');
                    all.insert(name.to_owned());
                    if !has_default {
                        required.insert(name.to_owned());
                    }
                }
                i = end + 1;
                continue;
            }
        } else if i + 1 < bytes.len() && (bytes[i + 1].is_ascii_alphabetic() || bytes[i + 1] == b'_') {
            let start = i + 1;
            let mut end = start + 1;
            while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'_') {
                end += 1;
            }
            let name = &yaml[start..end];
            all.insert(name.to_owned());
            required.insert(name.to_owned());
            i = end;
            continue;
        }
        i += 1;
    }
    (required, all)
}

pub(crate) fn validate_static(yaml: &str, vars: &[StackEnvVar]) -> StackConfigValidation {
    let mut issues = Vec::new();
    let mut services_list = Vec::new();
    let mut declared_networks = HashSet::new();
    let mut declared_volumes = HashSet::new();

    match serde_yaml::from_str::<Value>(yaml) {
        Err(err) => {
            issues.push(StackConfigIssue {
                severity: "error".into(),
                target: "compose".into(),
                code: "yaml_syntax".into(),
                message: err.to_string(),
                line: err.location().map(|loc| loc.line() as u32),
            });
        }
        Ok(mut root) => {
            if let Err(err) = root.apply_merge() {
                issues.push(StackConfigIssue {
                    severity: "error".into(),
                    target: "compose".into(),
                    code: "yaml_merge".into(),
                    message: err.to_string(),
                    line: err.location().map(|loc| loc.line() as u32),
                });
            }
            if let Some(nets) = root.get("networks").and_then(Value::as_mapping) {
                for (key, _) in nets {
                    if let Some(name) = key.as_str() {
                        declared_networks.insert(name.to_owned());
                    }
                }
            }
            if let Some(vols) = root.get("volumes").and_then(Value::as_mapping) {
                for (key, _) in vols {
                    if let Some(name) = key.as_str() {
                        declared_volumes.insert(name.to_owned());
                    }
                }
            }
            match root.get("services").and_then(Value::as_mapping) {
                None => {
                    issues.push(StackConfigIssue {
                        severity: "error".into(),
                        target: "compose".into(),
                        code: "services_missing".into(),
                        message: "Missing top-level 'services' mapping".into(),
                        line: None,
                    });
                }
                Some(services_map) if services_map.is_empty() => {
                    issues.push(StackConfigIssue {
                        severity: "error".into(),
                        target: "compose".into(),
                        code: "services_empty".into(),
                        message: "At least one service is required".into(),
                        line: None,
                    });
                }
                Some(services_map) => {
                    for (key, value) in services_map {
                        let Some(name) = key.as_str() else {
                            issues.push(StackConfigIssue {
                                severity: "error".into(),
                                target: "compose".into(),
                                code: "service_invalid".into(),
                                message: "Service name must be a string".into(),
                                line: None,
                            });
                            continue;
                        };
                        if !service_name(name) || !value.is_mapping() {
                            issues.push(StackConfigIssue {
                                severity: "error".into(),
                                target: "compose".into(),
                                code: "service_invalid".into(),
                                message: format!("Invalid service definition: {name}"),
                                line: None,
                            });
                            continue;
                        }
                        services_list.push(name.to_owned());
                        if let Some(nets) = value.get("networks") {
                            let names: Vec<&str> = match nets {
                                Value::Sequence(seq) => seq.iter().filter_map(Value::as_str).collect(),
                                Value::Mapping(map) => map.keys().filter_map(Value::as_str).collect(),
                                _ => vec![],
                            };
                            for net in names {
                                if !matches!(net, "default" | "bridge" | "host" | "none")
                                    && !declared_networks.contains(net)
                                {
                                    issues.push(StackConfigIssue {
                                        severity: "warning".into(),
                                        target: "compose".into(),
                                        code: "undeclared_network".into(),
                                        message: format!("Service '{name}' references undeclared network '{net}'"),
                                        line: None,
                                    });
                                }
                            }
                        }
                        if let Some(Value::Sequence(vols)) = value.get("volumes") {
                            for vol in vols {
                                let source = match vol {
                                    Value::String(s) => s.split_once(':').map(|(src, _)| src),
                                    Value::Mapping(m) => {
                                        let kind = m.get("type").and_then(Value::as_str).unwrap_or("volume");
                                        if kind == "volume" {
                                            m.get("source").and_then(Value::as_str)
                                        } else {
                                            None
                                        }
                                    }
                                    _ => None,
                                };
                                if let Some(src) = source
                                    && !src.is_empty()
                                    && !src.starts_with(['/', '.', '~', '$'])
                                    && !src.contains(['/', '\\'])
                                    && !declared_volumes.contains(src)
                                {
                                    issues.push(StackConfigIssue {
                                        severity: "warning".into(),
                                        target: "compose".into(),
                                        code: "undeclared_volume".into(),
                                        message: format!("Service '{name}' references undeclared volume '{src}'"),
                                        line: None,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut seen_keys = HashSet::with_capacity(vars.len());
    for var in vars {
        if !seen_keys.insert(var.key.as_str()) {
            issues.push(StackConfigIssue {
                severity: "error".into(),
                target: "env".into(),
                code: "duplicate_env_key".into(),
                message: format!("Duplicate environment variable '{}'", var.key),
                line: None,
            });
        }
        if !is_valid_env_key(&var.key) {
            issues.push(StackConfigIssue {
                severity: "error".into(),
                target: "env".into(),
                code: "invalid_env_key".into(),
                message: format!("Invalid environment variable name '{}'", var.key),
                line: None,
            });
        }
        if var
            .value
            .chars()
            .any(|c| c == '\n' || c == '\r' || (c.is_control() && c != '\t'))
        {
            issues.push(StackConfigIssue {
                severity: "error".into(),
                target: "env".into(),
                code: "invalid_env_value".into(),
                message: format!("Invalid control character in '{}'", var.key),
                line: None,
            });
        }
    }

    let (required_refs, all_refs) = extract_env_references(yaml);
    let defined: HashSet<&str> = vars.iter().map(|v| v.key.as_str()).collect();
    let undefined_vars: Vec<String> = required_refs
        .into_iter()
        .filter(|name| !defined.contains(name.as_str()))
        .collect();
    let unused_vars: Vec<String> = vars
        .iter()
        .map(|v| &v.key)
        .filter(|key| !all_refs.contains(key.as_str()))
        .cloned()
        .collect();

    let valid = !issues.iter().any(|issue| issue.severity == "error");
    StackConfigValidation {
        valid,
        services: services_list,
        undefined_vars,
        unused_vars,
        issues,
    }
}

pub(crate) fn env_file(vars: &[StackEnvVar]) -> String {
    let mut lines: Vec<_> = vars
        .iter()
        .map(|var| format!("{}={}", var.key, quote_env_value(&var.value)))
        .collect();
    lines.sort_unstable();
    lines.join("\n")
}

// Do not expand references against the local process environment when importing a remote file.
pub(crate) fn parse_env(text: &str) -> AppResult<Vec<StackEnvVar>> {
    let mut vars = Vec::new();
    for line in text.trim_start_matches('\u{feff}').lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        let (key, raw) = line
            .split_once('=')
            .ok_or_else(|| AppError::validation("stack.env_invalid"))?;
        let value = parse_value(raw.trim())?;
        vars.push(StackEnvVar {
            key: key.trim().into(),
            value,
            secret: true,
        });
    }
    Ok(vars)
}

fn parse_value(raw: &str) -> AppResult<String> {
    let invalid = || AppError::validation("stack.env_invalid");
    let Some(quote @ ('\'' | '"')) = raw.chars().next() else {
        let end = raw
            .match_indices('#')
            .find(|(i, _)| raw[..*i].ends_with(char::is_whitespace))
            .map_or(raw.len(), |(i, _)| i);
        return Ok(raw[..end].trim_end().replace("$$", "$"));
    };
    let mut chars = raw[1..].chars();
    let mut value = String::new();
    while let Some(c) = chars.next() {
        if c == quote {
            let rest = chars.as_str().trim_start();
            if !rest.is_empty() && !rest.starts_with('#') {
                return Err(invalid());
            }
            return Ok(if quote == '"' { value.replace("$$", "$") } else { value });
        }
        if c != '\\' {
            value.push(c);
            continue;
        }
        let next = chars.next().ok_or_else(invalid)?;
        match next {
            c if c == quote => value.push(c),
            '\\' if quote == '"' => value.push('\\'),
            't' if quote == '"' => value.push('\t'),
            'r' | 'n' if quote == '"' => return Err(invalid()),
            c => {
                value.push('\\');
                value.push(c);
            }
        }
    }
    Err(invalid())
}

fn is_valid_env_key(key: &str) -> bool {
    let mut chars = key.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphabetic() || first == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// 变量值会写进 .env，换行会被当成新的配置项
pub(crate) fn validate_env_values<'a>(env_values: impl IntoIterator<Item = (&'a String, &'a String)>) -> AppResult<()> {
    for (key, value) in env_values {
        if !is_valid_env_key(key) {
            return Err(AppError::validation("appstore.env_key_invalid").param("key", key));
        }
        if let Some(bad) = value
            .chars()
            .find(|c| *c == '\n' || *c == '\r' || (c.is_control() && *c != '\t'))
        {
            return Err(AppError::validation("appstore.env_value_invalid")
                .param("key", key)
                .with_detail(format!("U+{:04X}", bad as u32)));
        }
    }
    Ok(())
}

/// .env 只支持单行 KEY=VALUE；`$` 会被 compose 当作插值，`$$` 才是字面量
fn quote_env_value(value: &str) -> String {
    let escaped = value.replace('$', "$$");
    let needs_quotes = escaped.is_empty()
        || escaped
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '#' | '\\' | '`'));
    if !needs_quotes {
        return escaped;
    }
    format!("\"{}\"", escaped.replace('\\', r"\\").replace('"', "\\\""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect()
    }

    #[test]
    fn rejects_newlines_in_env_values() {
        let values = env(&[("PORT", "8080\n    privileged: true")]);
        let error = validate_env_values(&values).expect_err("值里的换行必须被拒绝");
        assert_eq!(error.code, "appstore.env_value_invalid");
    }

    #[test]
    fn rejects_invalid_env_keys() {
        assert!(validate_env_values(&env(&[("1PORT", "80")])).is_err());
        assert!(validate_env_values(&env(&[("PORT-A", "80")])).is_err());
        assert!(validate_env_values(&env(&[("_PORT_A1", "80")])).is_ok());
    }

    #[test]
    fn quotes_env_values_that_need_it() {
        assert_eq!(quote_env_value("simple"), "simple");
        assert_eq!(quote_env_value("with space"), "\"with space\"");
        assert_eq!(quote_env_value("say \"hi\""), "\"say \\\"hi\\\"\"");
    }

    #[test]
    fn escapes_dollar_without_adding_quotes() {
        // $$ 才是 compose 里的字面量 $，值本身不含空白或元字符时无需加引号
        assert_eq!(quote_env_value("p@ss$word"), "p@ss$$word");
        assert_eq!(quote_env_value("a $b c"), "\"a $$b c\"");
    }

    #[test]
    fn builds_env_file_deterministically() {
        let values = parse_env("B_KEY=2\nA_KEY=1").unwrap();
        assert_eq!(env_file(&values), "A_KEY=1\nB_KEY=2");
    }
}
