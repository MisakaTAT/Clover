use crate::{AppError, AppResult, AppState, crypto, features::stacks::types::StackEnvVar};
use serde_yaml::Value;
use std::collections::HashMap;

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

pub(super) fn encode(ctx: &AppState, vars: &[StackEnvVar]) -> AppResult<String> {
    let values: HashMap<_, _> = vars.iter().map(|v| (v.key.clone(), v.value.clone())).collect();
    if values.len() != vars.len() {
        return Err(AppError::validation("stack.env_invalid"));
    }
    validate_env_values(&values)?;
    crypto::encrypt_string(&ctx.secrets.master_key()?, &serde_json::to_string(vars)?)
}

pub(crate) fn decode(ctx: &AppState, encrypted: Option<&str>) -> AppResult<Vec<StackEnvVar>> {
    let Some(encrypted) = encrypted else {
        return Ok(vec![]);
    };
    let json = crypto::decrypt_string(&ctx.secrets.master_key()?, encrypted)?;
    Ok(serde_json::from_str(&json)?)
}

pub(super) fn env_file(vars: &[StackEnvVar]) -> String {
    build_env_file(&vars.iter().map(|v| (v.key.clone(), v.value.clone())).collect())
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
pub(crate) fn validate_env_values(env_values: &HashMap<String, String>) -> AppResult<()> {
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

/// 构建 .env 文件内容
fn build_env_file(env_values: &HashMap<String, String>) -> String {
    let mut lines: Vec<String> = env_values
        .iter()
        .map(|(key, value)| format!("{}={}", key, quote_env_value(value)))
        .collect();
    lines.sort();
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let values = env(&[("B_KEY", "2"), ("A_KEY", "1")]);
        assert_eq!(build_env_file(&values), "A_KEY=1\nB_KEY=2");
    }
}
