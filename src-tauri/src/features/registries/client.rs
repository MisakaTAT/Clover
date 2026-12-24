use super::{Address, ImageReference, reference::HUB, resolve};
use crate::{AppError, AppResult, AppState};
use bollard::auth::DockerCredentials;
use reqwest::{
    Client, Method, RequestBuilder, Response, StatusCode, Url,
    header::{ACCEPT, WWW_AUTHENTICATE},
};
use std::time::Duration;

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

#[derive(Default)]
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

pub(crate) struct RegistryClient(Client);

fn basic(req: RequestBuilder, auth: &DockerCredentials) -> RequestBuilder {
    req.basic_auth(auth.username.as_deref().unwrap_or_default(), auth.password.as_deref())
}

async fn send(req: RequestBuilder) -> AppResult<Response> {
    req.send().await.map_err(|error| {
        if error.is_timeout() {
            AppError::timeout("registry.timeout")
        } else if error.is_connect() {
            AppError::unavailable("registry.connect_failed")
        } else {
            failed()
        }
    })
}

fn success(response: Response) -> AppResult<Response> {
    match response.status() {
        status if status.is_success() => Ok(response),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(denied()),
        StatusCode::PROXY_AUTHENTICATION_REQUIRED => Err(AppError::auth("registry.proxy_auth_failed")),
        StatusCode::TOO_MANY_REQUESTS => Err(AppError::unavailable("registry.rate_limited")),
        StatusCode::NOT_FOUND => Err(AppError::not_found("registry.endpoint_not_found")),
        status if status.is_server_error() => Err(AppError::unavailable("registry.server_error")),
        _ => Err(failed()),
    }
}

impl RegistryClient {
    pub async fn new(ctx: &AppState) -> AppResult<Self> {
        let builder = Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none());
        crate::features::network_settings::registry_client(ctx, builder)
            .await?
            .build()
            .map(Self)
            .map_err(|_| failed())
    }

    async fn token(
        &self,
        address: &Address,
        challenge: Challenge,
        auth: Option<&DockerCredentials>,
        repo: Option<&str>,
    ) -> AppResult<String> {
        let realm = Url::parse(&challenge.realm).map_err(|_| denied())?;
        let origin = Url::parse(&address.origin).map_err(|_| denied())?;
        // Do not forward a saved password to an arbitrary challenge endpoint.
        let same_origin = realm.origin() == origin.origin();
        let hub_auth = address.host == HUB && realm.origin().ascii_serialization() == "https://auth.docker.io";
        if !(same_origin || hub_auth || (auth.is_none() && realm.scheme() == "https"))
            || !realm.username().is_empty()
            || realm.password().is_some()
        {
            return Err(denied());
        }
        let mut request = self.0.get(realm);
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
        let body: Token = success(send(request).await?)?.json().await.map_err(|_| denied())?;
        body.token
            .or(body.access_token)
            .filter(|s| !s.is_empty())
            .ok_or_else(denied)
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
        let request = || self.0.request(method.clone(), &url).header(ACCEPT, MANIFESTS);
        let response = send(request()).await?;
        if response.status() != StatusCode::UNAUTHORIZED {
            let response = success(response)?;
            // Some registries allow anonymous discovery but reject invalid Basic credentials.
            if image.is_none()
                && let Some(auth) = auth
            {
                return success(send(basic(request(), auth)).await?);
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
            let token = self
                .token(addr, challenge, auth, image.map(|i| i.repo.as_str()))
                .await?;
            request().bearer_auth(token)
        } else if challenges.iter().any(|h| {
            h.split_whitespace()
                .next()
                .is_some_and(|v| v.eq_ignore_ascii_case("basic"))
        }) {
            basic(request(), auth.ok_or_else(denied)?)
        } else {
            return Err(denied());
        };
        success(send(retry).await?)
    }

    pub(super) async fn test(&self, addr: &Address, auth: &DockerCredentials) -> AppResult<()> {
        self.request(addr, Some(auth), None).await.map(|_| ())
    }

    pub async fn digest(&self, ctx: &AppState, image: &ImageReference) -> AppResult<Option<String>> {
        // A broken Hub login must not prevent checking public tags. Only request
        // account access for private repositories or an exhausted anonymous quota.
        let response = if image.host == HUB {
            let addr = Address::parse(HUB)?;
            match self.request(&addr, None, Some(image)).await {
                Err(err) if matches!(err.code.as_str(), "registry.auth_failed" | "registry.rate_limited") => {
                    let (_, auth) = resolve(ctx, HUB).await?;
                    let auth = auth.ok_or(err)?;
                    self.request(&addr, Some(&auth), Some(image)).await?
                }
                result => result?,
            }
        } else {
            let (addr, auth) = resolve(ctx, &image.host).await?;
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
