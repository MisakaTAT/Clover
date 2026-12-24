use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Generate},
};
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};

use crate::{AppError, AppResult};

pub trait SecretProvider: Send + Sync {
    fn master_key(&self) -> AppResult<[u8; 32]>;
}

pub fn encrypt_string(key: &[u8; 32], plaintext: &str) -> AppResult<String> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::internal("config.cipher_encrypt_init_failed").with_source(e))?;
    let nonce = Nonce::generate();
    let ciphertext = cipher
        .encrypt(&nonce, plaintext.as_bytes())
        .map_err(|e| AppError::internal("config.encrypt_failed").with_source(e))?;
    let mut buf = nonce.to_vec();
    buf.extend_from_slice(&ciphertext);
    Ok(BASE64.encode(&buf))
}

pub fn decrypt_string(key: &[u8; 32], encoded: &str) -> AppResult<String> {
    let data = BASE64
        .decode(encoded)
        .map_err(|e| AppError::internal("config.base64_decode_failed").with_source(e))?;
    if data.len() < 12 {
        return Err(AppError::internal("config.encrypted_data_invalid"));
    }
    let (nonce_bytes, ciphertext) = data.split_at(12);
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::internal("config.cipher_decrypt_init_failed").with_source(e))?;
    let nonce = <&Nonce<_>>::try_from(nonce_bytes).map_err(|_| AppError::internal("config.encrypted_data_invalid"))?;
    let plaintext = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|e| AppError::internal("config.decrypt_failed").with_source(e))?;
    String::from_utf8(plaintext).map_err(|e| AppError::internal("config.password_utf8_invalid").with_source(e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_checks_nonce_layout_and_authentication() -> AppResult<()> {
        let key = [42; 32];
        for text in ["", "a\0b", "密码🔒\n"] {
            let encoded = encrypt_string(&key, text)?;
            let mut bytes = BASE64.decode(&encoded)?;
            assert_eq!(bytes.len(), 12 + text.len() + 16);
            assert_eq!(decrypt_string(&key, &encoded)?, text);
            assert_ne!(encoded, encrypt_string(&key, text)?);
            assert!(decrypt_string(&[41; 32], &encoded).is_err());
            bytes[12] ^= 1;
            assert!(decrypt_string(&key, &BASE64.encode(bytes)).is_err());
        }
        assert!(decrypt_string(&key, "!!!").is_err());
        assert!(decrypt_string(&key, "AA==").is_err());
        Ok(())
    }
}
