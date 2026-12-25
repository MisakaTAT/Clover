pub(crate) mod commands;

use crate::{AppError, AppResult, AppState, crypto, db};
use hyper_util::client::proxy::matcher::Matcher;
use reqwest::{ClientBuilder, NoProxy, Proxy, Url};
use serde::{Deserialize, Serialize};
use specta::Type;

const KEY: &str = "network_settings";

#[derive(Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode {
    System,
    Direct,
    Manual,
}

#[derive(Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct NetworkSettings {
    pub mode: ProxyMode,
    pub url: String,
    pub no_proxy: String,
    pub registries: bool,
    pub appstore: bool,
    pub username: Option<String>,
}

impl Default for NetworkSettings {
    fn default() -> Self {
        Self {
            mode: ProxyMode::System,
            url: String::new(),
            no_proxy: "localhost, 127.0.0.1, ::1, .local".into(),
            registries: true,
            appstore: false,
            username: None,
        }
    }
}

// Only NetworkSettings crosses IPC. The encrypted password stays in the database.
#[derive(Serialize, Deserialize, Default)]
struct StoredSettings {
    #[serde(flatten)]
    settings: NetworkSettings,
    password_enc: Option<String>,
}

async fn stored(ctx: &AppState) -> AppResult<StoredSettings> {
    Ok(db::kv::get(&ctx.db, KEY)
        .await?
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_default())
}

pub(super) async fn load(ctx: &AppState) -> AppResult<NetworkSettings> {
    Ok(stored(ctx).await?.settings)
}

enum ProxyPassword {
    Provided(String),
    Stored(String),
}

async fn prepare(
    ctx: &AppState,
    settings: &mut NetworkSettings,
    password: Option<String>,
) -> AppResult<(Url, Option<ProxyPassword>)> {
    settings.url = settings.url.trim().to_owned();
    let url = manual_url(&settings.url)?;
    let socks = url.scheme().starts_with("socks");
    if settings.appstore && settings.mode == ProxyMode::Manual && socks {
        return Err(AppError::validation("network_settings.git_proxy_unsupported"));
    }
    let Some(name) = settings.username.as_mut() else {
        return Ok((url, None));
    };
    *name = name.trim().to_owned();
    if name.is_empty() || name.contains(':') || name.chars().any(char::is_control) || name.len() > 255 {
        return Err(AppError::validation("network_settings.username_invalid"));
    }
    let secret = if let Some(value) = password.filter(|v| !v.is_empty()) {
        if value.chars().any(char::is_control) || (socks && value.len() > 255) {
            return Err(AppError::validation("network_settings.password_invalid"));
        }
        ProxyPassword::Provided(value)
    } else {
        let previous = stored(ctx).await?;
        let enc = previous
            .password_enc
            .filter(|_| previous.settings.url == settings.url && previous.settings.username == settings.username)
            .ok_or_else(|| AppError::validation("network_settings.password_required"))?;
        ProxyPassword::Stored(enc)
    };
    Ok((url, Some(secret)))
}

pub(super) async fn save(
    ctx: &AppState,
    mut settings: NetworkSettings,
    password: Option<String>,
) -> AppResult<NetworkSettings> {
    settings.no_proxy = settings.no_proxy.trim().to_owned();
    let password_enc = if settings.mode != ProxyMode::Manual
        && settings.username.is_none()
        && settings.url.trim().is_empty()
    {
        settings.url.clear();
        None
    } else {
        match prepare(ctx, &mut settings, password).await?.1 {
            Some(ProxyPassword::Provided(value)) => Some(crypto::encrypt_string(&ctx.secrets.master_key()?, &value)?),
            Some(ProxyPassword::Stored(enc)) => Some(enc),
            None => None,
        }
    };
    let record = StoredSettings { settings, password_enc };
    db::kv::set(&ctx.db, KEY, &serde_json::to_value(&record)?).await?;
    Ok(record.settings)
}

fn set_credentials(url: &mut Url, username: &str, password: &str) -> AppResult<()> {
    // Escape literal percent signs before URL userinfo encoding.
    let invalid = |_| AppError::validation("network_settings.proxy_invalid");
    url.set_username(&username.replace('%', "%25")).map_err(invalid)?;
    url.set_password(Some(&password.replace('%', "%25"))).map_err(invalid)
}

impl StoredSettings {
    fn manual_proxy(&self, ctx: &AppState) -> AppResult<Url> {
        let mut url = manual_url(&self.settings.url)?;
        if let Some(username) = &self.settings.username {
            let enc = self
                .password_enc
                .as_deref()
                .ok_or_else(|| AppError::validation("network_settings.password_required"))?;
            set_credentials(
                &mut url,
                username,
                &crypto::decrypt_string(&ctx.secrets.master_key()?, enc)?,
            )?;
        }
        Ok(url)
    }
}

fn proxy(url: Url) -> AppResult<Proxy> {
    Proxy::all(url).map_err(|_| AppError::validation("network_settings.proxy_invalid"))
}

pub(super) async fn registry_client(ctx: &AppState, builder: ClientBuilder) -> AppResult<ClientBuilder> {
    let record = stored(ctx).await?;
    let settings = &record.settings;
    if !settings.registries || settings.mode == ProxyMode::Direct {
        return Ok(builder.no_proxy());
    }
    if settings.mode == ProxyMode::System {
        return Ok(builder);
    }
    Ok(builder.proxy(proxy(record.manual_proxy(ctx)?)?.no_proxy(NoProxy::from_string(&settings.no_proxy))))
}

pub(super) async fn appstore_proxy(ctx: &AppState) -> AppResult<TemplateProxy> {
    let record = stored(ctx).await?;
    let settings = &record.settings;
    let (matcher, manual) = match settings.mode {
        _ if !settings.appstore => (None, None),
        ProxyMode::Direct => (None, None),
        ProxyMode::System => (Some(Matcher::from_system()), None),
        ProxyMode::Manual => (
            Some(
                Matcher::builder()
                    .all(settings.url.as_str())
                    .no(settings.no_proxy.as_str())
                    .build(),
            ),
            Some(record.manual_proxy(ctx)?),
        ),
    };
    Ok(TemplateProxy { matcher, manual })
}

pub(super) struct TemplateProxy {
    matcher: Option<Matcher>,
    manual: Option<Url>,
}

impl TemplateProxy {
    pub(super) fn for_source(&self, source: &str) -> AppResult<Option<String>> {
        let Ok(target) = source.parse::<hyper::Uri>() else {
            return Ok(None);
        };
        let Some(proxy) = self.matcher.as_ref().and_then(|matcher| matcher.intercept(&target)) else {
            return Ok(None);
        };
        if !matches!(proxy.uri().scheme_str(), Some("http" | "https")) || proxy.basic_auth().is_some() {
            return Err(AppError::validation("network_settings.git_proxy_unsupported"));
        }
        Ok(Some(
            self.manual
                .as_ref()
                .map_or_else(|| proxy.uri().to_string(), Url::to_string),
        ))
    }
}

async fn test(ctx: &AppState, mut settings: NetworkSettings, password: Option<String>) -> AppResult<()> {
    if settings.mode != ProxyMode::Manual {
        return Err(AppError::validation("network_settings.proxy_invalid"));
    }
    let (mut url, secret) = prepare(ctx, &mut settings, password).await?;
    if let (Some(name), Some(secret)) = (settings.username, secret) {
        let value = match secret {
            ProxyPassword::Provided(value) => value,
            ProxyPassword::Stored(enc) => crypto::decrypt_string(&ctx.secrets.master_key()?, &enc)?,
        };
        set_credentials(&mut url, &name, &value)?;
    }
    let failed = || AppError::unavailable("network_settings.test_failed");
    // Always exercise the explicit proxy, even if the probe host is on the bypass list.
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .proxy(proxy(url)?)
        .build()
        .map_err(|_| failed())?;
    let status = client
        .get("https://registry-1.docker.io/v2/")
        .send()
        .await
        .map_err(|_| failed())?
        .status();
    // Docker Hub challenges anonymous clients after the tunnel has succeeded.
    if status.is_success() || status == reqwest::StatusCode::UNAUTHORIZED {
        Ok(())
    } else {
        Err(failed())
    }
}

fn manual_url(raw: &str) -> AppResult<Url> {
    let invalid = || AppError::validation("network_settings.proxy_invalid");
    let url = Url::parse(raw).map_err(|_| invalid())?;
    // Proxy settings are stored in plain JSON. Reject embedded credentials.
    if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h")
        || !url.has_host()
        || url.port() == Some(0)
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(url.path(), "" | "/")
        || url.query().is_some()
        || url.fragment().is_some()
        || !raw.contains("://")
        || raw.chars().any(char::is_whitespace)
    {
        return Err(invalid());
    }
    Ok(url)
}

#[cfg(test)]
mod tests;
