//! Settings IPC — `config_get` / `config_set` / `config_reset` + the
//! `config-changed` broadcast (CS-07-1, Zone B glue). Frozen contract:
//! openspec/changes/cs-07-settings/design.md §3.2 — store logic and wire
//! shapes are pinned by `crates/k8x-config/tests/settings.rs` and
//! `crates/k8x-core/tests/wire_settings.rs` (this crate has no tests).
//!
//! Rules (implementer):
//! - the store is `k8x_config::settings::SettingsStore` (Zone A) rooted at
//!   `settings_dir(&SettingsDirEnv::from_process())`, resolved ONCE into
//!   [`SettingsState`] (`AppState.settings`); no directory ⇒ `config_get`
//!   returns defaults with `writable: false` + `noDirectory`, writes refuse;
//! - file I/O runs in `tauri::async_runtime::spawn_blocking`; writes are
//!   serialized by `SettingsState.write_lock` (held across load-modify-write);
//! - `config_set` takes a typed `SettingsPatch` (`deny_unknown_fields`) — no
//!   key/path string ever crosses IPC; an empty patch ⇒ `IpcError::Invalid`;
//! - after a successful write, broadcast [`ConfigChanged`] to EVERY window
//!   (`ConfigChanged::emit(&app)`), including the caller; emit failure is
//!   logged (key names only) and does not fail the command;
//! - NOT reachable from agents: no command-registry command writes settings
//!   (DECISIONS #34/#38 — CS-19/20 on hold);
//! - tracing: key names + outcome only — never values, never file content.
//!
//! Stub (`[red]`): every command returns "not implemented".

use k8x_config::settings::{SettingKey, SettingsPatch, SettingsSnapshot, SettingsStore};
use serde::Serialize;
use specta::Type;
use tauri_specta::Event;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Settings store handle kept in [`AppState`] (implementer wires the field).
#[derive(Debug, Default)]
pub struct SettingsState {
    /// `None` when no per-user settings directory is available.
    pub store: Option<SettingsStore>,
    /// Serializes load-modify-write across windows.
    pub write_lock: tokio::sync::Mutex<()>,
}

/// Broadcast after every successful `config_set` / `config_reset` — other
/// windows apply `snapshot` live (two-way settings, ADR-008 L1).
#[derive(Debug, Clone, Serialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct ConfigChanged {
    /// Keys the write touched, [`SettingKey::ALL`] order.
    pub keys: Vec<SettingKey>,
    /// Effective settings after the write.
    pub snapshot: SettingsSnapshot,
}

/// Effective settings (defaults merged with the user's `settings.json`).
///
/// # Errors
/// Never in L1 (load is total); kept `Result` for the IPC error contract.
#[tauri::command]
#[specta::specta]
pub async fn config_get(state: tauri::State<'_, AppState>) -> Result<SettingsSnapshot, IpcError> {
    let _ = state;
    Err(not_implemented())
}

/// Write the `Some` fields of `patch`; returns the new effective settings and
/// broadcasts [`ConfigChanged`].
///
/// # Errors
/// [`IpcError::Invalid`] (empty patch), [`IpcError::Config`] (read-only
/// store, newer file version, I/O — path + operation only).
#[tauri::command]
#[specta::specta]
pub async fn config_set(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<SettingsSnapshot, IpcError> {
    let _ = (app, state, patch);
    Err(not_implemented())
}

/// Remove `keys` from the user file (empty = all) so they fall back to the
/// defaults; returns the new effective settings and broadcasts
/// [`ConfigChanged`] (keys = the normalized reset set).
///
/// # Errors
/// As [`config_set`] (no empty error: `[]` = all).
#[tauri::command]
#[specta::specta]
pub async fn config_reset(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    keys: Vec<SettingKey>,
) -> Result<SettingsSnapshot, IpcError> {
    let _ = (app, state, keys);
    Err(not_implemented())
}

fn not_implemented() -> IpcError {
    IpcError::Invalid {
        message: "not implemented (CS-07-1 stub)".to_owned(),
    }
}
