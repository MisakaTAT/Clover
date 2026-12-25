mod client;
pub(crate) mod commands;
mod reference;
pub(crate) mod types;

pub(super) use self::{client::RegistryClient, reference::ImageReference};

use crate::{
    AppError, AppResult, AppState, crypto,
    db::{
        self,
        registries::{self, Registry},
    },
    features::registries::types::*,
};
use bollard::auth::DockerCredentials;
use reference::Address;
use std::collections::HashMap;

impl From<Registry> for RegistrySummary {
    fn from(row: Registry) -> Self {
        Self {
            id: row.id,
            name: row.name,
            server_address: row.server_address,
            username: row.username,
            is_default: row.is_default,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

fn missing() -> AppError {
    AppError::not_found("registry.not_found")
}
fn invalid() -> AppError {
    AppError::validation("registry.invalid")
}

pub(super) fn normalize_address(raw: &str) -> AppResult<(String, String)> {
    let address = Address::parse(raw)?;
    Ok((address.host, address.display))
}

pub async fn list_registries(ctx: &AppState) -> AppResult<Vec<RegistrySummary>> {
    Ok(registries::list(&ctx.db).await?.into_iter().map(Into::into).collect())
}

pub async fn create_registry(ctx: &AppState, input: CreateRegistryInput) -> AppResult<RegistrySummary> {
    let result = save(
        ctx,
        None,
        UpdateRegistryInput {
            name: input.name,
            server_address: input.server_address,
            username: input.username,
            password: Some(input.password),
            is_default: input.is_default,
        },
    )
    .await;

    super::activity::audit(
        ctx,
        None,
        "registry",
        result.as_ref().ok().map(|r| r.id.as_str()),
        "create",
        &result,
    )
    .await;
    result
}

pub async fn update_registry(ctx: &AppState, id: String, input: UpdateRegistryInput) -> AppResult<RegistrySummary> {
    let result = save(ctx, Some(id.clone()), input).await;
    super::activity::audit(ctx, None, "registry", Some(&id), "update", &result).await;
    result
}

async fn save(ctx: &AppState, id: Option<String>, input: UpdateRegistryInput) -> AppResult<RegistrySummary> {
    let address = Address::parse(&input.server_address)?;
    let name = input.name.trim();
    let username = input.username.trim();
    if name.is_empty() || username.is_empty() || username.contains(':') {
        return Err(invalid());
    }
    let password = input
        .password
        .filter(|p| !p.is_empty())
        .map(|p| crypto::encrypt_string(&ctx.secrets.master_key()?, &p))
        .transpose()?;
    let mut tx = ctx.db.begin_with("BEGIN IMMEDIATE").await?;
    let (row_id, created_at, password_enc) = match &id {
        Some(id) => {
            let existing = registries::get(&mut *tx, id).await?.ok_or_else(missing)?;
            (
                existing.id,
                existing.created_at,
                password.unwrap_or(existing.password_enc),
            )
        }
        None => (
            uuid::Uuid::new_v4().to_string(),
            db::now(),
            password.ok_or_else(invalid)?,
        ),
    };
    for other in registries::list(&mut *tx).await? {
        if other.id != row_id && Address::parse(&other.server_address)?.host == address.host {
            return Err(AppError::conflict("registry.duplicate"));
        }
    }
    let row = Registry {
        id: row_id,
        name: name.into(),
        server_address: address.display,
        username: username.into(),
        password_enc,
        is_default: input.is_default,
        created_at,
        updated_at: db::now(),
    };
    if row.is_default {
        registries::clear_default(&mut *tx).await?;
    }
    if id.is_some() {
        registries::update(&mut *tx, &row).await?;
    } else {
        registries::insert(&mut *tx, &row).await?;
    }
    tx.commit().await?;
    Ok(row.into())
}

pub async fn delete_registry(ctx: &AppState, id: String) -> AppResult<()> {
    super::activity::audited(ctx, None, "registry", Some(&id), "delete", async {
        if registries::delete(&ctx.db, &id).await? {
            Ok(())
        } else {
            Err(missing())
        }
    })
    .await
}

fn credentials(ctx: &AppState, row: &Registry, host: &str) -> AppResult<DockerCredentials> {
    // Docker Hub stores Docker IDs in lowercase. Private registries may be case-sensitive.
    let username = if host == reference::HUB {
        row.username.to_ascii_lowercase()
    } else {
        row.username.clone()
    };
    Ok(DockerCredentials {
        username: Some(username),
        password: Some(crypto::decrypt_string(&ctx.secrets.master_key()?, &row.password_enc)?),
        serveraddress: Some(host.into()),
        ..Default::default()
    })
}

pub(super) async fn build_credentials(ctx: &AppState) -> AppResult<HashMap<String, DockerCredentials>> {
    let mut auth = HashMap::new();
    for row in registries::list(&ctx.db).await? {
        let host = match Address::parse(&row.server_address) {
            Ok(addr) => addr.host,
            Err(err) => {
                log::warn!(
                    "skipping invalid registry address for build auth; id={} code={}",
                    row.id,
                    err.code
                );
                continue;
            }
        };
        let mut creds = match credentials(ctx, &row, &host) {
            Ok(creds) => creds,
            Err(err) => {
                log::warn!(
                    "skipping undecryptable registry credentials for build auth; id={} code={}",
                    row.id,
                    err.code
                );
                continue;
            }
        };
        // Docker's build API indexes Hub credentials by its legacy registry URL.
        let key = if host == reference::HUB {
            let hub_url = "https://index.docker.io/v1/".to_string();
            creds.serveraddress = Some(hub_url.clone());
            hub_url
        } else {
            host
        };
        auth.insert(key, creds);
    }
    Ok(auth)
}

// Default entries are ordered first. A private default must never send its secret to Docker Hub.
async fn resolve(ctx: &AppState, host: &str) -> AppResult<(Address, Option<DockerCredentials>)> {
    for row in registries::list(&ctx.db).await? {
        let addr = Address::parse(&row.server_address)?;
        if addr.host == host {
            return Ok((addr, Some(credentials(ctx, &row, host)?)));
        }
    }
    Ok((Address::parse(host)?, None))
}

pub async fn resolve_credentials_for_image(ctx: &AppState, image_ref: &str) -> AppResult<Option<DockerCredentials>> {
    let reference = ImageReference::parse(image_ref)?;
    Ok(resolve(ctx, &reference.host).await?.1)
}

pub async fn test_registry_connection(ctx: &AppState, id: String) -> AppResult<()> {
    let row = registries::get(&ctx.db, &id).await?.ok_or_else(missing)?;
    let addr = Address::parse(&row.server_address)?;
    let auth = credentials(ctx, &row, &addr.host)?;
    RegistryClient::new(ctx).await?.test(&addr, &auth).await
}

#[cfg(test)]
mod tests;
