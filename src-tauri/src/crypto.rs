use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Generate},
};
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use sha2::{Digest, Sha256};

use crate::{AppError, AppResult};

pub trait SecretProvider: Send + Sync {
    fn master_key(&self) -> AppResult<[u8; 32]>;
}

/// RFC 2898, dkLen = hLen = 32, so only block 1 is needed.
pub fn derive_key_pbkdf2_sha256(passphrase: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    assert!(iterations > 0);
    let mut block = [0u8; 64];
    if passphrase.len() > block.len() {
        block[..32].copy_from_slice(&Sha256::digest(passphrase));
    } else {
        block[..passphrase.len()].copy_from_slice(passphrase);
    }

    // Precompute the HMAC prefixes once per passphrase.
    let inner = Sha256::new().chain_update(block.map(|b| b ^ 0x36));
    let outer = Sha256::new().chain_update(block.map(|b| b ^ 0x5c));
    let hmac = |input: &[u8]| -> [u8; 32] {
        let digest = inner.clone().chain_update(input).finalize();
        outer.clone().chain_update(digest).finalize().into()
    };
    let mut u = hmac(&[salt, &1u32.to_be_bytes()].concat());
    let mut result = u;
    for _ in 1..iterations {
        u = hmac(&u);
        for (byte, next) in result.iter_mut().zip(u) {
            *byte ^= next;
        }
    }
    result
}

pub fn encrypt_string(key: &[u8; 32], plaintext: &str) -> AppResult<String> {
    let cipher = Aes256Gcm::new(key.into());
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
    let (nonce, ciphertext) = data
        .split_first_chunk::<12>()
        .ok_or_else(|| AppError::internal("config.encrypted_data_invalid"))?;
    let cipher = Aes256Gcm::new(key.into());
    let nonce = Nonce::from(*nonce);
    let plaintext = cipher
        .decrypt(&nonce, ciphertext)
        .map_err(|e| AppError::internal("config.decrypt_failed").with_source(e))?;
    String::from_utf8(plaintext).map_err(|e| AppError::internal("config.password_utf8_invalid").with_source(e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pbkdf2_sha256_vectors() {
        // RFC 6070 inputs with SHA-256 instead of SHA-1, plus RFC 7914 §11 (first block).
        let vectors: &[(&[u8], &[u8], u32, &str)] = &[
            (
                b"password",
                b"salt",
                1,
                "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b",
            ),
            (
                b"password",
                b"salt",
                2,
                "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43",
            ),
            (
                b"password",
                b"salt",
                4096,
                "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a",
            ),
            (
                b"pass\0word",
                b"sa\0lt",
                4096,
                "89b69d0516f829893c696226650a86878c029ac13ee276509d5ae58b6466a724",
            ),
            (
                b"passwd",
                b"salt",
                1,
                "55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc",
            ),
            (
                &[b'a'; 65],
                b"salt",
                2,
                "9f3e73a7a18ef815e92cfde43cccc37df2e505e2e62cad65b1ccd33521fc680d",
            ),
        ];
        for &(pass, salt, rounds, expected) in vectors {
            let key = derive_key_pbkdf2_sha256(pass, salt, rounds);
            let mut bytes = [0; 32];
            for (i, byte) in bytes.iter_mut().enumerate() {
                *byte = u8::from_str_radix(&expected[i * 2..i * 2 + 2], 16).unwrap();
            }
            assert_eq!(key, bytes);
        }
    }

    #[test]
    fn round_trip_checks_nonce_layout_and_authentication() -> AppResult<()> {
        let key = [42; 32];
        for text in ["", "a\0b", "密码🔒\n"] {
            let encoded = encrypt_string(&key, text)?;
            let mut bytes = BASE64.decode(&encoded).unwrap();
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
