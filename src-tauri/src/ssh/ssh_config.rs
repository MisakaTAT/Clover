use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::AppResult;

#[derive(Debug, Clone, Serialize, Deserialize, Type, Default, PartialEq, Eq)]
pub struct SshConfigHost {
    pub alias: String,
    pub hostname: Option<String>,
    pub port: Option<u16>,
    pub user: Option<String>,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
}

pub(super) fn expand_home(path: &str) -> String {
    if (path == "~" || path.starts_with("~/"))
        && let Some(home) = dirs::home_dir()
    {
        return home
            .join(path[1..].trim_start_matches('/'))
            .to_string_lossy()
            .into_owned();
    }
    path.to_owned()
}

pub async fn list_ssh_config_hosts() -> AppResult<Vec<SshConfigHost>> {
    let Some(home) = dirs::home_dir() else {
        return Ok(vec![]);
    };
    match tokio::fs::read_to_string(home.join(".ssh/config")).await {
        Ok(content) => Ok(parse_ssh_config(&content)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.into()),
    }
}

fn directive(line: &str) -> Option<(&str, &str)> {
    let mut quoted = false;
    let line = line
        .split(|ch| {
            if ch == '"' {
                quoted = !quoted;
            }
            ch == '#' && !quoted
        })
        .next()?
        .trim();
    if line.is_empty() {
        return None;
    }
    let (key, rest) = line.split_at(line.find(|c: char| c.is_whitespace() || c == '=').unwrap_or(line.len()));
    let rest = rest.trim_start();
    let value = rest.strip_prefix('=').unwrap_or(rest).trim();
    Some((
        key,
        value
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .unwrap_or(value),
    ))
}

/// Import literal aliases in file order. Like OpenSSH, the first value of each option wins.
pub fn parse_ssh_config(content: &str) -> Vec<SshConfigHost> {
    let mut hosts = Vec::new();
    let mut indices = HashMap::new();
    let mut active = Vec::new();
    for (key, value) in content.lines().filter_map(directive) {
        let key = key.to_ascii_lowercase();
        if key == "host" || key == "match" {
            active.clear();
            if key == "host" {
                for alias in value.split_whitespace().map(|a| a.trim_matches('"')) {
                    if alias.is_empty() || alias.contains(['*', '?', '!']) {
                        continue;
                    }
                    let index = indices.entry(alias.to_ascii_lowercase()).or_insert_with(|| {
                        hosts.push(SshConfigHost {
                            alias: alias.into(),
                            ..Default::default()
                        });
                        hosts.len() - 1
                    });
                    active.push(*index);
                }
            }
            continue;
        }
        if value.is_empty() {
            continue;
        }
        for &index in &active {
            let host = &mut hosts[index];
            match key.as_str() {
                "hostname" => {
                    host.hostname.get_or_insert_with(|| value.into());
                }
                "user" => {
                    host.user.get_or_insert_with(|| value.into());
                }
                "port" if host.port.is_none() => host.port = value.parse().ok().filter(|p| *p != 0),
                "identityfile" => {
                    host.identity_file.get_or_insert_with(|| expand_home(value));
                }
                "proxyjump" => {
                    host.proxy_jump.get_or_insert_with(|| value.into());
                }
                _ => {}
            }
        }
    }
    for host in &mut hosts {
        host.proxy_jump = host.proxy_jump.take().filter(|v| !v.eq_ignore_ascii_case("none"));
        host.identity_file = host.identity_file.take().filter(|v| !v.eq_ignore_ascii_case("none"));
    }
    hosts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aliases_merge_and_keep_first_values() {
        let hosts = parse_ssh_config(
            r#"
          # only explicit hosts
          Host * server? !skip
            Port 1
          hOSt = dev staging !omit *.internal
            HOSTNAME = example.com # comment
            Port=2222
            IdentityFile "~/.ssh/my #key" # path
            ProxyJump = bob@gw:22,[::1]:2222
          Host DEV
            User alice
            Port 2200
          Match all
            User ignored
          Host next
            Port 99999
            ProxyJump none
        "#,
        );
        assert_eq!(hosts.len(), 3);
        let dev = &hosts[0];
        assert_eq!(dev.alias, "dev");
        assert_eq!(dev.user.as_deref(), Some("alice"));
        assert_eq!(dev.hostname.as_deref(), Some("example.com"));
        assert_eq!(dev.port, Some(2222));
        assert_eq!(
            dev.identity_file.as_deref(),
            Some(dirs::home_dir().unwrap().join(".ssh/my #key").to_str().unwrap())
        );
        assert_eq!(dev.proxy_jump.as_deref(), Some("bob@gw:22,[::1]:2222"));
        assert_eq!(hosts[1].alias, "staging");
        assert_eq!(hosts[1].port, dev.port);
        assert!(hosts[1].user.is_none());
        assert_eq!(
            hosts[2],
            SshConfigHost {
                alias: "next".into(),
                ..Default::default()
            }
        );
    }
}
