use super::invalid;
use crate::{AppError, AppResult};

pub(super) const HUB: &str = "registry-1.docker.io";

#[derive(Clone)]
pub(super) struct Address {
    pub host: String,
    pub display: String,
    pub origin: String,
}

impl Address {
    pub fn hub() -> Self {
        Self {
            host: HUB.into(),
            display: HUB.into(),
            origin: format!("https://{HUB}"),
        }
    }

    pub fn parse(raw: &str) -> AppResult<Self> {
        let raw = raw.trim().trim_end_matches('/').to_ascii_lowercase();
        let (scheme, authority) = raw.split_once("://").unwrap_or(("", &raw));
        let authority = authority
            .strip_suffix("/v1")
            .or_else(|| authority.strip_suffix("/v2"))
            .unwrap_or(authority);
        if !matches!(scheme, "" | "https" | "http")
            || authority.is_empty()
            || !authority
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b))
            || authority.ends_with(':')
        {
            return Err(invalid());
        }
        let url = reqwest::Url::parse(&format!("https://{authority}")).map_err(|_| invalid())?;
        if url.host_str().is_none_or(|name| {
            name.split('.')
                .any(|label| label.is_empty() || label.starts_with('-') || label.ends_with('-'))
        }) {
            return Err(invalid());
        }
        let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
        let host = match authority {
            "docker.io" | "index.docker.io" | HUB => HUB,
            _ => authority,
        };
        let protocol = match scheme {
            "" if local => "http",
            "" => "https",
            other => other,
        };
        if host == HUB && protocol != "https" {
            return Err(invalid());
        }
        let display = if scheme.is_empty() {
            authority.into()
        } else {
            format!("{scheme}://{authority}")
        };
        Ok(Self {
            host: host.into(),
            display,
            origin: format!("{protocol}://{host}"),
        })
    }
}

pub(crate) struct ImageReference {
    pub host: String,
    pub repo: String,
    pub tag: String,
    pub name: String,
}

impl ImageReference {
    pub fn split_tag(raw: &str) -> (&str, &str) {
        raw.rsplit_once(':')
            .filter(|(_, tag)| !tag.contains('/'))
            .unwrap_or((raw, "latest"))
    }

    pub fn parse(raw: &str) -> AppResult<Self> {
        let invalid = || AppError::validation("image.invalid_reference");
        let raw = raw.trim();
        let (raw, digest) = raw.split_once('@').map_or((raw, None), |(name, d)| (name, Some(d)));
        let (name, tag) = Self::split_tag(raw);
        let (host, repo) = match name.split_once('/') {
            Some((host, repo)) if host.contains(['.', ':']) || host == "localhost" => {
                (Address::parse(host).map_err(|_| invalid())?.host, repo)
            }
            _ => (HUB.into(), name),
        };
        let valid_tag = !tag.is_empty()
            && tag.len() <= 128
            && !tag.starts_with(['.', '-'])
            && tag.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
        if !valid_tag
            || repo.split('/').any(|part| {
                part.is_empty()
                    || part.starts_with(['.', '_', '-'])
                    || part.ends_with(['.', '_', '-'])
                    || !part
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
            })
        {
            return Err(invalid());
        }
        if let Some(digest) = digest
            && !digest.split_once(':').is_some_and(|(algo, hash)| {
                !algo.is_empty()
                    && !hash.is_empty()
                    && algo.bytes().all(|b| b.is_ascii_alphanumeric())
                    && hash.bytes().all(|b| b.is_ascii_hexdigit())
            })
        {
            return Err(invalid());
        }
        let repo = if host == HUB && !repo.contains('/') {
            format!("library/{repo}")
        } else {
            repo.into()
        };
        Ok(Self {
            host,
            repo,
            name: name.into(),
            tag: digest.unwrap_or(tag).into(),
        })
    }
}
