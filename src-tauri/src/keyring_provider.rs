use std::sync::OnceLock;

use crate::crypto::SecretProvider;
use aes_gcm::aead::OsRng;
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use log::info;

use crate::{AppError, AppResult};

pub struct KeyringSecretProvider;

const KEYRING_ACCOUNT: &str = "Clover Safe Storage";

static MASTER_KEY: OnceLock<[u8; 32]> = OnceLock::new();

fn keyring_error(code: &'static str, error: keyring::Error) -> AppError {
    AppError::internal(code).with_detail(error.to_string())
}

fn decode_key(encoded: &str) -> Option<[u8; 32]> {
    BASE64.decode(encoded).ok()?.try_into().ok()
}

fn generate_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    aes_gcm::aead::rand_core::RngCore::fill_bytes(&mut OsRng, &mut key);
    key
}

impl SecretProvider for KeyringSecretProvider {
    fn master_key(&self) -> AppResult<[u8; 32]> {
        if let Some(key) = MASTER_KEY.get() {
            return Ok(*key);
        }

        let entry = keyring::Entry::new(crate::config::APP_IDENTIFIER, KEYRING_ACCOUNT)
            .map_err(|e| keyring_error("config.keyring_access_failed", e))?;
        let key = match entry.get_password() {
            Ok(encoded) => decode_key(&encoded)
                .ok_or_else(|| AppError::internal("config.master_key_invalid").param("account", KEYRING_ACCOUNT))?,
            Err(keyring::Error::NoEntry) => {
                let key = generate_key();
                entry
                    .set_password(&BASE64.encode(key))
                    .map_err(|e| keyring_error("config.keyring_write_failed", e))?;
                info!(target: "clover_lib::config::store", "created master key in system keyring");
                key
            }
            Err(error) => return Err(keyring_error("config.keyring_read_failed", error)),
        };

        let _ = MASTER_KEY.set(key);
        Ok(key)
    }
}
