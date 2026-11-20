//! Layout document model + validator (CS-31 slice 31-1, Zone B) — pure, free of
//! tauri/tokio/IO so it is unit-testable here (k8x-app has no test targets —
//! tauri#14580).
//!
//! The signatures, constants and public fields below are the frozen contract of
//! `openspec/changes/cs-31-layout/design.md` §2. Only bodies (plus private
//! helpers / private fields) are implemented here.
//!
//! Contract summary:
//! - `layout.json` content is UNTRUSTED input on load: byte-capped, parsed
//!   defensively (depth-safe), entries with unknown kind/zone, a hostile
//!   charset or over-long strings are dropped one by one, anything structurally
//!   wrong falls back to the default document (never an error, never a panic);
//! - only the whitelisted fields of [`TabLayout`]/[`ContextLayout`] are ever
//!   persisted — no route, filter, selection, session id, object data;
//! - errors are static (never echo a key, name or file content);
//! - a corrupt file is never silently replaced: after a `Defaulted` load the
//!   store blocks saves until an explicit, committed reset (LOW-1); a
//!   newer-version file is read-only for the process.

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
        match self {
            Kind::Overview => "overview",
            Kind::Workloads => "workloads",
            Kind::Resources => "resources",
            Kind::Inspector => "inspector",
            Kind::Yaml => "yaml",
            Kind::Diff => "diff",
            Kind::Logs => "logs",
            Kind::Terminal => "terminal",
            Kind::Sessions => "sessions",
            Kind::Settings => "settings",
            Kind::Topology => "topology",
            Kind::Ai => "ai",
        }
    }

    /// Parse a wire name; `None` for anything outside the closed set.
    pub fn parse(name: &str) -> Option<Kind> {
        match name {
            "overview" => Some(Kind::Overview),
            "workloads" => Some(Kind::Workloads),
            "resources" => Some(Kind::Resources),
            "inspector" => Some(Kind::Inspector),
            "yaml" => Some(Kind::Yaml),
            "diff" => Some(Kind::Diff),
            "logs" => Some(Kind::Logs),
            "terminal" => Some(Kind::Terminal),
            "sessions" => Some(Kind::Sessions),
            "settings" => Some(Kind::Settings),
            "topology" => Some(Kind::Topology),
            "ai" => Some(Kind::Ai),
            _ => None,
        }
    }

    /// Live-session kinds (`logs`, `terminal`): never movable between windows
    /// while sessions are window-scoped (02-conventions interim rule).
    pub fn is_session(self) -> bool {
        matches!(self, Kind::Logs | Kind::Terminal)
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
        match self {
            Zone::Main => "main",
            Zone::Bottom => "bottom",
            Zone::Right => "right",
        }
    }

    /// Parse a wire name; `None` for anything else.
    pub fn parse(name: &str) -> Option<Zone> {
        match name {
            "main" => Some(Zone::Main),
            "bottom" => Some(Zone::Bottom),
            "right" => Some(Zone::Right),
            _ => None,
        }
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

/// Bidi / format characters rejected everywhere in untrusted layout strings
/// (MED-1 / MED-2): U+202A–202E, U+2066–2069, U+200E/F, U+2028/2029, U+FEFF.
fn is_bidi_or_format(c: char) -> bool {
    matches!(
        c,
        '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{200E}'
            | '\u{200F}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{FEFF}'
    )
}

/// `true` for a legal `layouts` key: non-empty, `<= MAX_LAYOUT_NAME_CHARS`
/// **bytes**, no control characters, no bidi/format characters, and nothing
/// `trim()` would strip at either end (MED-2). `/`, `:`, dots and non-ASCII
/// letters stay valid (EKS ARNs, GKE names). The key is only a JSON map key —
/// nothing here builds a path from it.
pub fn is_valid_layout_key(key: &str) -> bool {
    if key.is_empty() || key.len() > MAX_LAYOUT_NAME_CHARS {
        return false;
    }
    if key.trim() != key {
        return false;
    }
    !key.chars().any(|c| c.is_control() || is_bidi_or_format(c))
}

/// Which tabs are written to disk: only pinned tabs, and never a tab of the
/// `right` zone (the Inspector zone) even when pinned — "Inspector pins are
/// not persisted" (DECISIONS #48, CS-26 R-26-6). Main-zone pins persist.
/// The same rule drops `right`-zone entries found in a file at load.
pub fn persistable(zone: Zone, pinned: bool) -> bool {
    pinned && zone != Zone::Right
}

/// Ordering key of a window label: `main` = 0, canonical `cw-<n>` = `n`
/// (numeric, so `cw-10` sorts after `cw-2`), anything else `None`. Canonical
/// `cw-<n>` has no leading zero and `n >= 1`.
pub fn window_order(label: &str) -> Option<u64> {
    if label == "main" {
        return Some(0);
    }
    let digits = label.strip_prefix("cw-")?;
    if digits.is_empty() || digits.starts_with('0') {
        return None;
    }
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u64>().ok()
}

/// The owner among the windows bound to one cluster: the lowest
/// [`window_order`] that is not a pop-out. Labels with no order are ignored.
pub fn owner_window<'a>(bound: &'a [String], popouts: &BTreeSet<String>) -> Option<&'a str> {
    bound
        .iter()
        .filter(|label| !popouts.contains(*label))
        .filter_map(|label| window_order(label).map(|order| (order, label.as_str())))
        .min_by_key(|(order, _)| *order)
        .map(|(_, label)| label)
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
    /// `true` for a reset: only a committed reset lifts the corrupt-file block.
    reset: bool,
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
    /// LOW-1 corrupt-file block: set by a `Defaulted` load, lifted only by a
    /// committed reset or a later `Ok` load. Distinct from `writable` (which
    /// tracks the newer-version flag) so `writable()` keeps its frozen meaning.
    blocked: bool,
}

impl LayoutState {
    /// Empty state: default doc, writable, generation 0, no pop-outs.
    pub fn new() -> Self {
        Self {
            doc: LayoutDoc::default(),
            writable: true,
            generation: 0,
            popouts: BTreeSet::new(),
            blocked: false,
        }
    }

    /// `false` after a [`LoadStatus::NewerVersion`] load, until a later `Ok` load.
    pub fn writable(&self) -> bool {
        self.writable
    }

    /// Bumped by [`LayoutState::finish_save`] and by an `Ok` load.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// The last good document.
    pub fn doc(&self) -> &LayoutDoc {
        &self.doc
    }

    /// The layout stored for `key`, if any.
    pub fn layout_for(&self, key: &str) -> Option<&ContextLayout> {
        self.doc.layouts.get(key)
    }

    /// Fold in a load: `Ok` replaces the doc, sets writable and bumps the
    /// generation; `Defaulted(_)` keeps the current doc (last good) and
    /// changes nothing else; `NewerVersion` keeps the doc and clears
    /// `writable`. Returns the load's status.
    pub fn apply_load(&mut self, load: LayoutLoad) -> LoadStatus {
        match load.status {
            LoadStatus::Ok => {
                self.doc = load.doc;
                self.writable = true;
                // OQ-18: a valid on-disk file lifts the corrupt-file block.
                self.blocked = false;
                self.generation = self.generation.wrapping_add(1);
            }
            LoadStatus::Defaulted(_) => {
                // Keep the last good doc + generation; block saves (LOW-1).
                self.blocked = true;
            }
            LoadStatus::NewerVersion => {
                // Keep the doc; read-only for the process. A reset cannot lift
                // this (only a later `Ok` load can).
                self.writable = false;
            }
        }
        load.status
    }

    /// Flag `window` as a pop-out (never an owner, never saves).
    pub fn mark_popout(&mut self, window: &str) {
        self.popouts.insert(window.to_owned());
    }

    /// Forget `window` (called when it is destroyed). Idempotent.
    pub fn clear_window(&mut self, window: &str) {
        self.popouts.remove(window);
    }

    /// Whether `window` is flagged as a pop-out.
    pub fn is_popout(&self, window: &str) -> bool {
        self.popouts.contains(window)
    }

    /// Decide whether `window` may save. `bound` = labels of every window
    /// bound to the window's cluster (the window itself included when it is
    /// bound). Order of checks: `Unbound` (window not in `bound`), `ReadOnly`,
    /// `NotOwner`, else `Allowed`.
    pub fn save_decision(&self, window: &str, bound: &[String]) -> SaveDecision {
        if !bound.iter().any(|label| label == window) {
            return SaveDecision::Unbound;
        }
        if !self.writable || self.blocked {
            return SaveDecision::ReadOnly;
        }
        match owner_window(bound, &self.popouts) {
            Some(owner) if owner == window => SaveDecision::Allowed,
            _ => SaveDecision::NotOwner,
        }
    }

    /// Compute the save of `layout` under `key` without touching the state:
    /// sanitize + [`update_layout`] on a copy, then [`serialize_layout_file`].
    pub fn prepare_save(&self, key: &str, layout: ContextLayout) -> Result<PreparedSave, LayoutError> {
        let mut doc = self.doc.clone();
        update_layout(&mut doc, key, layout)?;
        let bytes = serialize_layout_file(&doc)?;
        Ok(PreparedSave {
            bytes,
            doc,
            reset: false,
        })
    }

    /// Like [`LayoutState::prepare_save`] but removes `key`'s entry.
    pub fn prepare_reset(&self, key: &str) -> Result<PreparedSave, LayoutError> {
        if !is_valid_layout_key(key) {
            return Err(LayoutError::InvalidKey);
        }
        let mut doc = self.doc.clone();
        doc.layouts.remove(key);
        let bytes = serialize_layout_file(&doc)?;
        Ok(PreparedSave {
            bytes,
            doc,
            reset: true,
        })
    }

    /// Install a prepared save (call only after the file write succeeded):
    /// replaces the doc and bumps the generation by exactly one.
    pub fn finish_save(&mut self, prepared: PreparedSave) {
        self.doc = prepared.doc;
        self.generation = self.generation.wrapping_add(1);
        if prepared.reset {
            // Only a committed reset lifts the corrupt-file block (LOW-1). It
            // never restores `writable` (a newer-version file stays read-only).
            self.blocked = false;
        }
    }
}

impl Default for LayoutState {
    fn default() -> Self {
        Self::new()
    }
}

/// A default-document load result for the given failure class.
fn defaulted(failure: LoadFailure) -> LayoutLoad {
    LayoutLoad {
        doc: LayoutDoc::default(),
        status: LoadStatus::Defaulted(failure),
        dropped_entries: 0,
    }
}

/// MED-1 namespace grammar: `"*"` or a lowercase DNS-1123 *charset* string
/// (`[a-z0-9-]`, alphanumeric at both ends), `<= MAX_LAYOUT_NAME_CHARS` chars
/// (OQ-17: charset + the existing 253 cap, not a 63-char label cap). The
/// ASCII whitelist inherently excludes whitespace, control and bidi/format
/// characters. Hand-written char loop — no regex.
fn valid_namespace(ns: &str) -> bool {
    if ns == "*" {
        return true;
    }
    let len = ns.chars().count();
    if len == 0 || len > MAX_LAYOUT_NAME_CHARS {
        return false;
    }
    if !ns.chars().all(|c| matches!(c, 'a'..='z' | '0'..='9' | '-')) {
        return false;
    }
    let alphanumeric = |c: char| matches!(c, 'a'..='z' | '0'..='9');
    match (ns.chars().next(), ns.chars().last()) {
        (Some(first), Some(last)) => alphanumeric(first) && alphanumeric(last),
        _ => false,
    }
}

/// MED-1 target grammar: `/`-separated segments of `[A-Za-z0-9._:-]`, no
/// segment empty or equal to `.` / `..`, `<= MAX_LAYOUT_TARGET_CHARS` chars.
/// The ASCII whitelist inherently excludes whitespace, control, bidi/format
/// characters and never allows `?` or `#`. Hand-written char loop — no regex.
fn valid_target(target: &str) -> bool {
    let len = target.chars().count();
    if len == 0 || len > MAX_LAYOUT_TARGET_CHARS {
        return false;
    }
    if !target
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-' | '/'))
    {
        return false;
    }
    for segment in target.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return false;
        }
    }
    true
}

/// Apply the shared tab rules to a candidate list: drop non-persistable
/// (`right`-zone) tabs, tabs with an invalid namespace/target charset, and
/// per-zone overflow; normalise `group` to `0` outside `main` / without a split
/// and clamp `>= 2` to `0`. Returns the kept tabs and the number dropped. Used
/// identically by the file loader and the UI save path (MED-1).
fn retain_tabs(tabs: Vec<TabLayout>, has_split: bool) -> (Vec<TabLayout>, usize) {
    let mut kept: Vec<TabLayout> = Vec::new();
    let mut dropped = 0usize;
    let mut main_n = 0usize;
    let mut bottom_n = 0usize;
    for mut tab in tabs {
        if !persistable(tab.zone, true) {
            dropped += 1;
            continue;
        }
        if !valid_namespace(&tab.namespace) || !valid_target(&tab.target) {
            dropped += 1;
            continue;
        }
        let full = match tab.zone {
            Zone::Main => main_n >= MAX_TABS_PER_ZONE,
            Zone::Bottom => bottom_n >= MAX_TABS_PER_ZONE,
            Zone::Right => true,
        };
        if full {
            dropped += 1;
            continue;
        }
        if tab.zone != Zone::Main || !has_split {
            tab.group = 0;
        }
        if tab.group >= 2 {
            tab.group = 0;
        }
        match tab.zone {
            Zone::Main => main_n += 1,
            Zone::Bottom => bottom_n += 1,
            Zone::Right => {}
        }
        kept.push(tab);
    }
    (kept, dropped)
}

/// Extract a tab's raw fields from untrusted JSON. `None` when the value is not
/// an object or a required field is missing / has an unknown kind or zone; the
/// charset / persistability / cap rules are applied later by [`retain_tabs`].
fn parse_tab_raw(value: &serde_json::Value) -> Option<TabLayout> {
    let obj = value.as_object()?;
    let kind = obj.get("kind").and_then(|v| v.as_str()).and_then(Kind::parse)?;
    let zone = obj.get("zone").and_then(|v| v.as_str()).and_then(Zone::parse)?;
    let namespace = obj.get("namespace").and_then(|v| v.as_str())?.to_owned();
    let target = obj.get("target").and_then(|v| v.as_str())?.to_owned();
    let group = obj.get("group").and_then(|v| v.as_u64()).unwrap_or(0);
    let group = if group >= 2 { 0 } else { group as u8 };
    Some(TabLayout {
        kind,
        namespace,
        target,
        zone,
        group,
    })
}

/// Parse the optional `split`. An unknown orientation (or a non-object split)
/// drops the split but keeps the layout, and is NOT counted as a dropped entry.
/// The ratio is clamped to the divider bounds.
fn parse_split(value: Option<&serde_json::Value>) -> Option<SplitLayout> {
    let obj = value?.as_object()?;
    let orientation = match obj.get("orientation").and_then(|v| v.as_str())? {
        "horizontal" => Orientation::Horizontal,
        "vertical" => Orientation::Vertical,
        _ => return None,
    };
    let ratio = obj.get("ratio").and_then(|v| v.as_u64()).unwrap_or(500);
    let ratio = ratio.clamp(u64::from(SPLIT_RATIO_MIN), u64::from(SPLIT_RATIO_MAX)) as u16;
    Some(SplitLayout { orientation, ratio })
}

/// Parse one context layout object, counting dropped tabs. Missing / invalid
/// visibility defaults to `true`, missing / non-array `tabs` to empty (neither
/// counted), matching the TS `readVisible` fallback.
fn parse_context(obj: &serde_json::Map<String, serde_json::Value>) -> (ContextLayout, usize) {
    let bottom_visible = obj.get("bottomVisible").and_then(|v| v.as_bool()).unwrap_or(true);
    let right_visible = obj.get("rightVisible").and_then(|v| v.as_bool()).unwrap_or(true);
    let split = parse_split(obj.get("split"));
    let has_split = split.is_some();
    let mut dropped = 0usize;
    let mut candidates: Vec<TabLayout> = Vec::new();
    if let Some(tabs) = obj.get("tabs").and_then(|v| v.as_array()) {
        for value in tabs {
            match parse_tab_raw(value) {
                Some(tab) => candidates.push(tab),
                None => dropped += 1,
            }
        }
    }
    let (tabs, more) = retain_tabs(candidates, has_split);
    dropped += more;
    (
        ContextLayout {
            bottom_visible,
            right_visible,
            split,
            tabs,
        },
        dropped,
    )
}

/// Validate untrusted file bytes. Total function: never panics, never errors.
/// Depth-safe: `serde_json`'s default recursion limit (128) rejects over-deep
/// nesting before it can overflow the stack; the parsed [`serde_json::Value`]
/// is then walked by hand so one bad tab never fails the whole file.
pub fn parse_layout_file(bytes: &[u8]) -> LayoutLoad {
    if bytes.len() > MAX_LAYOUT_FILE_BYTES {
        return defaulted(LoadFailure::TooLarge);
    }
    let value: serde_json::Value = match serde_json::from_slice(bytes) {
        Ok(value) => value,
        Err(_) => return defaulted(LoadFailure::NotJson),
    };
    let Some(top) = value.as_object() else {
        return defaulted(LoadFailure::BadShape);
    };
    let Some(layouts) = top.get("layouts").and_then(|v| v.as_object()) else {
        return defaulted(LoadFailure::BadShape);
    };
    let Some(version) = top.get("version").and_then(|v| v.as_u64()) else {
        return defaulted(LoadFailure::BadShape);
    };
    if version > u64::from(LAYOUT_VERSION) {
        return LayoutLoad {
            doc: LayoutDoc::default(),
            status: LoadStatus::NewerVersion,
            dropped_entries: 0,
        };
    }
    let mut doc = LayoutDoc {
        version: LAYOUT_VERSION,
        layouts: BTreeMap::new(),
    };
    let mut dropped = 0usize;
    for (key, value) in layouts {
        if !is_valid_layout_key(key) {
            dropped += 1;
            continue;
        }
        if doc.layouts.len() >= MAX_LAYOUT_KEYS {
            dropped += 1;
            continue;
        }
        let Some(obj) = value.as_object() else {
            dropped += 1;
            continue;
        };
        let (layout, tab_drops) = parse_context(obj);
        dropped += tab_drops;
        doc.layouts.insert(key.clone(), layout);
    }
    LayoutLoad {
        doc,
        status: LoadStatus::Ok,
        dropped_entries: dropped,
    }
}

/// Re-validate a layout produced by the UI before it is stored: drops tabs
/// that break the rules of [`parse_layout_file`], clamps the split ratio,
/// forces `group = 0` outside `main` / without a split. Returns the cleaned
/// layout and the number of dropped tabs.
pub fn sanitize_layout(layout: ContextLayout) -> (ContextLayout, usize) {
    let has_split = layout.split.is_some();
    let split = layout.split.map(|s| SplitLayout {
        orientation: s.orientation,
        ratio: s.ratio.clamp(SPLIT_RATIO_MIN, SPLIT_RATIO_MAX),
    });
    let (tabs, dropped) = retain_tabs(layout.tabs, has_split);
    (
        ContextLayout {
            bottom_visible: layout.bottom_visible,
            right_visible: layout.right_visible,
            split,
            tabs,
        },
        dropped,
    )
}

/// Replace the entry of `key` in `doc` with the sanitized `layout`.
pub fn update_layout(doc: &mut LayoutDoc, key: &str, layout: ContextLayout) -> Result<(), LayoutError> {
    if !is_valid_layout_key(key) {
        return Err(LayoutError::InvalidKey);
    }
    let is_new = !doc.layouts.contains_key(key);
    if is_new && doc.layouts.len() >= MAX_LAYOUT_KEYS {
        return Err(LayoutError::TooManyKeys);
    }
    let (clean, _dropped) = sanitize_layout(layout);
    doc.layouts.insert(key.to_owned(), clean);
    Ok(())
}

/// Serialize `doc` (whitelisted fields only, deterministic key order). The
/// output never exceeds [`MAX_LAYOUT_FILE_BYTES`].
pub fn serialize_layout_file(doc: &LayoutDoc) -> Result<Vec<u8>, LayoutError> {
    let mut layouts = serde_json::Map::new();
    for (key, ctx) in &doc.layouts {
        let mut entry = serde_json::Map::new();
        entry.insert(
            "bottomVisible".to_owned(),
            serde_json::Value::Bool(ctx.bottom_visible),
        );
        entry.insert(
            "rightVisible".to_owned(),
            serde_json::Value::Bool(ctx.right_visible),
        );
        if let Some(split) = &ctx.split {
            let mut s = serde_json::Map::new();
            let orientation = match split.orientation {
                Orientation::Horizontal => "horizontal",
                Orientation::Vertical => "vertical",
            };
            s.insert(
                "orientation".to_owned(),
                serde_json::Value::String(orientation.to_owned()),
            );
            s.insert("ratio".to_owned(), serde_json::Value::Number(split.ratio.into()));
            entry.insert("split".to_owned(), serde_json::Value::Object(s));
        }
        let mut tabs = Vec::new();
        for tab in &ctx.tabs {
            let mut t = serde_json::Map::new();
            t.insert(
                "kind".to_owned(),
                serde_json::Value::String(tab.kind.as_str().to_owned()),
            );
            t.insert(
                "namespace".to_owned(),
                serde_json::Value::String(tab.namespace.clone()),
            );
            t.insert("target".to_owned(), serde_json::Value::String(tab.target.clone()));
            t.insert(
                "zone".to_owned(),
                serde_json::Value::String(tab.zone.as_str().to_owned()),
            );
            t.insert("group".to_owned(), serde_json::Value::Number(tab.group.into()));
            tabs.push(serde_json::Value::Object(t));
        }
        entry.insert("tabs".to_owned(), serde_json::Value::Array(tabs));
        layouts.insert(key.clone(), serde_json::Value::Object(entry));
    }
    let mut top = serde_json::Map::new();
    top.insert(
        "version".to_owned(),
        serde_json::Value::Number(doc.version.into()),
    );
    top.insert("layouts".to_owned(), serde_json::Value::Object(layouts));
    let bytes = serde_json::to_vec(&serde_json::Value::Object(top)).map_err(|_| LayoutError::TooLarge)?;
    if bytes.len() > MAX_LAYOUT_FILE_BYTES {
        return Err(LayoutError::TooLarge);
    }
    Ok(bytes)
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
    /// and not a live-session kind ([`Kind::is_session`]). Uses the same
    /// namespace/target grammar as the file loader and the save path (MED-1).
    pub fn validated(seed: ActivitySeed) -> Result<ActivitySeed, LayoutError> {
        if seed.kind.is_session() {
            return Err(LayoutError::NotMovable);
        }
        if !valid_namespace(&seed.namespace) || !valid_target(&seed.target) {
            return Err(LayoutError::NotMovable);
        }
        Ok(seed)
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
    pub fn put(&mut self, window: &str, seed: ActivitySeed) -> Result<(), LayoutError> {
        if !self.slots.contains_key(window) && self.slots.len() >= MAX_PENDING_SEEDS {
            return Err(LayoutError::TooManySeeds);
        }
        self.slots.insert(window.to_owned(), seed);
        Ok(())
    }

    /// Take (and clear) the slot of `window`.
    pub fn take(&mut self, window: &str) -> Option<ActivitySeed> {
        self.slots.remove(window)
    }

    /// Drop the slot of a closed window.
    pub fn remove_window(&mut self, window: &str) {
        self.slots.remove(window);
    }

    /// Number of pending slots.
    pub fn len(&self) -> usize {
        self.slots.len()
    }

    /// `true` when no slot is pending.
    pub fn is_empty(&self) -> bool {
        self.slots.is_empty()
    }
}
