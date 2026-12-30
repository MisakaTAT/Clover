use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::ipc::{InvokeResponseBody, IpcResponse};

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
    Closed,
    Error { error: AppError },
}

/// Multiplexes JSON control events with raw binary terminal output on one ordered IPC channel.
#[derive(Debug)]
pub enum TerminalOutput {
    Event(TerminalEvent),
    Data(Vec<u8>),
}

impl Type for TerminalOutput {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        // Export `TerminalEvent` alongside the raw binary / JSON mixed channel payload (`unknown`).
        let _ = TerminalEvent::definition(types);
        specta_typescript::Unknown::<()>::definition(types)
    }
}

impl IpcResponse for TerminalOutput {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        match self {
            Self::Event(event) => Ok(InvokeResponseBody::Json(serde_json::to_string(&event)?)),
            Self::Data(bytes) => Ok(InvokeResponseBody::Raw(bytes)),
        }
    }
}
