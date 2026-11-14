//! IPC DTOs of the terminal commands (CS-10a, design.md §3.2/§3.3).
//! Shapes pinned by `tests/wire_terminal.rs`; exported to TS via tauri-specta
//! from `k8x-app`.

use serde::{Deserialize, Serialize};

use crate::pin::PinStatus;
use crate::session::SessionEvent;

/// Argument of `terminal_open`. Untrusted — context name + namespace + size
/// ONLY (MUST 2): no program, argv, env, cluster or kubeconfig path.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalOpenRequest {
    pub context_name: String,
    pub namespace: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

/// Result of `terminal_open`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalHandle {
    pub session_id: String,
    pub pin: PinStatus,
}

/// One event on the session Channel. `seq` starts at 1, +1 per event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalEvent {
    /// `bytes` = UTF-8 length of `data` (credit unit for `terminal_ack`).
    Output {
        seq: u32,
        data: String,
        bytes: u32,
    },
    Pin {
        seq: u32,
        status: PinStatus,
    },
    Exit {
        seq: u32,
        code: Option<u32>,
    },
}

/// Map a session event to its wire form with `seq`.
///
/// `bytes` is the UTF-8 length of the output text (the credit unit for
/// `terminal_ack`).
pub fn to_wire(seq: u32, event: SessionEvent) -> TerminalEvent {
    match event {
        SessionEvent::Output(data) => {
            let bytes = u32::try_from(data.len()).unwrap_or(u32::MAX);
            TerminalEvent::Output { seq, data, bytes }
        }
        SessionEvent::Pin(status) => TerminalEvent::Pin { seq, status },
        SessionEvent::Exit { code } => TerminalEvent::Exit { seq, code },
    }
}
