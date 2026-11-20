//! CS-31 slice 31-2 — layout IPC glue (design.md §4). Zone B.
//!
//! STUB (red) - CS-31 31-2 (IA-31-2-a): wire types are final (frozen by
//! design.md §4); the conversion helpers return wrong values on purpose and
//! the 7 `#[tauri::command]`s are NOT written yet. The implementer replaces
//! the helper bodies, adds the commands and registers them in `lib.rs`.
//! Tests: `crates/k8x-core/tests/{layout_wire,window_popout,layout_guard}.rs`.

use k8x_core::layout::{ActivitySeed, ContextLayout, LayoutError, LoadStatus, SaveDecision};
use serde::{Deserialize, Serialize};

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
    // STUB (red) - CS-31 31-2.
    let _ = layout;
    WireLayout {
        bottom_visible: false,
        right_visible: false,
        split: None,
        tabs: Vec::new(),
    }
}

/// Wire (untrusted) -> core: tabs with an unknown kind / zone and a split
/// with an unknown orientation are dropped, then `sanitize_layout` applies.
/// Returns the layout and the number of dropped entries.
#[must_use]
pub fn layout_from_wire(layout: WireLayout) -> (ContextLayout, usize) {
    // STUB (red) - CS-31 31-2.
    let _ = layout;
    (ContextLayout::default(), 0)
}

/// Core seed -> wire.
#[must_use]
pub fn wire_from_seed(seed: &ActivitySeed) -> WireSeed {
    // STUB (red) - CS-31 31-2.
    let _ = seed;
    WireSeed {
        kind: String::new(),
        namespace: String::new(),
        target: String::new(),
    }
}

/// Wire (untrusted) -> validated core seed (`ActivitySeed::validated`);
/// an unknown kind is `LayoutError::NotMovable`.
///
/// # Errors
/// `LayoutError::NotMovable` for an unknown / session kind or a bad string.
pub fn seed_from_wire(seed: WireSeed) -> Result<ActivitySeed, LayoutError> {
    // STUB (red) - CS-31 31-2.
    let _ = seed;
    Err(LayoutError::NotMovable)
}

/// `Ok` -> `Ok`, `Defaulted(_)` -> `Defaulted`, `NewerVersion` -> `ReadOnly`.
#[must_use]
pub fn layout_status(status: LoadStatus) -> LayoutStatus {
    // STUB (red) - CS-31 31-2.
    let _ = status;
    LayoutStatus::Ok
}

/// `Allowed` -> `None` (go on and write); any refusal -> the no-op outcome
/// `SaveOutcome { saved: false, reason }` with `"unbound"` / `"readOnly"` /
/// `"notOwner"`.
#[must_use]
pub fn save_refusal(decision: SaveDecision) -> Option<SaveOutcome> {
    // STUB (red) - CS-31 31-2.
    let _ = decision;
    None
}
