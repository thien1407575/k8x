//! Terminal IPC (CS-10a, Zone B): local interactive shell pinned to the
//! window's context through the credential-free overlay kubeconfig
//! (DECISIONS #35). Frozen contract: openspec/changes/cs-10a-local-shell/
//! design.md §3.3 — wire shapes pinned by `crates/k8x-term/tests/wire_terminal.rs`.
//!
//! Rules (implementer): the request carries `contextName` + `namespace` +
//! size ONLY; the program is `k8x_term::shell::default_shell()`; the user's
//! kubeconfig is read in Rust (`Kubeconfig::read()` in `spawn_blocking`);
//! `KUBECONFIG` is read with `std::env::var_os` only (never `set_var`);
//! sessions are bound to `window.label()` (other window ⇒ `notFound`);
//! terminal output / overlay content are never logged; overlay path only at
//! `debug`. Window reload/destroy ⇒ `stop_window_terminals`.
//!
//! STUB (`[red]` commit): every command fails with `invalid` until implemented.

use k8x_term::wire::{TerminalEvent, TerminalHandle, TerminalOpenRequest};

use crate::ipc_error::IpcError;
use crate::state::AppState;

fn not_implemented() -> IpcError {
    IpcError::Invalid {
        message: "terminal not implemented (CS-10a stub)".to_owned(),
    }
}

/// Open a local shell pinned to `request.contextName` (+ namespace).
///
/// # Errors
/// [`IpcError::Invalid`] on validation / cap; [`IpcError::Config`] when the
/// kubeconfig or the overlay directory cannot be used.
#[tauri::command]
#[specta::specta]
pub async fn terminal_open(
    _window: tauri::WebviewWindow,
    _state: tauri::State<'_, AppState>,
    _request: TerminalOpenRequest,
    _on_event: tauri::ipc::Channel<TerminalEvent>,
) -> Result<TerminalHandle, IpcError> {
    Err(not_implemented())
}

/// Send user input (UTF-8 from xterm `onData`) to the shell.
///
/// # Errors
/// [`IpcError::Invalid`] (too large / bad id) or [`IpcError::NotFound`].
#[tauri::command]
#[specta::specta]
pub async fn terminal_write(
    _window: tauri::WebviewWindow,
    _state: tauri::State<'_, AppState>,
    _session_id: String,
    _data: String,
) -> Result<(), IpcError> {
    Err(not_implemented())
}

/// Resize the pty.
///
/// # Errors
/// [`IpcError::Invalid`] (size out of range) or [`IpcError::NotFound`].
#[tauri::command]
#[specta::specta]
pub async fn terminal_resize(
    _window: tauri::WebviewWindow,
    _state: tauri::State<'_, AppState>,
    _session_id: String,
    _cols: u16,
    _rows: u16,
) -> Result<(), IpcError> {
    Err(not_implemented())
}

/// Release output credit (`bytes` of consumed `output` events).
///
/// # Errors
/// [`IpcError::Invalid`] on a bad id.
#[tauri::command]
#[specta::specta]
pub async fn terminal_ack(
    _window: tauri::WebviewWindow,
    _state: tauri::State<'_, AppState>,
    _session_id: String,
    _bytes: u32,
) -> Result<(), IpcError> {
    Err(not_implemented())
}

/// Stop the session: kill the shell, wait for exit, THEN remove the overlay.
/// Idempotent.
///
/// # Errors
/// [`IpcError::Invalid`] on a bad id.
#[tauri::command]
#[specta::specta]
pub async fn terminal_close(
    _window: tauri::WebviewWindow,
    _state: tauri::State<'_, AppState>,
    _session_id: String,
) -> Result<(), IpcError> {
    Err(not_implemented())
}

/// Close every terminal of a reloaded/destroyed window (hooked in `lib.rs`).
pub async fn stop_window_terminals(_app: &tauri::AppHandle, _label: &str) {}
