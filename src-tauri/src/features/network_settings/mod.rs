pub(crate) mod commands;
mod socks_bridge;

use crate::{AppError, AppResult, AppState, crypto, db};
use crate::{
    features::environments::types::{SshProxy, SshProxyMode},
    transport::{
        BoxedHijackIo,
        proxy_dial::{SocksProxy, dial_intercept, dial_via_proxy, tunnel_target},
    },
};
use hyper_util::client::proxy::matcher::Matcher;
use reqwest::{ClientBuilder, NoProxy, Proxy, Url};
use serde::{Deserialize, Serialize};
use socks_bridge::SocksBridge;
use specta::Type;
use std::{
    collections::{HashMap, hash_map::Entry},
    error::Error,
    sync::Arc,
};

const KEY: &str = "network_settings";

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode {
    #[default]
    System,
    Direct,
    Manual,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ModuleProxyMode {
    #[default]
    Inherit,
    Direct,
    Manual,
}

#[derive(Clone, Copy, Debug, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ProxyScope {
    Global,
    Registries,
    Appstore,
    AppUpdate,
    Gitops,
    Notifications,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct ModuleProxySettings {
    pub mode: ModuleProxyMode,
    pub url: String,
    pub username: Option<String>,
    pub has_password: bool,
}

#[derive(Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct NetworkSettings {
    pub mode: ProxyMode,
    pub url: String,
    pub no_proxy: String,
    pub username: Option<String>,
    pub has_password: bool,
    pub registries: ModuleProxySettings,
    pub appstore: ModuleProxySettings,
    pub app_update: ModuleProxySettings,
    pub gitops: ModuleProxySettings,
    pub notifications: ModuleProxySettings,
}

#[derive(Default, Deserialize, Type)]
pub struct ProxyPasswords {
    pub global: Option<String>,
    pub registries: Option<String>,
    pub appstore: Option<String>,
    pub app_update: Option<String>,
    pub gitops: Option<String>,
    pub notifications: Option<String>,
}

#[derive(Deserialize, Type)]
pub struct TestProxyInput {
    pub scope: ProxyScope,
    pub mode: ProxyMode,
    pub url: String,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct StoredEndpoint {
    url: String,
    username: Option<String>,
    password_enc: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct StoredModule {
    mode: ModuleProxyMode,
    #[serde(flatten)]
    endpoint: StoredEndpoint,
}

#[derive(Serialize, Deserialize)]
pub(super) struct StoredSettings {
    mode: ProxyMode,
    no_proxy: String,
    #[serde(flatten)]
    global: StoredEndpoint,
    registries: StoredModule,
    appstore: StoredModule,
    app_update: StoredModule,
    gitops: StoredModule,
    notifications: StoredModule,
}

impl Default for StoredSettings {
    fn default() -> Self {
        Self {
            mode: ProxyMode::System,
            no_proxy: "localhost, 127.0.0.1, ::1, .local".into(),
            global: Default::default(),
            registries: Default::default(),
            appstore: Default::default(),
            app_update: Default::default(),
            gitops: Default::default(),
            notifications: StoredModule {
                mode: ModuleProxyMode::Direct,
                ..Default::default()
            },
        }
    }
}

impl Default for NetworkSettings {
    fn default() -> Self {
        StoredSettings::default().public()
    }
}

pub(super) fn validate_backup_settings(settings: &NetworkSettings, passwords: &ProxyPasswords) -> AppResult<()> {
    let validate_endpoint = |manual: bool, url: &str, username: Option<&str>, password: Option<&str>| {
        if !manual {
            return Ok(());
        }
        prepare(url, username, password.map(str::to_owned), &StoredEndpoint::default()).map(|_| ())
    };
    validate_endpoint(
        settings.mode == ProxyMode::Manual,
        &settings.url,
        settings.username.as_deref(),
        passwords.global.as_deref(),
    )?;
    for (module, password) in [
        (&settings.registries, passwords.registries.as_deref()),
        (&settings.appstore, passwords.appstore.as_deref()),
        (&settings.app_update, passwords.app_update.as_deref()),
        (&settings.gitops, passwords.gitops.as_deref()),
        (&settings.notifications, passwords.notifications.as_deref()),
    ] {
        validate_endpoint(
            module.mode == ModuleProxyMode::Manual,
            &module.url,
            module.username.as_deref(),
            password,
        )?;
    }
    Ok(())
}

impl StoredSettings {
    fn module(&self, scope: ProxyScope) -> Option<&StoredModule> {
        match scope {
            ProxyScope::Global => None,
            ProxyScope::Registries => Some(&self.registries),
            ProxyScope::Appstore => Some(&self.appstore),
            ProxyScope::AppUpdate => Some(&self.app_update),
            ProxyScope::Gitops => Some(&self.gitops),
            ProxyScope::Notifications => Some(&self.notifications),
        }
    }

    fn public(self) -> NetworkSettings {
        let module = |stored: StoredModule| ModuleProxySettings {
            mode: stored.mode,
            url: stored.endpoint.url,
            username: stored.endpoint.username,
            has_password: stored.endpoint.password_enc.is_some(),
        };
        NetworkSettings {
            mode: self.mode,
            url: self.global.url,
            no_proxy: self.no_proxy,
            username: self.global.username,
            has_password: self.global.password_enc.is_some(),
            registries: module(self.registries),
            appstore: module(self.appstore),
            app_update: module(self.app_update),
            gitops: module(self.gitops),
            notifications: module(self.notifications),
        }
    }
}

async fn stored(db: impl sqlx::SqliteExecutor<'_>) -> AppResult<StoredSettings> {
    Ok(db::kv::get(db, KEY)
        .await?
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_default())
}

pub(super) async fn load(ctx: &AppState) -> AppResult<NetworkSettings> {
    Ok(stored(&ctx.db).await?.public())
}

enum ProxyPassword {
    Provided(String),
    Stored(String),
}

fn prepare(
    raw: &str,
    username: Option<&str>,
    password: Option<String>,
    previous: &StoredEndpoint,
) -> AppResult<(Url, Option<ProxyPassword>)> {
    let url = manual_url(raw)?;
    let Some(name) = username else {
        return Ok((url, None));
    };
    if name.contains(':') || name.chars().any(char::is_control) || name.len() > 255 {
        return Err(AppError::validation("network_settings.username_invalid"));
    }
    let secret = if let Some(value) = password.filter(|v| !v.is_empty()) {
        if value.chars().any(char::is_control) || (url.scheme().starts_with("socks") && value.len() > 255) {
            return Err(AppError::validation("network_settings.password_invalid"));
        }
        ProxyPassword::Provided(value)
    } else {
        let enc = previous
            .password_enc
            .as_ref()
            .filter(|_| previous.url == raw && previous.username.as_deref() == username)
            .ok_or_else(|| AppError::validation("network_settings.password_required"))?;
        ProxyPassword::Stored(enc.clone())
    };
    Ok((url, Some(secret)))
}

pub(crate) fn ssh_proxy_url(proxy: &SshProxy) -> AppResult<Url> {
    let username = proxy.username.as_deref();
    // SSH secrets have already been resolved against the saved environment, never the global endpoint.
    let (mut url, secret) = prepare(&proxy.url, username, proxy.password.clone(), &StoredEndpoint::default())?;
    if let (Some(name), Some(ProxyPassword::Provided(value))) = (username, secret) {
        set_credentials(&mut url, name, &value)?;
    }
    Ok(url)
}

pub(crate) struct SshProxyDialer {
    pub db: sqlx::SqlitePool,
    pub secrets: Arc<dyn crypto::SecretProvider>,
}

#[async_trait::async_trait]
impl crate::ssh::pool::ProxyDialer for SshProxyDialer {
    async fn dial(&self, proxy: &SshProxy, host: &str, port: u16) -> AppResult<Option<BoxedHijackIo>> {
        match proxy.mode {
            SshProxyMode::Direct => return Ok(None),
            SshProxyMode::Manual => return dial_via_proxy(&ssh_proxy_url(proxy)?, host, port).await.map(Some),
            SshProxyMode::AppSettings => {}
        }
        let settings = stored(&self.db).await?;
        let target = tunnel_target(host, port)?;
        let matcher = match settings.mode {
            ProxyMode::Direct => return Ok(None),
            ProxyMode::System => Matcher::from_system(),
            ProxyMode::Manual => {
                let url = settings.global.manual_proxy(self.secrets.as_ref())?;
                Matcher::builder().all(url.as_str()).no(settings.no_proxy).build()
            }
        };
        match matcher.intercept(&target) {
            Some(proxy) => dial_intercept(&proxy, host, port).await.map(Some),
            None => Ok(None),
        }
    }
}

fn store_endpoint(
    ctx: &AppState,
    manual: bool,
    raw: &str,
    username: Option<&str>,
    password: Option<String>,
    previous: &StoredEndpoint,
) -> AppResult<StoredEndpoint> {
    let url = raw.trim();
    let username = username.map(str::trim).filter(|s| !s.is_empty());
    if !manual && url.is_empty() && username.is_none() {
        return Ok(StoredEndpoint::default());
    }
    let password_enc = match prepare(url, username, password, previous)?.1 {
        Some(ProxyPassword::Provided(value)) => Some(crypto::encrypt_string(&ctx.secrets.master_key()?, &value)?),
        Some(ProxyPassword::Stored(enc)) => Some(enc),
        None => None,
    };
    Ok(StoredEndpoint {
        url: url.to_owned(),
        username: username.map(str::to_owned),
        password_enc,
    })
}

pub(super) async fn save(
    ctx: &AppState,
    settings: NetworkSettings,
    passwords: ProxyPasswords,
) -> AppResult<NetworkSettings> {
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    let previous = stored(&mut *tx).await?;
    let module = |input: ModuleProxySettings, secret, old: &StoredModule| -> AppResult<StoredModule> {
        Ok(StoredModule {
            mode: input.mode,
            endpoint: store_endpoint(
                ctx,
                input.mode == ModuleProxyMode::Manual,
                &input.url,
                input.username.as_deref(),
                secret,
                &old.endpoint,
            )?,
        })
    };
    let record = StoredSettings {
        mode: settings.mode,
        no_proxy: settings.no_proxy.trim().to_owned(),
        global: store_endpoint(
            ctx,
            settings.mode == ProxyMode::Manual,
            &settings.url,
            settings.username.as_deref(),
            passwords.global,
            &previous.global,
        )?,
        registries: module(settings.registries, passwords.registries, &previous.registries)?,
        appstore: module(settings.appstore, passwords.appstore, &previous.appstore)?,
        app_update: module(settings.app_update, passwords.app_update, &previous.app_update)?,
        gitops: module(settings.gitops, passwords.gitops, &previous.gitops)?,
        notifications: module(settings.notifications, passwords.notifications, &previous.notifications)?,
    };
    let affected = write_settings(ctx, &mut tx, &previous, &record).await?;
    tx.commit().await?;
    for id in affected {
        ctx.ssh_pool.invalidate_environment(&id);
        ctx.transports.invalidate(&id);
        ctx.runtime.invalidate_container_summaries(&id);
    }
    ctx.runtime.invalidate_http_clients().await;
    Ok(record.public())
}

// Compare effective routes inside the write transaction. Backups re-encrypt the
// same endpoint on import, so comparing the stored ciphertext would reset live connections.
pub(super) async fn write_settings(
    ctx: &AppState,
    conn: &mut sqlx::SqliteConnection,
    previous: &StoredSettings,
    next: &StoredSettings,
) -> AppResult<Vec<String>> {
    let changed = match (
        resolve_scope(previous, ctx, ProxyScope::Global),
        resolve_scope(next, ctx, ProxyScope::Global),
    ) {
        (Ok(old), Ok(new)) => old != new,
        _ => true,
    };
    db::kv::set(&mut *conn, KEY, &serde_json::to_value(next)?).await?;
    if !changed {
        return Ok(Vec::new());
    }
    Ok(sqlx::query_scalar(
        "SELECT id FROM environments WHERE kind = 'ssh' AND json_valid(config_json)
         AND json_extract(config_json, '$.proxy.mode') = 'app_settings'",
    )
    .fetch_all(&mut *conn)
    .await?)
}

fn set_credentials(url: &mut Url, username: &str, password: &str) -> AppResult<()> {
    // Escape literal percent signs before URL userinfo encoding.
    let invalid = |_| AppError::validation("network_settings.proxy_invalid");
    url.set_username(&username.replace('%', "%25")).map_err(invalid)?;
    url.set_password(Some(&password.replace('%', "%25"))).map_err(invalid)
}

impl StoredEndpoint {
    fn manual_proxy(&self, secrets: &dyn crypto::SecretProvider) -> AppResult<Url> {
        let mut url = manual_url(&self.url)?;
        if let Some(username) = &self.username {
            let enc = self
                .password_enc
                .as_deref()
                .ok_or_else(|| AppError::validation("network_settings.password_required"))?;
            set_credentials(
                &mut url,
                username,
                &crypto::decrypt_string(&secrets.master_key()?, enc)?,
            )?;
        }
        Ok(url)
    }
}

fn proxy(mut url: Url) -> AppResult<Proxy> {
    // Resolve destination names at the proxy without changing the saved URL.
    if url.scheme() == "socks5" {
        url.set_scheme("socks5h")
            .map_err(|_| AppError::validation("network_settings.proxy_invalid"))?;
    }
    Proxy::all(url).map_err(|_| AppError::validation("network_settings.proxy_invalid"))
}

#[derive(PartialEq)]
enum ResolvedProxy {
    Direct,
    System,
    Manual { url: Url, no_proxy: String },
}

fn resolve_scope(settings: &StoredSettings, ctx: &AppState, scope: ProxyScope) -> AppResult<ResolvedProxy> {
    let manual = |endpoint: &StoredEndpoint| -> AppResult<ResolvedProxy> {
        Ok(ResolvedProxy::Manual {
            url: endpoint.manual_proxy(ctx.secrets.as_ref())?,
            no_proxy: settings.no_proxy.clone(),
        })
    };
    if let Some(module) = settings.module(scope) {
        match module.mode {
            ModuleProxyMode::Direct => return Ok(ResolvedProxy::Direct),
            ModuleProxyMode::Manual => return manual(&module.endpoint),
            ModuleProxyMode::Inherit => (),
        }
    }
    match settings.mode {
        ProxyMode::Direct => Ok(ResolvedProxy::Direct),
        ProxyMode::System => Ok(ResolvedProxy::System),
        ProxyMode::Manual => manual(&settings.global),
    }
}

// The updater invokes the same synchronous callback for the feed and package downloads.
pub(super) async fn http_config(
    ctx: &AppState,
    scope: ProxyScope,
) -> AppResult<impl Fn(ClientBuilder) -> ClientBuilder + use<>> {
    let resolved = resolve_scope(&stored(&ctx.db).await?, ctx, scope)?;
    let direct = matches!(resolved, ResolvedProxy::Direct);
    let manual = match resolved {
        ResolvedProxy::Manual { url, no_proxy } => Some(proxy(url)?.no_proxy(NoProxy::from_string(&no_proxy))),
        _ => None,
    };
    Ok(move |builder: ClientBuilder| match &manual {
        Some(proxy) => builder.proxy(proxy.clone()),
        None if direct => builder.no_proxy(),
        None => builder,
    })
}

pub(super) async fn http_client(ctx: &AppState, scope: ProxyScope, builder: ClientBuilder) -> AppResult<ClientBuilder> {
    Ok(http_config(ctx, scope).await?(builder))
}

pub(super) async fn git_proxy(ctx: &AppState, scope: ProxyScope) -> AppResult<GitProxy> {
    let (matcher, manual) = match resolve_scope(&stored(&ctx.db).await?, ctx, scope)? {
        ResolvedProxy::Direct => (None, None),
        ResolvedProxy::System => (Some(Matcher::from_system()), None),
        ResolvedProxy::Manual { url, no_proxy } => {
            let matcher = Matcher::builder().all(url.as_str()).no(no_proxy).build();
            (Some(matcher), Some(url))
        }
    };
    Ok(GitProxy {
        matcher,
        manual,
        bridges: HashMap::new(),
    })
}

pub(super) struct GitProxy {
    matcher: Option<Matcher>,
    manual: Option<Url>,
    bridges: HashMap<Arc<SocksProxy>, SocksBridge>,
}

pub(super) struct SourceProxy {
    pub url: String,
    pub http_remote: Option<String>,
}

impl GitProxy {
    pub(super) async fn for_source(&mut self, source: &str) -> AppResult<Option<SourceProxy>> {
        let Ok(target) = source.trim().parse::<hyper::Uri>() else {
            return Ok(None);
        };
        if !matches!(target.scheme_str(), Some("http" | "https")) {
            return Ok(None);
        }
        let Some(proxy) = self.matcher.as_ref().and_then(|matcher| matcher.intercept(&target)) else {
            return Ok(None);
        };
        match proxy.uri().scheme_str() {
            Some("socks5" | "socks5h") => {
                let upstream = Arc::new(SocksProxy::from_intercept(&proxy)?);
                let bridge = match self.bridges.entry(upstream) {
                    Entry::Occupied(entry) => entry.into_mut(),
                    Entry::Vacant(entry) => {
                        let bridge = SocksBridge::start(entry.key().clone()).await?;
                        entry.insert(bridge)
                    }
                };
                Ok(Some(SourceProxy {
                    url: bridge.http_proxy_url(),
                    http_remote: bridge.http_remote(&target),
                }))
            }
            Some("http" | "https") if self.manual.is_some() || proxy.basic_auth().is_none() => Ok(Some(SourceProxy {
                url: self
                    .manual
                    .as_ref()
                    .map_or_else(|| proxy.uri().to_string(), Url::to_string),
                http_remote: None,
            })),
            _ => Err(AppError::validation("network_settings.git_proxy_unsupported")),
        }
    }
}

async fn test(ctx: &AppState, input: TestProxyInput) -> AppResult<()> {
    let builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none());
    test_endpoint(ctx, input, builder, "https://registry-1.docker.io/v2/").await
}

async fn test_endpoint(ctx: &AppState, input: TestProxyInput, builder: ClientBuilder, target: &str) -> AppResult<()> {
    let builder = match input.mode {
        ProxyMode::System => builder,
        ProxyMode::Direct => builder.no_proxy(),
        ProxyMode::Manual => {
            let record = stored(&ctx.db).await?;
            // A module testing its own draft must never borrow inherited credentials.
            let previous = record
                .module(input.scope)
                .map_or(&record.global, |module| &module.endpoint);
            let username = input.username.as_deref().map(str::trim).filter(|s| !s.is_empty());
            let (mut url, secret) = prepare(input.url.trim(), username, input.password, previous)?;
            if let (Some(name), Some(secret)) = (username, secret) {
                let value = match secret {
                    ProxyPassword::Provided(value) => value,
                    ProxyPassword::Stored(enc) => crypto::decrypt_string(&ctx.secrets.master_key()?, &enc)?,
                };
                set_credentials(&mut url, name, &value)?;
            }
            // Exercise the explicit proxy even when the probe host is in the bypass list.
            builder.proxy(proxy(url)?)
        }
    };
    let failed = || AppError::unavailable("network_settings.test_failed");
    let request_error = |error: reqwest::Error| {
        let error = error.without_url();
        let mut cause: &dyn Error = &error;
        while let Some(source) = cause.source() {
            cause = source;
        }
        failed().with_detail(cause.to_string())
    };
    let client = builder.build().map_err(request_error)?;
    let status = client.get(target).send().await.map_err(request_error)?.status();
    // Docker Hub challenges anonymous clients after the tunnel has succeeded.
    if status.is_success() || status == reqwest::StatusCode::UNAUTHORIZED {
        Ok(())
    } else {
        Err(failed().with_detail(format!("HTTP {status}")))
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
