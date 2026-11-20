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

use std::collections::BTreeMap;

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

/// Layout of one cluster context (or of `fleet`).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ContextLayout {
    pub bottom_visible: bool,
    pub right_visible: bool,
    pub split: Option<SplitLayout>,
    pub tabs: Vec<TabLayout>,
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

/// Which tabs are written to disk: only pinned tabs, and never an
/// `inspector` tab even when pinned (DECISIONS #48).
pub fn persistable(_kind: Kind, _pinned: bool) -> bool {
    // STUB — wrong on purpose.
    false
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
