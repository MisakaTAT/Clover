use std::sync::Mutex;

use crate::crypto::SecretProvider;
use aes_gcm::{Aes256Gcm, Key, aead::Generate};
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use log::info;

use crate::{AppError, AppResult};

pub struct KeyringSecretProvider {
    service: String,
    cache: Mutex<Option<[u8; 32]>>,
}

const KEYRING_ACCOUNT: &str = "Clover Safe Storage";

impl KeyringSecretProvider {
    pub fn new(identifier: &str) -> Self {
        Self {
            service: identifier.to_owned(),
            cache: Mutex::new(None),
        }
    }
}

fn cached_key(cache: &Mutex<Option<[u8; 32]>>, load: impl FnOnce() -> AppResult<[u8; 32]>) -> AppResult<[u8; 32]> {
    // Serialize both the keyring read and first write across credential stores.
    let mut slot = cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(key) = *slot {
        return Ok(key);
    }
    let key = load()?;
    *slot = Some(key);
    Ok(key)
}

fn keyring_error(code: &'static str, error: keyring::Error) -> AppError {
    AppError::internal(code).with_detail(error.to_string())
}

fn decode_key(encoded: &str) -> Option<[u8; 32]> {
    BASE64.decode(encoded).ok()?.try_into().ok()
}

impl SecretProvider for KeyringSecretProvider {
    fn master_key(&self) -> AppResult<[u8; 32]> {
        cached_key(&self.cache, || {
            let entry = keyring::Entry::new(&self.service, KEYRING_ACCOUNT)
                .map_err(|e| keyring_error("config.keyring_access_failed", e))?;
            let key = match entry.get_password() {
                Ok(encoded) => decode_key(&encoded)
                    .ok_or_else(|| AppError::internal("config.master_key_invalid").param("account", KEYRING_ACCOUNT))?,
                Err(keyring::Error::NoEntry) => {
                    let key: [u8; 32] = Key::<Aes256Gcm>::generate().into();
                    entry
                        .set_password(&BASE64.encode(key))
                        .map_err(|e| keyring_error("config.keyring_write_failed", e))?;
                    info!(target: "clover_lib::config::store", "created master key in system keyring");
                    key
                }
                Err(error) => return Err(keyring_error("config.keyring_read_failed", error)),
            };

            Ok(key)
        })
    }
}

#[test]
fn concurrent_first_access_loads_once_and_errors_are_retryable() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let cache = Mutex::new(None);
    assert!(cached_key(&cache, || Err(AppError::internal("config.keyring_read_failed"))).is_err());
    let calls = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                let key = cached_key(&cache, || {
                    assert_eq!(calls.fetch_add(1, Ordering::Relaxed), 0);
                    Ok([1; 32])
                })
                .unwrap();
                assert_eq!(key, [1; 32]);
            });
        }
    });
    assert_eq!(calls.load(Ordering::Relaxed), 1);
}
