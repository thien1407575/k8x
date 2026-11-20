//! Layout document model + validator (CS-31 slice 31-1, Zone B) — pure, free of
//! tauri/tokio/IO so it is unit-testable here (k8x-app has no test targets —
//! tauri#14580).
//!
//! FROZEN STUB (planner, `[red]`): signatures and constants below are the
//! contract of `openspec/changes/cs-31-layout/design.md` §2. Bodies are safe
//! but deliberately WRONG so `tests/layout_contract.rs` and
//! `tests/layout_seeds.rs` fail on assertions. The implementer replaces the
//! bodies only; it MUST NOT change a signature, constant or public field.
//!
//! Contract summary:
//! - `layout.json` content is UNTRUSTED input on load: byte-capped, parsed
//!   defensively, entries with unknown kind/zone or over-long strings are
//!   dropped one by one, anything structurally wrong falls back to the default
//!   document (never an error, never a panic);
//! - only the whitelisted fields of [`TabLayout`]/[`ContextLayout`] are ever
//!   persisted — no route, filter, selection, session id, object data;
//! - errors are static (never echo a key, name or file content).

use std::collections::{BTreeMap, BTreeSet};

/// Document schema version this build reads and writes.
pub const LAYOUT_VERSION: u32 = 1;
/// Hard cap on the file bytes parsed or produced.
pub const MAX_LAYOUT_FILE_BYTES: usize = 256 * 1024;
/// Max number of `layouts` keys kept (cluster contexts + `fleet`).
pub const MAX_LAYOUT_KEYS: usize = 64;
/// Max chars of a layout key / namespace (DNS-1123 ceiling, same as the TS side).
pub const MAX_LAYOUT_NAME_CHARS: usize = 253;
/// Max chars of a tab `target`.
pub const MAX_LAYOUT_TARGET_CHARS: usize = 512;
/// Max tabs kept per zone (mirrors `MAX_TABS_PER_ZONE` in `ui/src/lib/shell`).
pub const MAX_TABS_PER_ZONE: usize = 20;
/// Split divider bounds, in permille of the main area (`200..=800`).
pub const SPLIT_RATIO_MIN: u16 = 200;
/// See [`SPLIT_RATIO_MIN`].
pub const SPLIT_RATIO_MAX: u16 = 800;
/// Layout key of fleet (multi-cluster) windows.
pub const FLEET_KEY: &str = "fleet";
/// Max entries held in [`ActivitySeeds`] at once.
pub const MAX_PENDING_SEEDS: usize = 8;

/// Closed set mirroring `ACTIVITY_KINDS` in `ui/src/lib/shell/activity.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Overview,
    Workloads,
    Resources,
    Inspector,
    Yaml,
    Diff,
    Logs,
    Terminal,
    Sessions,
    Settings,
    Topology,
    Ai,
}

impl Kind {
    /// Wire name (`"workloads"`, …) — identical to the TS `ActivityKind` string.
    pub fn as_str(self) -> &'static str {
        // STUB — wrong on purpose.
        ""
    }

    /// Parse a wire name; `None` for anything outside the closed set.
    pub fn parse(_name: &str) -> Option<Kind> {
        // STUB — wrong on purpose.
        None
    }

    /// Live-session kinds (`logs`, `terminal`): never movable between windows
    /// while sessions are window-scoped (02-conventions interim rule).
    pub fn is_session(self) -> bool {
        // STUB — wrong on purpose.
        false
    }
}

/// Tab-holding zones (`ZONES` in the TS side; no `left` zone in this change).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Zone {
    Main,
    Bottom,
    Right,
}

impl Zone {
    /// Wire name (`"main"`, `"bottom"`, `"right"`).
    pub fn as_str(self) -> &'static str {
        // STUB — wrong on purpose.
        ""
    }

    /// Parse a wire name; `None` for anything else.
    pub fn parse(_name: &str) -> Option<Zone> {
        // STUB — wrong on purpose.
        None
    }
}

/// One persisted tab. The cluster is NOT stored: it is the `layouts` key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TabLayout {
    pub kind: Kind,
    /// `"*"` = all namespaces.
    pub namespace: String,
    pub target: String,
    pub zone: Zone,
    /// Split group inside `main` (`0` primary, `1` secondary). Always `0`
    /// outside `main` and whenever the layout has no split.
    pub group: u8,
}

/// Direction of the main-area split.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Orientation {
    /// Groups side by side.
    Horizontal,
    /// Groups stacked.
    Vertical,
}

/// Main-area split: two groups, one divider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SplitLayout {
    pub orientation: Orientation,
    /// Divider position in permille, clamped to `SPLIT_RATIO_MIN..=SPLIT_RATIO_MAX`.
    pub ratio: u16,
}

/// Layout of one cluster context (or of `fleet`). The default shows every
/// zone (like the TS `readVisible` fallback: a missing or invalid visibility
/// is `true`), has no split and no tabs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContextLayout {
    pub bottom_visible: bool,
    pub right_visible: bool,
    pub split: Option<SplitLayout>,
    pub tabs: Vec<TabLayout>,
}

impl Default for ContextLayout {
    fn default() -> Self {
        Self {
            bottom_visible: true,
            right_visible: true,
            split: None,
            tabs: Vec::new(),
        }
    }
}

/// The whole `layout.json`, keyed by cluster context / `fleet` — never by window id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LayoutDoc {
    pub version: u32,
    pub layouts: BTreeMap<String, ContextLayout>,
}

impl Default for LayoutDoc {
    fn default() -> Self {
        Self {
            version: LAYOUT_VERSION,
            layouts: BTreeMap::new(),
        }
    }
}

/// Why a file was replaced by the default document.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadFailure {
    /// More than [`MAX_LAYOUT_FILE_BYTES`].
    TooLarge,
    /// Not valid UTF-8 / JSON.
    NotJson,
    /// JSON but not an object with the expected top-level shape.
    BadShape,
}

/// Result class of [`parse_layout_file`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadStatus {
    /// Parsed (possibly with dropped entries — see `dropped_entries`).
    Ok,
    /// Replaced by the default document; the caller keeps its last good doc
    /// when it has one and shows an actionable error.
    Defaulted(LoadFailure),
    /// `version` is newer than [`LAYOUT_VERSION`]: default doc, and the file
    /// must NEVER be overwritten (read-only, like settings `newerVersion`).
    NewerVersion,
}

/// Outcome of loading untrusted file bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LayoutLoad {
    pub doc: LayoutDoc,
    pub status: LoadStatus,
    /// Tabs / keys dropped because they failed validation.
    pub dropped_entries: usize,
}

/// Static, secret-free errors of the save path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum LayoutError {
    #[error("layout key is not valid")]
    InvalidKey,
    #[error("too many layouts are stored - reset the layout")]
    TooManyKeys,
    #[error("layout is too large to save - close some tabs")]
    TooLarge,
    #[error("too many pending window transfers - try again")]
    TooManySeeds,
    #[error("this tab cannot be moved to another window")]
    NotMovable,
}

/// `true` for a legal `layouts` key: non-empty, `<= MAX_LAYOUT_NAME_CHARS`
/// chars, no control characters, no leading/trailing whitespace.
pub fn is_valid_layout_key(_key: &str) -> bool {
    // STUB — wrong on purpose.
    false
}

/// Which tabs are written to disk: only pinned tabs, and never a tab of the
/// `right` zone (the Inspector zone) even when pinned — "Inspector pins are
/// not persisted" (DECISIONS #48, CS-26 R-26-6). Main-zone pins persist.
/// The same rule drops `right`-zone entries found in a file at load.
pub fn persistable(_zone: Zone, _pinned: bool) -> bool {
    // STUB — wrong on purpose.
    false
}

/// Ordering key of a window label: `main` = 0, canonical `cw-<n>` = `n`
/// (numeric, so `cw-10` sorts after `cw-2`), anything else `None`.
pub fn window_order(_label: &str) -> Option<u64> {
    // STUB — wrong on purpose.
    None
}

/// The owner among the windows bound to one cluster: the lowest
/// [`window_order`] that is not a pop-out. Labels with no order are ignored.
pub fn owner_window<'a>(_bound: &'a [String], _popouts: &BTreeSet<String>) -> Option<&'a str> {
    // STUB — wrong on purpose.
    None
}

/// Whether a window may write its cluster's layout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveDecision {
    /// Owner of a bound cluster and the file is writable.
    Allowed,
    /// Window is not in the bound set (no binding).
    Unbound,
    /// File is read-only (newer schema version).
    ReadOnly,
    /// Another window owns the key, or this window is a pop-out.
    NotOwner,
}

/// A save computed but not yet committed: write `bytes`, and only after the
/// write succeeded hand it to [`LayoutState::finish_save`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedSave {
    pub bytes: Vec<u8>,
    doc: LayoutDoc,
}

/// In-memory layout state of the app (the bookkeeping `k8x-app` keeps behind
/// one mutex): the last good document, the read-only flag, a generation
/// counter and the set of pop-out window labels. Pure — no IO.
#[derive(Debug)]
pub struct LayoutState {
    doc: LayoutDoc,
    writable: bool,
    generation: u64,
    popouts: BTreeSet<String>,
}

impl LayoutState {
    /// Empty state: default doc, writable, generation 0, no pop-outs.
    pub fn new() -> Self {
        Self {
            doc: LayoutDoc::default(),
            writable: true,
            generation: 0,
            popouts: BTreeSet::new(),
        }
    }

    /// `false` after a [`LoadStatus::NewerVersion`] load, until a later `Ok` load.
    pub fn writable(&self) -> bool {
        // STUB — wrong on purpose.
        !self.writable
    }

    /// Bumped by [`LayoutState::finish_save`] and by an `Ok` load.
    pub fn generation(&self) -> u64 {
        // STUB — wrong on purpose.
        self.generation.wrapping_add(7)
    }

    /// The last good document.
    pub fn doc(&self) -> &LayoutDoc {
        &self.doc
    }

    /// The layout stored for `key`, if any.
    pub fn layout_for(&self, _key: &str) -> Option<&ContextLayout> {
        // STUB — wrong on purpose.
        None
    }

    /// Fold in a load: `Ok` replaces the doc, sets writable and bumps the
    /// generation; `Defaulted(_)` keeps the current doc (last good) and
    /// changes nothing else; `NewerVersion` keeps the doc and clears
    /// `writable`. Returns the load's status.
    pub fn apply_load(&mut self, load: LayoutLoad) -> LoadStatus {
        // STUB — wrong on purpose.
        let _ = &load.doc;
        load.status
    }

    /// Flag `window` as a pop-out (never an owner, never saves).
    pub fn mark_popout(&mut self, _window: &str) {
        // STUB — wrong on purpose.
        let _ = &mut self.popouts;
    }

    /// Forget `window` (called when it is destroyed). Idempotent.
    pub fn clear_window(&mut self, _window: &str) {}

    /// Whether `window` is flagged as a pop-out.
    pub fn is_popout(&self, window: &str) -> bool {
        // STUB — wrong on purpose.
        !self.popouts.contains(window)
    }

    /// Decide whether `window` may save. `bound` = labels of every window
    /// bound to the window's cluster (the window itself included when it is
    /// bound). Order of checks: `Unbound` (window not in `bound`), `ReadOnly`,
    /// `NotOwner`, else `Allowed`.
    pub fn save_decision(&self, _window: &str, _bound: &[String]) -> SaveDecision {
        // STUB — wrong on purpose.
        SaveDecision::Unbound
    }

    /// Compute the save of `layout` under `key` without touching the state:
    /// sanitize + [`update_layout`] on a copy, then [`serialize_layout_file`].
    pub fn prepare_save(&self, _key: &str, _layout: ContextLayout) -> Result<PreparedSave, LayoutError> {
        // STUB — wrong on purpose.
        Err(LayoutError::InvalidKey)
    }

    /// Like [`LayoutState::prepare_save`] but removes `key`'s entry.
    pub fn prepare_reset(&self, _key: &str) -> Result<PreparedSave, LayoutError> {
        // STUB — wrong on purpose.
        Err(LayoutError::InvalidKey)
    }

    /// Install a prepared save (call only after the file write succeeded):
    /// replaces the doc and bumps the generation by exactly one.
    pub fn finish_save(&mut self, prepared: PreparedSave) {
        // STUB — wrong on purpose.
        let _ = &prepared.doc;
    }
}

impl Default for LayoutState {
    fn default() -> Self {
        Self::new()
    }
}

/// Validate untrusted file bytes. Total function: never panics, never errors.
pub fn parse_layout_file(_bytes: &[u8]) -> LayoutLoad {
    // STUB — wrong on purpose.
    LayoutLoad {
        doc: LayoutDoc::default(),
        status: LoadStatus::Ok,
        dropped_entries: 0,
    }
}

/// Re-validate a layout produced by the UI before it is stored: drops tabs
/// that break the rules of [`parse_layout_file`], clamps the split ratio,
/// forces `group = 0` outside `main` / without a split. Returns the cleaned
/// layout and the number of dropped tabs.
pub fn sanitize_layout(layout: ContextLayout) -> (ContextLayout, usize) {
    // STUB — wrong on purpose.
    (ContextLayout::default(), layout.tabs.len())
}

/// Replace the entry of `key` in `doc` with the sanitized `layout`.
pub fn update_layout(_doc: &mut LayoutDoc, _key: &str, _layout: ContextLayout) -> Result<(), LayoutError> {
    // STUB — wrong on purpose.
    Err(LayoutError::InvalidKey)
}

/// Serialize `doc` (whitelisted fields only, deterministic key order).
pub fn serialize_layout_file(_doc: &LayoutDoc) -> Result<Vec<u8>, LayoutError> {
    // STUB — wrong on purpose.
    Ok(Vec::new())
}

/// Descriptor of the single activity that moves between windows (pop-out /
/// re-dock). Carries NO cluster id: the destination cluster is the binding of
/// the source window, resolved by Rust (DECISIONS #34).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActivitySeed {
    pub kind: Kind,
    pub namespace: String,
    pub target: String,
}

impl ActivitySeed {
    /// Validate a seed coming from the webview: closed kind, bounded strings,
    /// and not a live-session kind ([`Kind::is_session`]).
    pub fn validated(_seed: ActivitySeed) -> Result<ActivitySeed, LayoutError> {
        // STUB — wrong on purpose.
        Err(LayoutError::NotMovable)
    }
}

/// One-shot hand-over slots, one per destination window label (bounded).
#[derive(Debug, Default)]
pub struct ActivitySeeds {
    slots: BTreeMap<String, ActivitySeed>,
}

impl ActivitySeeds {
    /// Empty set.
    pub fn new() -> Self {
        Self::default()
    }

    /// Store `seed` for `window` (replaces a previous slot of the same window).
    pub fn put(&mut self, _window: &str, _seed: ActivitySeed) -> Result<(), LayoutError> {
        // STUB — wrong on purpose.
        Err(LayoutError::TooManySeeds)
    }

    /// Take (and clear) the slot of `window`.
    pub fn take(&mut self, _window: &str) -> Option<ActivitySeed> {
        // STUB — wrong on purpose.
        None
    }

    /// Drop the slot of a closed window.
    pub fn remove_window(&mut self, _window: &str) {}

    /// Number of pending slots.
    pub fn len(&self) -> usize {
        self.slots.len()
    }

    /// `true` when no slot is pending.
    pub fn is_empty(&self) -> bool {
        self.slots.is_empty()
    }
}
