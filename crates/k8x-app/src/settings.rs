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
//! - resolution is LAZY (Zone A security review N2): `settings_dir()`
//!   canonicalizes ancestor directories — a blocking call on a network
//!   `%LOCALAPPDATA%` — so it must never run on the UI thread.
//!   `AppState::default()` therefore leaves the store unset; the first
//!   settings command resolves it inside `spawn_blocking` and caches it for
//!   the process lifetime. [`SettingsState::from_env`] is the eager variant
//!   for callers already off the UI thread; it marks the lazy cell RESOLVED
//!   with the same result, so a `None` is final — the first command never
//!   re-resolves from the process env (cs-p1-hardening B2, CS-07 review L1);
//! - file I/O runs in `tauri::async_runtime::spawn_blocking`; writes are
//!   serialized by `SettingsState.write_lock`: an OWNED guard moved into the
//!   blocking closure, held across load-modify-write and released only when
//!   the write ends — even if the command future is dropped
//!   (cs-p1-hardening B2, CS-07 review L3);
//! - `config_set` takes a typed `SettingsPatch` (`deny_unknown_fields`) — no
//!   key/path string ever crosses IPC; an empty patch ⇒ `IpcError::Invalid`;
//! - after a successful write, broadcast [`ConfigChanged`] to EVERY window
//!   (`ConfigChanged::emit(&app)`), including the caller; emit failure is
//!   logged (key names only) and does not fail the command;
//! - NOT reachable from agents: no command-registry command writes settings
//!   (DECISIONS #34/#38 — CS-19/20 on hold);
//! - tracing: key names + outcome only — never values, never file content.

use std::sync::{Arc, OnceLock};

use k8x_config::ConfigError;
use k8x_config::settings::{
    SettingKey, SettingsDirEnv, SettingsPatch, SettingsSnapshot, SettingsStore, SettingsWarning,
    WindowsShell, normalize_reset_keys, settings_dir,
};
use k8x_core::K8xError;
use serde::Serialize;
use specta::Type;
use tauri_specta::Event;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Settings store handle kept in [`AppState`].
///
/// The two public field NAMES are frozen (design §3.2); cs-p1-hardening B2
/// changed `write_lock` to an `Arc` so the guard can move into the blocking
/// write. `lazy_store` is the N2 resolve-once cache: `Default` performs no
/// I/O (it runs on the UI thread), the first command resolves the per-user
/// directory inside `spawn_blocking` and every later command reuses the
/// cached result.
#[derive(Debug, Default)]
pub struct SettingsState {
    /// `None` when no per-user settings directory is available — or before
    /// the lazy resolution has run (see `lazy_store`).
    pub store: Option<SettingsStore>,
    /// Serializes load-modify-write across windows. `Arc` so `config_set` /
    /// `config_reset` can take an OWNED guard (`lock_owned`) and move it into
    /// `spawn_blocking` (cs-p1-hardening B2, CS-07 review L3).
    pub write_lock: Arc<tokio::sync::Mutex<()>>,
    /// Resolve-once cache for the lazy path (security review N2); once set,
    /// `None` inside means "resolved: no per-user directory". `Arc` so a
    /// blocking task can share it without borrowing `AppState`.
    lazy_store: Arc<OnceLock<Option<SettingsStore>>>,
}

impl SettingsState {
    /// Eagerly resolve the store from `env` (design §3.2 helper). BLOCKING:
    /// `settings_dir` canonicalizes ancestors (N2) — call only off the UI
    /// thread. `AppState::default()` uses the lazy path instead. The lazy
    /// cell is marked RESOLVED with the same result, so a `None` here is
    /// final: the first command never falls back to the process env
    /// (cs-p1-hardening B2, CS-07 review L1).
    #[must_use]
    pub fn from_env(env: &SettingsDirEnv) -> Self {
        let resolved = settings_dir(env).ok().map(SettingsStore::new);
        Self {
            store: resolved.clone(),
            lazy_store: Arc::new(OnceLock::from(resolved)),
            ..Self::default()
        }
    }

    /// Cheap owned handle for blocking command work (`tauri::State` borrows
    /// `AppState`, so the state itself cannot move into the task).
    pub(crate) fn handle(&self) -> SettingsHandle {
        SettingsHandle {
            eager: self.store.clone(),
            lazy: Arc::clone(&self.lazy_store),
        }
    }
}

/// Movable clone of [`SettingsState`]'s store access for `spawn_blocking`.
#[derive(Debug, Clone)]
pub(crate) struct SettingsHandle {
    eager: Option<SettingsStore>,
    lazy: Arc<OnceLock<Option<SettingsStore>>>,
}

impl SettingsHandle {
    /// The store, resolving the per-user directory on first use. BLOCKING
    /// (N2) — call only from a blocking task. `None` = no directory.
    pub(crate) fn store(&self) -> Option<&SettingsStore> {
        if let Some(store) = &self.eager {
            return Some(store);
        }
        self.lazy
            .get_or_init(|| {
                settings_dir(&SettingsDirEnv::from_process())
                    .ok()
                    .map(SettingsStore::new)
            })
            .as_ref()
    }
}

/// CS-H10 D3: the saved `terminal.windowsShell` for a new terminal. The file
/// is read in `spawn_blocking`; a missing directory, an invalid value (the
/// loader already falls back) or a failed task yields the default
/// (PowerShell) — never an error, so a terminal always opens.
pub(crate) async fn windows_shell_setting(state: &SettingsState) -> WindowsShell {
    let handle = state.handle();
    tauri::async_runtime::spawn_blocking(move || match handle.store() {
        Some(store) => store.load().values.terminal_windows_shell,
        None => WindowsShell::Powershell,
    })
    .await
    .unwrap_or(WindowsShell::Powershell)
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

/// CS-37: broadcast after every successful safe cluster change. Payload-free:
/// windows re-read `safe_cluster_list` (no cluster data on the event bus).
#[derive(Debug, Clone, Serialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct SafeClusterChanged {}

/// CS-37: emit [`SafeClusterChanged`] to every window (the only emit site
/// outside this file's other events is forbidden by `window_f1_guard.rs`).
/// A failed emit is logged without names and never fails the command.
pub(crate) fn emit_safe_cluster_changed(app: &tauri::AppHandle) {
    let event = SafeClusterChanged {};
    if event.emit(app).is_err() {
        tracing::warn!(outcome = "emit-failed", "safe_cluster_changed");
    }
}

/// Effective settings (defaults merged with the user's `settings.json`).
///
/// # Errors
/// Never in L1 (load is total); kept `Result` for the IPC error contract.
#[tauri::command]
#[specta::specta]
pub async fn config_get(state: tauri::State<'_, AppState>) -> Result<SettingsSnapshot, IpcError> {
    let handle = state.settings.handle();
    let snapshot = tauri::async_runtime::spawn_blocking(move || match handle.store() {
        Some(store) => store.load(),
        None => no_directory_snapshot(),
    })
    .await
    .map_err(|_| task_failed())?;
    tracing::debug!(outcome = "ok", "config_get");
    Ok(snapshot)
}

/// Boundary validation for [`config_set`] before any I/O: an empty patch is
/// refused with the frozen message (the store checks this first too).
fn patch_keys(patch: &SettingsPatch) -> Result<Vec<SettingKey>, IpcError> {
    let keys = patch.keys();
    if keys.is_empty() {
        return Err(IpcError::Invalid {
            message: ConfigError::EmptyPatch.to_string(),
        });
    }
    Ok(keys)
}

/// Boundary validation for [`config_reset`] before any I/O: a cheap cap
/// (design §3.2), then normalization; serde already restricts the values to
/// the closed enum.
fn reset_keys_validated(keys: &[SettingKey]) -> Result<Vec<SettingKey>, IpcError> {
    if keys.len() > SettingKey::ALL.len() * 4 {
        return Err(IpcError::Invalid {
            message: format!(
                "too many reset keys ({}) — at most {} allowed",
                keys.len(),
                SettingKey::ALL.len() * 4
            ),
        });
    }
    normalize_reset_keys(keys).map_err(config_error)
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
    // Boundary validation before any I/O; the store checks this first too.
    let keys = patch_keys(&patch)?;
    let handle = state.settings.handle();
    // Owned guard moved into the blocking closure: held across the
    // load-modify-write and the broadcast, and released even if this
    // command future is dropped (the blocking task still owns it) (design §3.2 D7; cs-p1-hardening B2).
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    let result = tauri::async_runtime::spawn_blocking(move || {
        let held = guard;
        let result = match handle.store() {
            Some(store) => store.apply(&patch).map_err(config_error),
            None => Err(no_directory_error()),
        };
        (held, result)
    })
    .await
    .map_err(|_| task_failed())?;
    // Broadcast while still holding the lock so windows receive snapshots in
    // write order (hp-b review LOW-1); the guard drops after the emit.
    let (held, result) = result;
    let out = finish_write(&app, keys, result, "config_set");
    drop(held);
    out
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
    // Cheap cap + normalization before any work (design §3.2).
    let keys = reset_keys_validated(&keys)?;
    let handle = state.settings.handle();
    // Owned guard moved into the blocking closure: held across the
    // load-modify-write and the broadcast, and released even if this
    // command future is dropped (the blocking task still owns it) (design §3.2 D7; cs-p1-hardening B2).
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    let reset_keys = keys.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let held = guard;
        let result = match handle.store() {
            Some(store) => store.reset(&reset_keys).map_err(config_error),
            None => Err(no_directory_error()),
        };
        (held, result)
    })
    .await
    .map_err(|_| task_failed())?;
    // Broadcast under the lock (write order preserved, hp-b review LOW-1).
    let (held, result) = result;
    let out = finish_write(&app, keys, result, "config_reset");
    drop(held);
    out
}

/// Log the outcome (key names only) and, on success, broadcast to every
/// window. An emit failure is logged at `warn` and never fails the command
/// (design §3.2) — the write itself already succeeded.
fn finish_write(
    app: &tauri::AppHandle,
    keys: Vec<SettingKey>,
    result: Result<SettingsSnapshot, IpcError>,
    op: &'static str,
) -> Result<SettingsSnapshot, IpcError> {
    match result {
        Ok(snapshot) => {
            tracing::debug!(keys = ?keys, outcome = "ok", "{op}");
            let event = ConfigChanged {
                keys,
                snapshot: snapshot.clone(),
            };
            if event.emit(app).is_err() {
                tracing::warn!(keys = ?event.keys, outcome = "emit-failed", "{op}");
            }
            Ok(snapshot)
        }
        Err(err) => {
            tracing::debug!(keys = ?keys, outcome = "error", "{op}");
            Err(err)
        }
    }
}

/// `config_get` with no per-user directory (design §3.2, feature B28):
/// defaults, read-only, `noDirectory` warning.
fn no_directory_snapshot() -> SettingsSnapshot {
    SettingsSnapshot {
        writable: false,
        warnings: vec![SettingsWarning::NoDirectory],
        ..SettingsSnapshot::defaults()
    }
}

/// Write refusal with no per-user directory (frozen message, feature B28).
fn no_directory_error() -> IpcError {
    IpcError::Config {
        path: "settings".to_owned(),
        message: "no per-user settings directory".to_owned(),
    }
}

/// Store errors cross IPC via the shared taxonomy (design §3.1): paths,
/// operations and key names only — never values or file content.
fn config_error(err: ConfigError) -> IpcError {
    IpcError::from(K8xError::from(err))
}

/// The blocking task died (should not happen — the store never panics).
fn task_failed() -> IpcError {
    IpcError::Invalid {
        message: "the settings task failed unexpectedly — retry".to_owned(),
    }
}
