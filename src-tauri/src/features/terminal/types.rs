use serde::{Deserialize, Serialize};
use specta::Type;

use crate::error::AppError;

#[derive(Debug, Serialize, Deserialize, Type)]
pub struct ContainerExecTerminalParams {
    pub container_id: String,
    pub user: Option<String>,
    pub shell: String,
    pub cols: u32,
    pub rows: u32,
}

#[derive(Debug, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TerminalEvent {
    Ready,
    Data { bytes: Vec<u8> },
    Closed,
    Error { error: AppError },
}
