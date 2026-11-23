//! CS-31 slice 31-2 — layout IPC glue (design.md §4 / §4.1). Zone B.
//!
//! Thin glue over the pure core state (`k8x_core::layout`, slice 31-1) and
//! the Zone A byte store (`k8x_config::layout_store`, cs-31a): this module
//! locks, reads/writes the file and calls Tauri — all schema, validation,
//! ownership and two-phase-save logic lives in core.
//!
//! Rules pinned by the acceptance tests (layout_guard / layout_wire /
//! window_f1_guard / window_popout / window_open_guard):
//! - the seven commands act on the CALLING window only: no cluster, key or
//!   label argument; the binding is read exclusively through the sync
//!   `crate::window` helper, keyed on the window's own Rust label;
//! - the layout directory comes only from `settings_dir` (cs-31a G2 LOW-2):
//!   never from an IPC argument, an env read or a path built here; the key is
//!   a JSON map key inside the bytes and never becomes a file name or path;
//! - lock order: the layout mutex first, the windows registry lock only
//!   inside the sync `crate::window` helpers; no lock is held across an
//!   await and no webview is built under a lock;
//! - errors are static; layout content is never logged or formatted.
//!
//! Known limitation (security-design review LOW-2, accepted for v1):
//! multi-process last-writer-wins. The write is an atomic temp+rename with
//! no file lock, so two k8x processes can overwrite each other's layout.json;
//! the last committed save wins. Single-process writes are serialised by the
//! layout mutex (one writer per key: the owner window only).
//!
//! Known limitation (design.md §4.1, accepted for v1): a window rebound to
//! another cluster while its 500 ms UI debounce is pending can save the old
//! arrangement under the new key (the key is read at save time); the next
//! save corrects it.
//!
//! Known limitation (CS-H3 H3-16 / OQ-1, documented — deliberately not fixed):
//! a pop-out window keeps its pop-out flag when it is rebound to another
//! cluster; `clear_window` runs only on close. The flag is safe: a flagged
//! window never saves and never owns a layout, so the rebound pop-out cannot
//! write the new cluster's arrangement. Revisit only if pop-outs become
//! rebindable in the UI (no switcher path for a pop-out exists today).

use std::collections::BTreeSet;

use k8x_config::layout_store::{read_layout_bytes, write_layout_bytes};
use k8x_config::settings::{SettingsDirEnv, settings_dir};
use k8x_core::layout::{
    ActivitySeed, ContextLayout, Kind, LayoutDoc, LayoutError, LayoutLoad, LoadStatus, Orientation,
    SaveDecision, SplitLayout, TabLayout, Zone, owner_window, parse_layout_file, sanitize_layout,
};
use serde::{Deserialize, Serialize};
use tauri::{Emitter as _, Manager as _};

use crate::ipc_error::IpcError;
use crate::state::{AppState, LayoutStore};

/// One tab on the wire (mirrors `k8x_core::layout::TabLayout`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WireTab {
    pub kind: String,
    pub namespace: String,
    pub target: String,
    pub zone: String,
    pub group: u8,
}

/// Main-area split on the wire: `orientation` is `"horizontal"` / `"vertical"`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WireSplit {
    pub orientation: String,
    pub ratio: u16,
}

/// One context layout on the wire (mirrors `ContextLayout`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WireLayout {
    pub bottom_visible: bool,
    pub right_visible: bool,
    pub split: Option<WireSplit>,
    pub tabs: Vec<WireTab>,
}

/// The single activity moved by pop-out / re-dock (mirrors `ActivitySeed`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WireSeed {
    pub kind: String,
    pub namespace: String,
    pub target: String,
}

/// Role of the calling window for its context.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LayoutRole {
    Primary,
    Popout,
}

/// Load status; `ReadOnly` = newer file version, never written.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LayoutStatus {
    Ok,
    Defaulted,
    ReadOnly,
}

/// Answer of `layout_get` / `layout_reload` / `layout_reset`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LayoutView {
    pub role: LayoutRole,
    pub status: LayoutStatus,
    pub layout: Option<WireLayout>,
    pub dropped: u32,
    pub generation: u32,
}

/// Answer of `layout_save`; `reason` is `"notOwner"` / `"readOnly"` / `"unbound"`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    pub saved: bool,
    pub reason: Option<String>,
}

/// Core layout -> wire (string enums: `Kind::as_str`, `Zone::as_str`,
/// `"horizontal"` / `"vertical"`).
#[must_use]
pub fn wire_from_layout(layout: &ContextLayout) -> WireLayout {
    WireLayout {
        bottom_visible: layout.bottom_visible,
        right_visible: layout.right_visible,
        split: layout.split.map(|split| WireSplit {
            orientation: match split.orientation {
                Orientation::Horizontal => "horizontal",
                Orientation::Vertical => "vertical",
            }
            .to_owned(),
            ratio: split.ratio,
        }),
        tabs: layout
            .tabs
            .iter()
            .map(|tab| WireTab {
                kind: tab.kind.as_str().to_owned(),
                namespace: tab.namespace.clone(),
                target: tab.target.clone(),
                zone: tab.zone.as_str().to_owned(),
                group: tab.group,
            })
            .collect(),
    }
}

/// Wire (untrusted) -> core: tabs with an unknown kind / zone and a split
/// with an unknown orientation are dropped, then `sanitize_layout` applies
/// the same rules as the file loader (right zone, grammar, caps, ratio
/// clamp, group normalisation). Returns the layout and the number of dropped
/// tabs (a dropped split is not a tab and is not counted).
#[must_use]
pub fn layout_from_wire(layout: WireLayout) -> (ContextLayout, usize) {
    let mut dropped = 0usize;
    let mut tabs = Vec::new();
    for tab in layout.tabs {
        let (Some(kind), Some(zone)) = (Kind::parse(&tab.kind), Zone::parse(&tab.zone)) else {
            dropped += 1;
            continue;
        };
        tabs.push(TabLayout {
            kind,
            namespace: tab.namespace,
            target: tab.target,
            zone,
            group: tab.group,
        });
    }
    let split = layout.split.and_then(|split| {
        let orientation = match split.orientation.as_str() {
            "horizontal" => Some(Orientation::Horizontal),
            "vertical" => Some(Orientation::Vertical),
            _ => None,
        };
        orientation.map(|orientation| SplitLayout {
            orientation,
            ratio: split.ratio,
        })
    });
    let (clean, more) = sanitize_layout(ContextLayout {
        bottom_visible: layout.bottom_visible,
        right_visible: layout.right_visible,
        split,
        tabs,
    });
    (clean, dropped + more)
}

/// Core seed -> wire.
#[must_use]
pub fn wire_from_seed(seed: &ActivitySeed) -> WireSeed {
    WireSeed {
        kind: seed.kind.as_str().to_owned(),
        namespace: seed.namespace.clone(),
        target: seed.target.clone(),
    }
}

/// Wire (untrusted) -> validated core seed (`ActivitySeed::validated`);
/// an unknown kind is `LayoutError::NotMovable`.
///
/// # Errors
/// `LayoutError::NotMovable` for an unknown / session kind or a bad string.
pub fn seed_from_wire(seed: WireSeed) -> Result<ActivitySeed, LayoutError> {
    let kind = Kind::parse(&seed.kind).ok_or(LayoutError::NotMovable)?;
    ActivitySeed::validated(ActivitySeed {
        kind,
        namespace: seed.namespace,
        target: seed.target,
    })
}

/// `Ok` -> `Ok`, `Defaulted(_)` -> `Defaulted`, `NewerVersion` -> `ReadOnly`.
#[must_use]
pub fn layout_status(status: LoadStatus) -> LayoutStatus {
    match status {
        LoadStatus::Ok => LayoutStatus::Ok,
        LoadStatus::Defaulted(_) => LayoutStatus::Defaulted,
        LoadStatus::NewerVersion => LayoutStatus::ReadOnly,
    }
}

/// `Allowed` -> `None` (go on and write); any refusal -> the no-op outcome
/// `SaveOutcome { saved: false, reason }` with `"unbound"` / `"readOnly"` /
/// `"notOwner"`.
#[must_use]
pub fn save_refusal(decision: SaveDecision) -> Option<SaveOutcome> {
    let reason = match decision {
        SaveDecision::Allowed => return None,
        SaveDecision::Unbound => "unbound",
        SaveDecision::ReadOnly => "readOnly",
        SaveDecision::NotOwner => "notOwner",
    };
    Some(SaveOutcome {
        saved: false,
        reason: Some(reason.to_owned()),
    })
}

// ---- commands (design.md §4; all OWNER_ONLY in the F1 inventory) ------------

/// Load (once) and report this window's layout. The key is the window's
/// binding, resolved by Rust; an unbound window gets `layout: None` and is
/// never persisted. A pop-out reports `role: Popout` from its staged flag
/// even before its connect finished.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (poisoned lock, store failure).
#[tauri::command]
#[specta::specta]
pub async fn layout_get(window: tauri::WebviewWindow) -> Result<LayoutView, IpcError> {
    let state = window.state::<AppState>();
    let binding = crate::window::layout_binding(&state, window.label())?;
    let mut guard = lock_layout(&state)?;
    ensure_loaded(&mut guard)?;
    Ok(layout_view(&guard, window.label(), binding.as_deref()))
}

/// Save this window's arrangement under its binding's key — owner only.
/// Anything but `Allowed` is a silent no-op outcome; the file is touched
/// only after `prepare_save`, and the in-memory doc advances only after the
/// write succeeded (`finish_save`). All under the one layout mutex.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (poisoned lock, invalid
/// layout, store failure). A refusal is NOT an error: it is `saved: false`.
#[tauri::command]
#[specta::specta]
pub async fn layout_save(window: tauri::WebviewWindow, layout: WireLayout) -> Result<SaveOutcome, IpcError> {
    let state = window.state::<AppState>();
    // G2 LOW-2: the binding is read under the layout lock (no rebind TOCTOU);
    // G2 MED-1: the file is loaded before any save decision, so an early save
    // can never replace layout.json from an empty in-memory doc.
    let mut guard = lock_layout(&state)?;
    ensure_loaded(&mut guard)?;
    let binding = crate::window::layout_binding(&state, window.label())?;
    let Some(key) = binding else {
        return Ok(SaveOutcome {
            saved: false,
            reason: Some("unbound".to_owned()),
        });
    };
    let bound = crate::window::bound_labels(&state, &key)?;
    if let Some(outcome) = save_refusal(guard.state.save_decision(window.label(), &bound)) {
        return Ok(outcome);
    }
    let (clean, _dropped) = layout_from_wire(layout);
    let prepared = guard.state.prepare_save(&key, clean).map_err(layout_error)?;
    let dir = settings_dir(&SettingsDirEnv::from_process()).map_err(store_error)?;
    write_layout_bytes(&dir, &prepared.bytes).map_err(store_error)?;
    guard.state.finish_save(prepared);
    Ok(SaveOutcome {
        saved: true,
        reason: None,
    })
}

/// Re-read the file. `Defaulted` keeps the last good doc (the UI shows the
/// status); `Ok` replaces it and bumps the generation; `NewerVersion` flips
/// the process read-only.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (poisoned lock, store failure).
#[tauri::command]
#[specta::specta]
pub async fn layout_reload(window: tauri::WebviewWindow) -> Result<LayoutView, IpcError> {
    let state = window.state::<AppState>();
    let binding = crate::window::layout_binding(&state, window.label())?;
    let mut guard = lock_layout(&state)?;
    let load = load_from_disk()?;
    guard.dropped = load.dropped_entries as u32;
    guard.status = guard.state.apply_load(load);
    guard.loaded = true;
    Ok(layout_view(&guard, window.label(), binding.as_deref()))
}

/// Remove only this window key's entry (owner only). The sole way out of the
/// corrupt-file block; a newer-version file stays read-only. A refusal leaves
/// the file untouched and reports the current view.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (unbound window, poisoned
/// lock, store failure).
#[tauri::command]
#[specta::specta]
pub async fn layout_reset(window: tauri::WebviewWindow) -> Result<LayoutView, IpcError> {
    let state = window.state::<AppState>();
    // G2 LOW-2 + MED-1: binding under the layout lock; load before the decision.
    let mut guard = lock_layout(&state)?;
    ensure_loaded(&mut guard)?;
    let binding = crate::window::layout_binding(&state, window.label())?;
    let Some(key) = binding else {
        return Err(invalid("this window is not connected to a cluster"));
    };
    let bound = crate::window::bound_labels(&state, &key)?;
    if save_refusal(guard.state.save_decision(window.label(), &bound)).is_some() {
        return Ok(layout_view(&guard, window.label(), Some(&key)));
    }
    let prepared = guard.state.prepare_reset(&key).map_err(layout_error)?;
    let dir = settings_dir(&SettingsDirEnv::from_process()).map_err(store_error)?;
    write_layout_bytes(&dir, &prepared.bytes).map_err(store_error)?;
    guard.state.finish_save(prepared);
    Ok(layout_view(&guard, window.label(), Some(&key)))
}

/// Move one data tab into a new compact window of the SAME cluster. The
/// caller must be bound and not itself a pop-out; live-session kinds are
/// refused by the core seed rule. The new label is Rust-allocated, staged
/// (pop-out flag + seed) before the webview exists, and never returned: the
/// new window boots through the existing intent + connect path.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (unbound / pop-out caller,
/// immovable seed, window cap, build failure).
#[tauri::command]
#[specta::specta]
pub async fn layout_pop_out(window: tauri::WebviewWindow, seed: WireSeed) -> Result<(), IpcError> {
    let state = window.state::<AppState>();
    let app = window.app_handle().clone();
    let binding = crate::window::layout_binding(&state, window.label())?;
    let Some(cluster) = binding else {
        return Err(invalid("this window is not connected to a cluster"));
    };
    if lock_layout(&state)?.state.is_popout(window.label()) {
        return Err(invalid("a pop-out window cannot pop out another tab"));
    }
    let seed = seed_from_wire(seed).map_err(layout_error)?;
    let activity = seed.kind.as_str();
    let mut staged: Option<String> = None;
    let built =
        crate::window::build_popout_window(&app, &state, window.label(), activity, &cluster, |label| {
            let mut guard = lock_layout(&state)?;
            guard.seeds.put(label, seed).map_err(layout_error)?;
            guard.state.mark_popout(label);
            staged = Some(label.to_owned());
            Ok(())
        });
    if let Err(err) = built {
        // The builder already freed the registry slot; roll the staged layout
        // state back so no ghost pop-out flag or seed slot survives.
        if let Some(label) = staged
            && let Ok(mut guard) = state.layout.lock()
        {
            guard.state.clear_window(&label);
            guard.seeds.remove_window(&label);
        }
        return Err(err);
    }
    Ok(())
}

/// Move one data tab back from this pop-out into the owner window of the
/// same cluster. The seed is stored for the owner, the owner is notified
/// with an empty event (the payload travels through the one-shot slot), then
/// this pop-out is closed (the destroy hook frees its flag and slot).
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (unbound / non-pop-out caller,
/// immovable seed, no owner, delivery or close failure).
#[tauri::command]
#[specta::specta]
pub async fn layout_redock(window: tauri::WebviewWindow, seed: WireSeed) -> Result<(), IpcError> {
    let state = window.state::<AppState>();
    let app = window.app_handle().clone();
    // G2 LOW-2: the binding is read under the layout lock (no rebind TOCTOU).
    let mut guard = lock_layout(&state)?;
    let binding = crate::window::layout_binding(&state, window.label())?;
    let Some(cluster) = binding else {
        return Err(invalid("this window is not connected to a cluster"));
    };
    let seed = seed_from_wire(seed).map_err(layout_error)?;
    if !guard.state.is_popout(window.label()) {
        return Err(invalid("only a pop-out window can re-dock its tab"));
    }
    let bound = crate::window::bound_labels(&state, &cluster)?;
    let others: Vec<String> = bound
        .into_iter()
        .filter(|label| label != window.label())
        .collect();
    let popouts: BTreeSet<String> = others
        .iter()
        .filter(|label| guard.state.is_popout(label))
        .cloned()
        .collect();
    let Some(owner) = owner_window(&others, &popouts) else {
        return Err(invalid("no window of this cluster is left to re-dock into"));
    };
    let owner = owner.to_owned();
    guard.seeds.put(&owner, seed).map_err(layout_error)?;
    drop(guard);
    if app.emit_to(&owner, "k8x://layout-seed", ()).is_err() {
        // NIT-1: delivery failed, the owner will never take this seed — free
        // the slot we just put so no stale hand-over survives the error.
        if let Ok(mut guard) = state.layout.lock() {
            guard.seeds.remove_window(&owner);
        }
        return Err(invalid("the re-dock notification could not be delivered"));
    }
    window
        .close()
        .map_err(|_| invalid("the pop-out window could not be closed"))?;
    Ok(())
}

/// One-shot: take this window's pending seed (pop-out / re-dock hand-over),
/// if any. A second call returns `None`.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message when the lock is poisoned.
#[tauri::command]
#[specta::specta]
pub async fn layout_take_seed(window: tauri::WebviewWindow) -> Result<Option<WireSeed>, IpcError> {
    let state = window.state::<AppState>();
    let mut guard = lock_layout(&state)?;
    Ok(guard.seeds.take(window.label()).map(|seed| wire_from_seed(&seed)))
}

// ---- private glue -----------------------------------------------------------

/// Destroy-hook cleanup (called by `crate::window::release_window` BEFORE it
/// takes the windows lock — lock order layout -> windows): a destroyed
/// window loses its pop-out flag and its pending seed slot. A poisoned lock
/// skips the cleanup only; the slots are bounded and label-keyed, and labels
/// are never reused, so a stale entry can never hit a new window.
pub(crate) fn forget_window(state: &AppState, label: &str) {
    if let Ok(mut guard) = state.layout.lock() {
        guard.state.clear_window(label);
        guard.seeds.remove_window(label);
    }
}

/// The one layout mutex; a poisoned lock is a static error (never unwrap).
fn lock_layout(state: &AppState) -> Result<std::sync::MutexGuard<'_, LayoutStore>, IpcError> {
    state
        .layout
        .lock()
        .map_err(|_| invalid("the layout state is unavailable — restart k8x"))
}

/// Load-once (G2 MED-1): read + parse the file into the store the first time
/// any command needs it, then serve memory. Called under the layout lock by
/// `layout_get`, `layout_save` and `layout_reset` BEFORE any save decision, so
/// an early save/reset can never replace layout.json from an empty in-memory
/// doc (which would skip the newer-version read-only flag and the
/// corrupt-file block). `layout_reload` deliberately re-reads unconditionally.
fn ensure_loaded(store: &mut LayoutStore) -> Result<(), IpcError> {
    if !store.loaded {
        let load = load_from_disk()?;
        store.dropped = load.dropped_entries as u32;
        store.status = store.state.apply_load(load);
        store.loaded = true;
    }
    Ok(())
}

/// Read + parse the file once. The directory comes ONLY from `settings_dir`
/// (cs-31a G2 LOW-2); an absent file is a valid empty document (never a
/// `Defaulted` load, which would block the first save).
fn load_from_disk() -> Result<LayoutLoad, IpcError> {
    let dir = settings_dir(&SettingsDirEnv::from_process()).map_err(store_error)?;
    let bytes = read_layout_bytes(&dir).map_err(store_error)?;
    Ok(match bytes {
        Some(bytes) => parse_layout_file(&bytes),
        None => LayoutLoad {
            doc: LayoutDoc::default(),
            status: LoadStatus::Ok,
            dropped_entries: 0,
        },
    })
}

/// The wire view of the current state for the calling window.
fn layout_view(store: &LayoutStore, label: &str, binding: Option<&str>) -> LayoutView {
    LayoutView {
        role: if store.state.is_popout(label) {
            LayoutRole::Popout
        } else {
            LayoutRole::Primary
        },
        status: layout_status(store.status),
        layout: binding
            .and_then(|key| store.state.layout_for(key))
            .map(wire_from_layout),
        dropped: store.dropped,
        // NIT-5: specta forbids u64 on the wire; the UI compares equality only.
        generation: store.state.generation() as u32,
    }
}

fn invalid(message: &str) -> IpcError {
    IpcError::Invalid {
        message: message.to_owned(),
    }
}

/// Core save-path errors carry static messages only (no key / content echo).
fn layout_error(err: LayoutError) -> IpcError {
    invalid(&err.to_string())
}

/// Store / directory failures are reported statically: never a path, never
/// file content (the cs-31a store itself already refuses untrusted dirs).
fn store_error(_err: k8x_config::ConfigError) -> IpcError {
    invalid("layout storage is unavailable — check the k8x settings directory")
}
