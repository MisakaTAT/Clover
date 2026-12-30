use super::{Address, ImageReference, reference::HUB, resolve};
use crate::{
    AppError, AppResult, AppState,
    features::network_settings::{self, ProxyScope},
};
use bollard::auth::DockerCredentials;
use reqwest::{
    Client, Method, RequestBuilder, Response, StatusCode, Url,
    header::{ACCEPT, WWW_AUTHENTICATE},
};
use std::{collections::HashMap, error::Error, sync::Mutex, time::Duration};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MANIFESTS: &str = concat!(
    "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, ",
    "application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json"
);

fn failed() -> AppError {
    AppError::unavailable("registry.request_failed")
}
fn denied() -> AppError {
    AppError::auth("registry.auth_failed")
}

#[derive(Default, Clone)]
struct Challenge {
    realm: String,
    service: Option<String>,
    scope: Option<String>,
}

fn bearer(header: &str) -> Option<Challenge> {
    let (scheme, mut rest) = header.trim().split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let mut challenge = Challenge::default();
    while !rest.trim().is_empty() {
        let (key, raw) = rest.trim_start().split_once('=')?;
        let raw = raw.trim_start();
        let (value, tail) = if let Some(quoted) = raw.strip_prefix('"') {
            quoted.split_once('"')?
        } else {
            raw.split_once(',').unwrap_or((raw, ""))
        };
        match key.trim().to_ascii_lowercase().as_str() {
            "realm" => challenge.realm = value.to_owned(),
            "service" => challenge.service = Some(value.to_owned()),
            "scope" => challenge.scope = Some(value.to_owned()),
            _ => {}
        }
        rest = tail.trim_start().trim_start_matches(',');
    }
    (!challenge.realm.is_empty()).then_some(challenge)
}

pub(crate) struct RegistryClient {
    http: Client,
    challenges: Mutex<HashMap<String, Challenge>>,
    credentials: Mutex<HashMap<String, (Address, Option<DockerCredentials>)>>,
}

fn basic(req: RequestBuilder, auth: &DockerCredentials) -> RequestBuilder {
    req.basic_auth(auth.username.as_deref().unwrap_or_default(), auth.password.as_deref())
}

fn request_error(error: reqwest::Error) -> AppError {
    let kind = if error.is_timeout() {
        AppError::timeout("registry.timeout")
    } else if error.is_connect() {
        AppError::unavailable("registry.connect_failed")
    } else {
        failed()
    };
    let origin = error.url().map(|url| url.origin().ascii_serialization());
    let error = error.without_url();
    let mut cause: &dyn Error = &error;
    while let Some(source) = cause.source() {
        cause = source;
    }
    match origin {
        Some(origin) => kind.with_detail(format!("{origin} - {cause}")),
        None => kind.with_source(cause),
    }
}

async fn send(req: RequestBuilder) -> AppResult<Response> {
    req.send().await.map_err(request_error)
}

async fn checked(mut response: Response, authentication: bool) -> AppResult<Response> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let origin = response.url().origin().ascii_serialization();
    let error = if authentication || matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
        denied()
    } else {
        failed()
    };
    // Keep the response as text, including unknown registry and proxy formats.
    const LIMIT: usize = 4096;
    let mut bytes = Vec::new();
    while let Ok(Some(chunk)) = response.chunk().await {
        bytes.extend_from_slice(&chunk[..chunk.len().min(LIMIT + 1 - bytes.len())]);
        if bytes.len() > LIMIT {
            break;
        }
    }
    let body = String::from_utf8_lossy(&bytes[..bytes.len().min(LIMIT)]);
    let mut detail = format!("{origin} - HTTP {status}");
    if !body.trim().is_empty() {
        detail = format!(
            "{}{}\n{detail}",
            body.trim(),
            if bytes.len() > LIMIT { "…" } else { "" }
        );
    }
    Err(error.param("status", status.as_u16()).with_detail(detail))
}

impl RegistryClient {
    pub async fn new(ctx: &AppState) -> AppResult<Self> {
        // Only the HTTP pool is shared. Each batch resolves its own credentials and challenges.
        let http = ctx
            .runtime
            .registry_http_client(async {
                let builder = Client::builder()
                    .timeout(REQUEST_TIMEOUT)
                    .redirect(reqwest::redirect::Policy::none());
                network_settings::http_client(ctx, ProxyScope::Registries, builder)
                    .await?
                    .build()
                    .map_err(request_error)
            })
            .await?;
        Ok(Self {
            http,
            challenges: Mutex::default(),
            credentials: Mutex::default(),
        })
    }

    async fn resolve_cached(&self, ctx: &AppState, host: &str) -> AppResult<(Address, Option<DockerCredentials>)> {
        if let Some(entry) = self
            .credentials
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(host)
            .cloned()
        {
            return Ok(entry);
        }
        let resolved = resolve(ctx, host).await?;
        self.credentials
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(host.to_owned(), resolved.clone());
        Ok(resolved)
    }

    async fn token(
        &self,
        address: &Address,
        challenge: Challenge,
        auth: Option<&DockerCredentials>,
        repo: Option<&str>,
    ) -> AppResult<String> {
        let realm = Url::parse(&challenge.realm).map_err(|_| AppError::auth("registry.invalid_challenge"))?;
        let origin = Url::parse(&address.origin).map_err(|_| super::invalid())?;
        // Do not forward a saved password to an arbitrary challenge endpoint.
        let same_origin = realm.origin() == origin.origin();
        let hub_auth = address.host == HUB && realm.origin().ascii_serialization() == "https://auth.docker.io";
        if !(same_origin || hub_auth || (auth.is_none() && realm.scheme() == "https"))
            || !realm.username().is_empty()
            || realm.password().is_some()
        {
            return Err(AppError::auth("registry.untrusted_realm").with_detail(realm.origin().ascii_serialization()));
        }
        let endpoint = format!("Bearer {}", realm.origin().ascii_serialization());
        let mut request = self.http.get(realm);
        if let Some(service) = challenge.service {
            request = request.query(&[("service", service)]);
        }
        if let Some(scope) = challenge.scope.or_else(|| repo.map(|r| format!("repository:{r}:pull"))) {
            request = request.query(&[("scope", scope)]);
        }
        if let Some(auth) = auth {
            request = basic(request, auth);
        }
        #[derive(serde::Deserialize)]
        struct Token {
            token: Option<String>,
            access_token: Option<String>,
        }
        let response = checked(send(request).await?, true).await?;
        let invalid_token = || AppError::auth("registry.invalid_token_response").with_detail(endpoint.clone());
        let body: Token = response.json().await.map_err(|error| {
            if error.is_decode() {
                invalid_token()
            } else {
                request_error(error)
            }
        })?;
        body.token
            .or(body.access_token)
            .filter(|s| !s.is_empty())
            .ok_or_else(invalid_token)
    }

    async fn request(
        &self,
        addr: &Address,
        auth: Option<&DockerCredentials>,
        image: Option<&ImageReference>,
    ) -> AppResult<Response> {
        let (method, path) = match image {
            Some(image) => (Method::HEAD, format!("{}/manifests/{}", image.repo, image.tag)),
            None => (Method::GET, String::new()),
        };
        let url = format!("{}/v2/{path}", addr.origin);
        let request = || self.http.request(method.clone(), &url).header(ACCEPT, MANIFESTS);
        // Reuse a previously discovered Bearer challenge for this registry to skip the 401 probe RTT.
        if let Some(img) = image {
            let cached = self
                .challenges
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(&addr.origin)
                .cloned();
            if let Some(challenge) = cached
                && let Ok(token) = self.token(addr, challenge, auth, Some(img.repo.as_str())).await
            {
                let response = send(request().bearer_auth(token)).await?;
                if response.status() != StatusCode::UNAUTHORIZED {
                    return checked(response, false).await;
                }
                self.challenges
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&addr.origin);
            }
        }
        let response = send(request()).await?;
        if response.status() != StatusCode::UNAUTHORIZED {
            let response = checked(response, false).await?;
            // Some registries allow anonymous discovery but reject invalid Basic credentials.
            if image.is_none()
                && let Some(auth) = auth
            {
                return checked(send(basic(request(), auth)).await?, false).await;
            }
            return Ok(response);
        }
        let challenges: Vec<_> = response
            .headers()
            .get_all(WWW_AUTHENTICATE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .collect();
        let retry = if let Some(challenge) = challenges.iter().find_map(|h| bearer(h)) {
            if image.is_some() {
                self.challenges.lock().unwrap_or_else(|e| e.into_inner()).insert(
                    addr.origin.clone(),
                    Challenge {
                        realm: challenge.realm.clone(),
                        service: challenge.service.clone(),
                        scope: None,
                    },
                );
            }
            let token = self
                .token(addr, challenge, auth, image.map(|i| i.repo.as_str()))
                .await?;
            request().bearer_auth(token)
        } else if challenges.iter().any(|h| {
            h.split_whitespace()
                .next()
                .is_some_and(|v| v.eq_ignore_ascii_case("basic"))
        }) {
            let Some(auth) = auth else {
                return checked(response, true).await;
            };
            basic(request(), auth)
        } else {
            return checked(response, true).await;
        };
        checked(send(retry).await?, false).await
    }

    pub(super) async fn test(&self, addr: &Address, auth: &DockerCredentials) -> AppResult<()> {
        self.request(addr, Some(auth), None).await.map(|_| ())
    }

    pub async fn digest(&self, ctx: &AppState, image: &ImageReference) -> AppResult<Option<String>> {
        // A broken Hub login must not prevent checking public tags. Only request
        // account access for private repositories or an exhausted anonymous quota.
        let response = if image.host == HUB {
            let addr = Address::hub();
            match self.request(&addr, None, Some(image)).await {
                Err(err)
                    if matches!(
                        err.params.get("status").map(String::as_str),
                        Some("401" | "403" | "429")
                    ) =>
                {
                    let (_, auth) = self.resolve_cached(ctx, HUB).await?;
                    let auth = auth.ok_or(err)?;
                    self.request(&addr, Some(&auth), Some(image)).await?
                }
                result => result?,
            }
        } else {
            let (addr, auth) = self.resolve_cached(ctx, &image.host).await?;
            self.request(&addr, auth.as_ref(), Some(image)).await?
        };
        Ok(response
            .headers()
            .get("docker-content-digest")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from))
    }
}

#[cfg(test)]
#[test]
fn parses_bearer_challenge() {
    let c = bearer(r#"Bearer realm="https://auth.docker.io/token", service="registry.docker.io",scope="repository:org/app:pull,push""#).unwrap();
    assert_eq!(c.realm, "https://auth.docker.io/token");
    assert_eq!(c.service.as_deref(), Some("registry.docker.io"));
    assert_eq!(c.scope.as_deref(), Some("repository:org/app:pull,push"));
    assert!(bearer("Basic realm=registry").is_none());
    assert!(bearer("Bearer service=bad").is_none());
}
