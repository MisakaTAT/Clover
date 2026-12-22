use serde::{Deserialize, Serialize};
use specta::Type;

pub use crate::ssh::known_hosts::HostKeyPrompt;
#[derive(Debug, Serialize, Deserialize, Clone, Type)]
pub struct KnownHostEntry {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
}
