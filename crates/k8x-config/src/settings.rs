//! Typed user settings store — `settings.json` (CS-07-0, Zone A, ADR-008 L1).
//!
//! Frozen contract: `openspec/changes/cs-07-settings/design.md` §3.1
//! (pinned by `crates/k8x-config/tests/settings.rs`).
//!
//! - One per-user JSONC file `<settings_dir>/settings.json` with FLAT,
//!   VS Code-style root keys (`"workbench.theme": "auto"`) plus
//!   `"settingsVersion": 1`. Nested objects are unknown keys.
//! - Only the closed [`SettingKey`] set is ever written; values are typed
//!   enums/bools (incl. `terminal.windowsShell`, CS-H10) plus one closed object (`workbench.groupColors`: the 7
//!   sidebar group ids -> strict `#rrggbb`, CS-26) — a caller cannot name an
//!   arbitrary key or path.
//! - [`SettingsStore::load`] never fails, never writes and never panics:
//!   unknown keys → warning, invalid values → default + warning, corrupt /
//!   oversized / untrusted file → defaults + warning.
//! - Writes are comment-preserving (`jsonc::set_path_preserve` /
//!   [`crate::jsonc::remove_key_preserve`]), atomic (temp file `create_new`
//!   0600 + rename), and back up a corrupt file to `settings.json.bak` first.
//! - Nothing here logs; errors and warnings carry key names, never values.
//! - CS-36: `kubeconfig.extraSources` is a known sibling root key owned by
//!   [`crate::kubeconfig_sources`] (never a [`SettingKey`], kept by reset);
//!   the kubeconfig trust list lives in its own file beside this one
//!   ([`crate::kubeconfig_trust`]) and shares the read / atomic-write helpers.

use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf, Prefix};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::error::ConfigError;
use crate::jsonc::{
    MAX_NESTING_DEPTH, has_duplicate_root_name, load_jsonc, nesting_exceeds, remove_key_preserve,
    set_path_preserve,
};
use crate::kubeconfig_sources::KUBECONFIG_SOURCES_KEY;
use crate::safe_cluster::{SAFE_CLUSTER_AUTO_DETECT_KEY, SAFE_CLUSTER_OVERRIDES_KEY};

/// Windows `FILE_ATTRIBUTE_REPARSE_POINT`.
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
/// Windows `FILE_FLAG_OPEN_REPARSE_POINT`.
#[cfg(windows)]
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
/// Directory names a settings directory must never live in.
const CREDENTIAL_DIRS: [&str; 4] = [".kube", ".ssh", ".aws", ".gnupg"];

/// File name inside [`settings_dir`].
pub const SETTINGS_FILE_NAME: &str = "settings.json";
/// Suffix of the single backup of a corrupt file (`settings.json.bak`).
pub const SETTINGS_BACKUP_SUFFIX: &str = ".bak";
/// Read cap: a larger file is ignored (defaults + `tooLarge`).
pub const SETTINGS_MAX_BYTES: u64 = 256 * 1024;
/// Schema version this build reads and writes.
pub const SETTINGS_VERSION: u32 = 1;
/// Root key holding the schema version.
pub const SETTINGS_VERSION_KEY: &str = "settingsVersion";
/// Max warnings in one snapshot (extra ones are dropped).
pub const MAX_SETTINGS_WARNINGS: usize = 16;
/// Max chars of an unknown key echoed in a warning (ASCII graphic only).
pub const MAX_WARNING_KEY_LEN: usize = 64;

/// `workbench.theme` — mirrors `ui/src/lib/theme/theme.ts` `ThemePreference`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum ThemePreference {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "k8x-dark")]
    K8xDark,
    #[serde(rename = "k8x-light")]
    K8xLight,
}

/// `table.density` — row height of the resource tables.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Density {
    Compact,
    Comfortable,
}

/// `window.onClusterSwitch` — what picking another cluster in a window that
/// is already bound to one does (CS-23, DECISIONS #43). A UI preference only:
/// Rust enforces the window binding either way.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ClusterSwitchPolicy {
    /// Open (or focus) a separate window for the other cluster (default).
    NewWindow,
    /// Rebind this window; tabs of the old cluster stay, marked stale.
    KeepTabs,
}

/// `terminal.windowsShell` — the shell a new integrated terminal starts on
/// Windows (CS-H10). Ignored on other platforms. The program path is always
/// resolved in Rust (k8x-term), never taken from IPC or the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum WindowsShell {
    /// Windows PowerShell (default).
    Powershell,
    /// `cmd.exe` (no shell integration).
    Cmd,
    /// Git for Windows `bash.exe`.
    GitBash,
}

/// `inspector.width` lower bound (px, CS-34).
pub const INSPECTOR_WIDTH_MIN: u16 = 320;
/// `inspector.width` upper bound (px, CS-34).
pub const INSPECTOR_WIDTH_MAX: u16 = 640;
/// `inspector.width` default (px, CS-34).
pub const INSPECTOR_WIDTH_DEFAULT: u16 = 400;

/// `inspector.podLayout` — Pod inspector body layout (CS-34).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum InspectorPodLayout {
    /// Collapsible sections (default).
    Sections,
    /// One tab per section.
    Tabs,
}

/// A JSON integer in `INSPECTOR_WIDTH_MIN..=INSPECTOR_WIDTH_MAX`, else `None`
/// (floats, strings, negatives and out-of-range numbers are invalid).
fn inspector_width_of(v: &Value) -> Option<u16> {
    let n = u16::try_from(v.as_u64()?).ok()?;
    (INSPECTOR_WIDTH_MIN..=INSPECTOR_WIDTH_MAX)
        .contains(&n)
        .then_some(n)
}

/// `table.confirmTypeThreshold` default (CS-35): bulk delete of more than
/// this many objects needs the typed count.
pub const TABLE_CONFIRM_TYPE_THRESHOLD_DEFAULT: u8 = 10;
/// Smallest non-zero `table.confirmTypeThreshold` (CS-35).
pub const TABLE_CONFIRM_TYPE_THRESHOLD_MIN: u8 = 5;
/// Largest `table.confirmTypeThreshold` (CS-35).
pub const TABLE_CONFIRM_TYPE_THRESHOLD_MAX: u8 = 50;

/// `table.sortCycle` — what repeated clicks on a column header do (CS-35).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum TableSortCycle {
    /// Ascending, descending, unsorted (default).
    ThreeState,
    /// Ascending, descending.
    TwoState,
}

/// `table.hiddenRowsOnFilter` — selected rows hidden by a filter (CS-35).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum TableHiddenRows {
    /// Hidden rows leave the selection (default).
    Unselect,
    /// Hidden rows stay selected.
    Keep,
}

/// `table.rowMenuHover` — when the row action menu button shows (CS-35).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum TableRowMenu {
    /// Only on row hover or focus (default).
    Hover,
    /// On every row.
    Always,
}

/// True for a valid `table.confirmTypeThreshold`: `0` (off) or `5..=50`.
fn is_confirm_threshold(n: u8) -> bool {
    n == 0 || (TABLE_CONFIRM_TYPE_THRESHOLD_MIN..=TABLE_CONFIRM_TYPE_THRESHOLD_MAX).contains(&n)
}

/// A JSON integer that is a valid `table.confirmTypeThreshold`, else `None`
/// (floats, strings, negatives and out-of-range numbers are invalid).
fn confirm_threshold_of(v: &Value) -> Option<u8> {
    let n = u8::try_from(v.as_u64()?).ok()?;
    is_confirm_threshold(n).then_some(n)
}

/// A validated `#rrggbb` colour (CS-26 R-26-3). Wire/file form: a string
/// matching `^#[0-9a-fA-F]{6}$`, always written lowercase. Copy-able so
/// [`Settings`] stays `Copy`; the private bytes can only be built by
/// [`HexColor::parse`], so an invalid colour is unrepresentable.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(try_from = "String", into = "String")]
#[specta(type = String)]
pub struct HexColor([u8; 3]);

/// A string that is not `#rrggbb`. Carries no value (never echoed).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidHexColor;

impl std::fmt::Display for InvalidHexColor {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("colour must be #rrggbb (6 hex digits)")
    }
}

impl std::error::Error for InvalidHexColor {}

impl HexColor {
    /// Strict `^#[0-9a-fA-F]{6}$` (no whitespace, no 3-digit form, no
    /// alpha, no names). Anything else: `None`.
    ///
    #[must_use]
    pub fn parse(text: &str) -> Option<HexColor> {
        let &[b'#', r1, r2, g1, g2, b1, b2] = text.as_bytes() else {
            return None;
        };
        Some(HexColor([byte(r1, r2)?, byte(g1, g2)?, byte(b1, b2)?]))
    }

    /// Lowercase `#rrggbb`.
    #[must_use]
    pub fn to_hex(self) -> String {
        let [r, g, b] = self.0;
        format!("#{r:02x}{g:02x}{b:02x}")
    }
}

/// One ASCII hex digit (`0-9a-fA-F`) -> its value; anything else `None`.
/// (Not `u8::from_str_radix`: that accepts a leading `+`.)
fn nibble(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

/// Two hex digits (high, low) -> one byte.
fn byte(hi: u8, lo: u8) -> Option<u8> {
    Some((nibble(hi)? << 4) | nibble(lo)?)
}

impl TryFrom<String> for HexColor {
    type Error = InvalidHexColor;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        HexColor::parse(&value).ok_or(InvalidHexColor)
    }
}

impl From<HexColor> for String {
    fn from(value: HexColor) -> Self {
        value.to_hex()
    }
}

/// `workbench.groupColors` — per-sidebar-group tab colour overrides
/// (CS-26 R-26-1/R-26-3). Keys = the 7 group ids of `ui/src/lib/nav/tree.ts`
/// (same order); an absent key = the theme default. One override applies to
/// both themes. Unknown keys are rejected (`deny_unknown_fields`); `None`
/// fields are omitted on the wire and in the file.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GroupColors {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub cluster: Option<HexColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub workloads: Option<HexColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub config: Option<HexColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub network: Option<HexColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub storage: Option<HexColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub access: Option<HexColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub custom: Option<HexColor>,
}

/// The closed set of L1 setting keys (file key = serde name).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Type)]
pub enum SettingKey {
    #[serde(rename = "workbench.theme")]
    WorkbenchTheme,
    #[serde(rename = "table.density")]
    TableDensity,
    #[serde(rename = "confirm.typedDelete")]
    ConfirmTypedDelete,
    #[serde(rename = "window.onClusterSwitch")]
    WindowOnClusterSwitch,
    #[serde(rename = "workbench.groupColors")]
    WorkbenchGroupColors,
    #[serde(rename = "workbench.sideBar.pinned")]
    WorkbenchSideBarPinned,
    #[serde(rename = "workbench.panel.pinned")]
    WorkbenchPanelPinned,
    #[serde(rename = "workbench.auxBar.pinned")]
    WorkbenchAuxBarPinned,
    #[serde(rename = "terminal.windowsShell")]
    TerminalWindowsShell,
    #[serde(rename = "inspector.podLayout")]
    InspectorPodLayout,
    #[serde(rename = "inspector.rememberCollapsed")]
    InspectorRememberCollapsed,
    #[serde(rename = "inspector.width")]
    InspectorWidth,
    #[serde(rename = "inspector.serviceEndpoints")]
    InspectorServiceEndpoints,
    #[serde(rename = "inspector.sectionShortcuts")]
    InspectorSectionShortcuts,
    #[serde(rename = "inspector.podRawJson")]
    InspectorPodRawJson,
    #[serde(rename = "inspector.keepDeletedSnapshot")]
    InspectorKeepDeletedSnapshot,
    #[serde(rename = "table.sortCycle")]
    TableSortCycle,
    #[serde(rename = "table.confirmTypeThreshold")]
    TableConfirmTypeThreshold,
    #[serde(rename = "table.hiddenRowsOnFilter")]
    TableHiddenRowsOnFilter,
    #[serde(rename = "table.rowMenuHover")]
    TableRowMenuHover,
}

impl SettingKey {
    /// Canonical order (UI order, `modified` order, reset-all order).
    pub const ALL: [SettingKey; 20] = [
        SettingKey::WorkbenchTheme,
        SettingKey::TableDensity,
        SettingKey::ConfirmTypedDelete,
        SettingKey::WindowOnClusterSwitch,
        SettingKey::WorkbenchGroupColors,
        SettingKey::WorkbenchSideBarPinned,
        SettingKey::WorkbenchPanelPinned,
        SettingKey::WorkbenchAuxBarPinned,
        SettingKey::TerminalWindowsShell,
        SettingKey::InspectorPodLayout,
        SettingKey::InspectorRememberCollapsed,
        SettingKey::InspectorWidth,
        SettingKey::InspectorServiceEndpoints,
        SettingKey::InspectorSectionShortcuts,
        SettingKey::InspectorPodRawJson,
        SettingKey::InspectorKeepDeletedSnapshot,
        SettingKey::TableSortCycle,
        SettingKey::TableConfirmTypeThreshold,
        SettingKey::TableHiddenRowsOnFilter,
        SettingKey::TableRowMenuHover,
    ];

    /// File key (`"workbench.theme"`, ...).
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            SettingKey::WorkbenchTheme => "workbench.theme",
            SettingKey::TableDensity => "table.density",
            SettingKey::ConfirmTypedDelete => "confirm.typedDelete",
            SettingKey::WindowOnClusterSwitch => "window.onClusterSwitch",
            SettingKey::WorkbenchGroupColors => "workbench.groupColors",
            SettingKey::WorkbenchSideBarPinned => "workbench.sideBar.pinned",
            SettingKey::WorkbenchPanelPinned => "workbench.panel.pinned",
            SettingKey::WorkbenchAuxBarPinned => "workbench.auxBar.pinned",
            SettingKey::TerminalWindowsShell => "terminal.windowsShell",
            SettingKey::InspectorPodLayout => "inspector.podLayout",
            SettingKey::InspectorRememberCollapsed => "inspector.rememberCollapsed",
            SettingKey::InspectorWidth => "inspector.width",
            SettingKey::InspectorServiceEndpoints => "inspector.serviceEndpoints",
            SettingKey::InspectorSectionShortcuts => "inspector.sectionShortcuts",
            SettingKey::InspectorPodRawJson => "inspector.podRawJson",
            SettingKey::InspectorKeepDeletedSnapshot => "inspector.keepDeletedSnapshot",
            SettingKey::TableSortCycle => "table.sortCycle",
            SettingKey::TableConfirmTypeThreshold => "table.confirmTypeThreshold",
            SettingKey::TableHiddenRowsOnFilter => "table.hiddenRowsOnFilter",
            SettingKey::TableRowMenuHover => "table.rowMenuHover",
        }
    }

    /// Exact file key → key; anything else → `None`.
    #[must_use]
    pub fn parse(key: &str) -> Option<SettingKey> {
        SettingKey::ALL.into_iter().find(|k| k.as_str() == key)
    }
}

/// Effective L1 settings (defaults merged with the user file).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub workbench_theme: ThemePreference,
    pub table_density: Density,
    /// DECISIONS #40 (2): delete needs the typed word `delete` when true.
    /// Force delete is always typed, whatever this says.
    pub confirm_typed_delete: bool,
    /// CS-23: cluster switch in a bound window (default: new window).
    pub window_on_cluster_switch: ClusterSwitchPolicy,
    /// CS-26: tab colour overrides per sidebar group (default: none).
    pub workbench_group_colors: GroupColors,
    /// CS-26 R-26-9: primary side bar pinned (default: true).
    pub workbench_side_bar_pinned: bool,
    /// CS-26 R-26-9: bottom panel pinned (default: true).
    pub workbench_panel_pinned: bool,
    /// CS-26 R-26-9: secondary side bar pinned (default: true).
    pub workbench_aux_bar_pinned: bool,
    /// CS-H10: Windows terminal shell (default: PowerShell).
    pub terminal_windows_shell: WindowsShell,
    /// CS-34: Pod inspector layout (default: sections).
    pub inspector_pod_layout: InspectorPodLayout,
    /// CS-34: remember collapsed inspector sections (default: true).
    pub inspector_remember_collapsed: bool,
    /// CS-34: inspector width in px, 320..=640 (default: 400).
    pub inspector_width: u16,
    /// CS-34: Service inspector shows Endpoints (default: true).
    pub inspector_service_endpoints: bool,
    /// CS-34: Alt+1..9 jumps to inspector sections (default: false).
    pub inspector_section_shortcuts: bool,
    /// CS-34: Pod inspector Raw JSON section (default: false).
    pub inspector_pod_raw_json: bool,
    /// CS-34: keep the last snapshot of a deleted object (default: true).
    pub inspector_keep_deleted_snapshot: bool,
    /// CS-35: column sort cycle (default: three-state).
    pub table_sort_cycle: TableSortCycle,
    /// CS-35: bulk delete above this count needs the typed count; 0 = off,
    /// else 5..=50 (default: 10).
    pub table_confirm_type_threshold: u8,
    /// CS-35: selected rows hidden by a filter (default: unselect).
    pub table_hidden_rows_on_filter: TableHiddenRows,
    /// CS-35: row action menu button visibility (default: hover).
    pub table_row_menu_hover: TableRowMenu,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            workbench_theme: ThemePreference::Auto,
            table_density: Density::Compact,
            confirm_typed_delete: true,
            window_on_cluster_switch: ClusterSwitchPolicy::NewWindow,
            workbench_group_colors: GroupColors::default(),
            workbench_side_bar_pinned: true,
            workbench_panel_pinned: true,
            workbench_aux_bar_pinned: true,
            terminal_windows_shell: WindowsShell::Powershell,
            inspector_pod_layout: InspectorPodLayout::Sections,
            inspector_remember_collapsed: true,
            inspector_width: INSPECTOR_WIDTH_DEFAULT,
            inspector_service_endpoints: true,
            inspector_section_shortcuts: false,
            inspector_pod_raw_json: false,
            inspector_keep_deleted_snapshot: true,
            table_sort_cycle: TableSortCycle::ThreeState,
            table_confirm_type_threshold: TABLE_CONFIRM_TYPE_THRESHOLD_DEFAULT,
            table_hidden_rows_on_filter: TableHiddenRows::Unselect,
            table_row_menu_hover: TableRowMenu::Hover,
        }
    }
}

/// A partial update. Unknown fields are rejected at deserialization, so an
/// IPC caller can only address the closed key set.
// `Deserialize` is implemented by hand (via `SettingsPatchWire`) only to
// accept the patch and `workbenchGroupColors` as JSON objects exclusively and
// the pins as JSON booleans exclusively, with static errors; the wire shape
// and the `serde` attributes below (which drive the specta bindings) are
// unchanged. Plain comments here: doc comments are exported to bindings.ts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch {
    #[serde(default)]
    pub workbench_theme: Option<ThemePreference>,
    #[serde(default)]
    pub table_density: Option<Density>,
    #[serde(default)]
    pub confirm_typed_delete: Option<bool>,
    #[serde(default)]
    pub window_on_cluster_switch: Option<ClusterSwitchPolicy>,
    /// CS-26: replaces the WHOLE `workbench.groupColors` object.
    // Only a JSON object is accepted (see `patch_group_colors`).
    #[serde(default)]
    pub workbench_group_colors: Option<GroupColors>,
    /// CS-26 R-26-9: `workbench.sideBar.pinned`.
    // Only a JSON boolean is accepted (see `patch_pin`).
    #[serde(default)]
    pub workbench_side_bar_pinned: Option<bool>,
    /// CS-26 R-26-9: `workbench.panel.pinned`.
    #[serde(default)]
    pub workbench_panel_pinned: Option<bool>,
    /// CS-26 R-26-9: `workbench.auxBar.pinned`.
    #[serde(default)]
    pub workbench_aux_bar_pinned: Option<bool>,
    /// CS-H10: `terminal.windowsShell`.
    #[serde(default)]
    pub terminal_windows_shell: Option<WindowsShell>,
    /// CS-34: `inspector.podLayout`.
    #[serde(default)]
    pub inspector_pod_layout: Option<InspectorPodLayout>,
    /// CS-34: `inspector.rememberCollapsed`.
    // Booleans below: JSON boolean only (see `patch_pin`).
    #[serde(default)]
    pub inspector_remember_collapsed: Option<bool>,
    /// CS-34: `inspector.width`, integer 320..=640.
    // Only a JSON integer in range is accepted (see `patch_width`).
    #[serde(default)]
    pub inspector_width: Option<u16>,
    /// CS-34: `inspector.serviceEndpoints`.
    #[serde(default)]
    pub inspector_service_endpoints: Option<bool>,
    /// CS-34: `inspector.sectionShortcuts`.
    #[serde(default)]
    pub inspector_section_shortcuts: Option<bool>,
    /// CS-34: `inspector.podRawJson`.
    #[serde(default)]
    pub inspector_pod_raw_json: Option<bool>,
    /// CS-34: `inspector.keepDeletedSnapshot`.
    #[serde(default)]
    pub inspector_keep_deleted_snapshot: Option<bool>,
    /// CS-35: `table.sortCycle`.
    #[serde(default)]
    pub table_sort_cycle: Option<TableSortCycle>,
    /// CS-35: `table.confirmTypeThreshold`, integer 0 or 5..=50.
    // Only a JSON integer in range is accepted (see `patch_confirm_threshold`).
    #[serde(default)]
    pub table_confirm_type_threshold: Option<u8>,
    /// CS-35: `table.hiddenRowsOnFilter`.
    #[serde(default)]
    pub table_hidden_rows_on_filter: Option<TableHiddenRows>,
    /// CS-35: `table.rowMenuHover`.
    #[serde(default)]
    pub table_row_menu_hover: Option<TableRowMenu>,
}

/// Deserialization twin of [`SettingsPatch`] (same names, same rules) with
/// the object-only check on `workbench_group_colors` and the boolean-only
/// check on the pins. Kept separate because specta refuses
/// `deserialize_with` on a type it exports.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SettingsPatchWire {
    #[serde(default)]
    workbench_theme: Option<ThemePreference>,
    #[serde(default)]
    table_density: Option<Density>,
    #[serde(default)]
    confirm_typed_delete: Option<bool>,
    #[serde(default)]
    window_on_cluster_switch: Option<ClusterSwitchPolicy>,
    #[serde(default, deserialize_with = "patch_group_colors")]
    workbench_group_colors: Option<GroupColors>,
    #[serde(default, deserialize_with = "patch_pin")]
    workbench_side_bar_pinned: Option<bool>,
    #[serde(default, deserialize_with = "patch_pin")]
    workbench_panel_pinned: Option<bool>,
    #[serde(default, deserialize_with = "patch_pin")]
    workbench_aux_bar_pinned: Option<bool>,
    #[serde(default)]
    terminal_windows_shell: Option<WindowsShell>,
    #[serde(default)]
    inspector_pod_layout: Option<InspectorPodLayout>,
    #[serde(default, deserialize_with = "patch_pin")]
    inspector_remember_collapsed: Option<bool>,
    #[serde(default, deserialize_with = "patch_width")]
    inspector_width: Option<u16>,
    #[serde(default, deserialize_with = "patch_pin")]
    inspector_service_endpoints: Option<bool>,
    #[serde(default, deserialize_with = "patch_pin")]
    inspector_section_shortcuts: Option<bool>,
    #[serde(default, deserialize_with = "patch_pin")]
    inspector_pod_raw_json: Option<bool>,
    #[serde(default, deserialize_with = "patch_pin")]
    inspector_keep_deleted_snapshot: Option<bool>,
    table_sort_cycle: Option<TableSortCycle>,
    #[serde(default, deserialize_with = "patch_confirm_threshold")]
    table_confirm_type_threshold: Option<u8>,
    #[serde(default)]
    table_hidden_rows_on_filter: Option<TableHiddenRows>,
    #[serde(default)]
    table_row_menu_hover: Option<TableRowMenu>,
}

impl<'de> Deserialize<'de> for SettingsPatch {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        use serde::de::Error as _;
        // Object form only: the derived struct deserializer would also map a
        // JSON array onto the fields positionally (CS-26-0 Fable Low-2).
        let Value::Object(map) = Value::deserialize(deserializer)? else {
            return Err(D::Error::custom("settings patch must be a JSON object"));
        };
        let w: SettingsPatchWire = serde_json::from_value(Value::Object(map)).map_err(D::Error::custom)?;
        Ok(SettingsPatch {
            workbench_theme: w.workbench_theme,
            table_density: w.table_density,
            confirm_typed_delete: w.confirm_typed_delete,
            window_on_cluster_switch: w.window_on_cluster_switch,
            workbench_group_colors: w.workbench_group_colors,
            workbench_side_bar_pinned: w.workbench_side_bar_pinned,
            workbench_panel_pinned: w.workbench_panel_pinned,
            workbench_aux_bar_pinned: w.workbench_aux_bar_pinned,
            terminal_windows_shell: w.terminal_windows_shell,
            inspector_pod_layout: w.inspector_pod_layout,
            inspector_remember_collapsed: w.inspector_remember_collapsed,
            inspector_width: w.inspector_width,
            inspector_service_endpoints: w.inspector_service_endpoints,
            inspector_section_shortcuts: w.inspector_section_shortcuts,
            inspector_pod_raw_json: w.inspector_pod_raw_json,
            inspector_keep_deleted_snapshot: w.inspector_keep_deleted_snapshot,
            table_sort_cycle: w.table_sort_cycle,
            table_confirm_type_threshold: w.table_confirm_type_threshold,
            table_hidden_rows_on_filter: w.table_hidden_rows_on_filter,
            table_row_menu_hover: w.table_row_menu_hover,
        })
    }
}

/// A pin field of [`SettingsPatch`]: `null`/absent = untouched, a JSON
/// boolean = the new value, anything else (`"true"`, `0`, `[true]`, ...) is
/// rejected with static text that never echoes the value.
fn patch_pin<'de, D>(deserializer: D) -> Result<Option<bool>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::Error as _;
    match Option::<Value>::deserialize(deserializer)? {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(b)),
        Some(_) => Err(D::Error::custom("pinned settings must be true or false")),
    }
}

/// `SettingsPatch::inspector_width`: `null`/absent = untouched, a JSON
/// integer in 320..=640 = the new value, anything else (float, string,
/// out of range) is rejected with static text that never echoes the value.
fn patch_width<'de, D>(deserializer: D) -> Result<Option<u16>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::Error as _;
    match Option::<Value>::deserialize(deserializer)? {
        None | Some(Value::Null) => Ok(None),
        Some(v) => inspector_width_of(&v)
            .map(Some)
            .ok_or_else(|| D::Error::custom("inspectorWidth must be an integer from 320 to 640")),
    }
}

/// `SettingsPatch::table_confirm_type_threshold`: `null`/absent = untouched,
/// a JSON integer 0 or 5..=50 = the new value, anything else (float, string,
/// out of range) is rejected with static text that never echoes the value.
fn patch_confirm_threshold<'de, D>(deserializer: D) -> Result<Option<u8>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::Error as _;
    match Option::<Value>::deserialize(deserializer)? {
        None | Some(Value::Null) => Ok(None),
        Some(v) => confirm_threshold_of(&v).map(Some).ok_or_else(|| {
            D::Error::custom("tableConfirmTypeThreshold must be 0 or an integer from 5 to 50")
        }),
    }
}

/// `SettingsPatch::workbench_group_colors`: `null`/absent = untouched, a JSON
/// object = the new value, anything else is rejected. The derived
/// `GroupColors` deserializer would also take the sequence form
/// (`["#000000"]` -> `cluster`), so the shape is checked first. Errors are
/// static text and never echo the rejected value.
fn patch_group_colors<'de, D>(deserializer: D) -> Result<Option<GroupColors>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::Error as _;
    match Option::<Value>::deserialize(deserializer)? {
        None | Some(Value::Null) => Ok(None),
        Some(v @ Value::Object(_)) => serde_json::from_value(v).map(Some).map_err(|_| {
            D::Error::custom("workbenchGroupColors: keys must be sidebar group ids, values #rrggbb")
        }),
        Some(_) => Err(D::Error::custom("workbenchGroupColors must be an object")),
    }
}

impl SettingsPatch {
    /// Keys this patch sets, in [`SettingKey::ALL`] order.
    #[must_use]
    pub fn keys(&self) -> Vec<SettingKey> {
        SettingKey::ALL
            .into_iter()
            .filter(|k| match k {
                SettingKey::WorkbenchTheme => self.workbench_theme.is_some(),
                SettingKey::TableDensity => self.table_density.is_some(),
                SettingKey::ConfirmTypedDelete => self.confirm_typed_delete.is_some(),
                SettingKey::WindowOnClusterSwitch => self.window_on_cluster_switch.is_some(),
                SettingKey::WorkbenchGroupColors => self.workbench_group_colors.is_some(),
                SettingKey::WorkbenchSideBarPinned => self.workbench_side_bar_pinned.is_some(),
                SettingKey::WorkbenchPanelPinned => self.workbench_panel_pinned.is_some(),
                SettingKey::WorkbenchAuxBarPinned => self.workbench_aux_bar_pinned.is_some(),
                SettingKey::TerminalWindowsShell => self.terminal_windows_shell.is_some(),
                SettingKey::InspectorPodLayout => self.inspector_pod_layout.is_some(),
                SettingKey::InspectorRememberCollapsed => self.inspector_remember_collapsed.is_some(),
                SettingKey::InspectorWidth => self.inspector_width.is_some(),
                SettingKey::InspectorServiceEndpoints => self.inspector_service_endpoints.is_some(),
                SettingKey::InspectorSectionShortcuts => self.inspector_section_shortcuts.is_some(),
                SettingKey::InspectorPodRawJson => self.inspector_pod_raw_json.is_some(),
                SettingKey::InspectorKeepDeletedSnapshot => self.inspector_keep_deleted_snapshot.is_some(),
                SettingKey::TableSortCycle => self.table_sort_cycle.is_some(),
                SettingKey::TableConfirmTypeThreshold => self.table_confirm_type_threshold.is_some(),
                SettingKey::TableHiddenRowsOnFilter => self.table_hidden_rows_on_filter.is_some(),
                SettingKey::TableRowMenuHover => self.table_row_menu_hover.is_some(),
            })
            .collect()
    }

    /// `(key, encoded value)` of every `Some` field, in [`SettingKey::ALL`]
    /// order. Keys come only from [`SettingKey::as_str`].
    fn entries(&self) -> Result<Vec<(SettingKey, Value)>, ConfigError> {
        let enc = |v: Result<Value, serde_json::Error>| {
            v.map_err(|_| ConfigError::Unsupported {
                message: "cannot encode a setting value".to_owned(),
            })
        };
        let mut out = Vec::new();
        if let Some(v) = self.workbench_theme {
            out.push((SettingKey::WorkbenchTheme, enc(serde_json::to_value(v))?));
        }
        if let Some(v) = self.table_density {
            out.push((SettingKey::TableDensity, enc(serde_json::to_value(v))?));
        }
        if let Some(v) = self.confirm_typed_delete {
            out.push((SettingKey::ConfirmTypedDelete, enc(serde_json::to_value(v))?));
        }
        if let Some(v) = self.window_on_cluster_switch {
            out.push((SettingKey::WindowOnClusterSwitch, enc(serde_json::to_value(v))?));
        }
        if let Some(v) = self.workbench_group_colors {
            out.push((SettingKey::WorkbenchGroupColors, enc(serde_json::to_value(v))?));
        }
        for (key, pin) in [
            (SettingKey::WorkbenchSideBarPinned, self.workbench_side_bar_pinned),
            (SettingKey::WorkbenchPanelPinned, self.workbench_panel_pinned),
            (SettingKey::WorkbenchAuxBarPinned, self.workbench_aux_bar_pinned),
        ] {
            if let Some(b) = pin {
                out.push((key, Value::Bool(b)));
            }
        }
        if let Some(v) = self.terminal_windows_shell {
            out.push((SettingKey::TerminalWindowsShell, enc(serde_json::to_value(v))?));
        }
        if let Some(v) = self.inspector_pod_layout {
            out.push((SettingKey::InspectorPodLayout, enc(serde_json::to_value(v))?));
        }
        if let Some(b) = self.inspector_remember_collapsed {
            out.push((SettingKey::InspectorRememberCollapsed, Value::Bool(b)));
        }
        if let Some(w) = self.inspector_width {
            // Re-checked here: a `SettingsPatch` built in Rust skips `patch_width`.
            if !(INSPECTOR_WIDTH_MIN..=INSPECTOR_WIDTH_MAX).contains(&w) {
                return Err(ConfigError::Unsupported {
                    message: "inspector width out of range".to_owned(),
                });
            }
            out.push((SettingKey::InspectorWidth, Value::from(w)));
        }
        for (key, flag) in [
            (
                SettingKey::InspectorServiceEndpoints,
                self.inspector_service_endpoints,
            ),
            (
                SettingKey::InspectorSectionShortcuts,
                self.inspector_section_shortcuts,
            ),
            (SettingKey::InspectorPodRawJson, self.inspector_pod_raw_json),
            (
                SettingKey::InspectorKeepDeletedSnapshot,
                self.inspector_keep_deleted_snapshot,
            ),
        ] {
            if let Some(b) = flag {
                out.push((key, Value::Bool(b)));
            }
        }
        if let Some(v) = self.table_sort_cycle {
            out.push((SettingKey::TableSortCycle, enc(serde_json::to_value(v))?));
        }
        if let Some(n) = self.table_confirm_type_threshold {
            // Re-checked here: a `SettingsPatch` built in Rust skips the
            // deserializer, and an out-of-range value must never be written.
            if !is_confirm_threshold(n) {
                return Err(ConfigError::Unsupported {
                    message: "confirm type threshold out of range".to_owned(),
                });
            }
            out.push((SettingKey::TableConfirmTypeThreshold, Value::from(n)));
        }
        if let Some(v) = self.table_hidden_rows_on_filter {
            out.push((SettingKey::TableHiddenRowsOnFilter, enc(serde_json::to_value(v))?));
        }
        if let Some(v) = self.table_row_menu_hover {
            out.push((SettingKey::TableRowMenuHover, enc(serde_json::to_value(v))?));
        }
        Ok(out)
    }

    /// True when `values` carry exactly what this patch sets.
    fn is_applied_in(&self, snap: &SettingsSnapshot) -> bool {
        self.workbench_theme
            .is_none_or(|v| snap.values.workbench_theme == v)
            && self.table_density.is_none_or(|v| snap.values.table_density == v)
            && self
                .confirm_typed_delete
                .is_none_or(|v| snap.values.confirm_typed_delete == v)
            && self
                .window_on_cluster_switch
                .is_none_or(|v| snap.values.window_on_cluster_switch == v)
            && self
                .workbench_group_colors
                .is_none_or(|v| snap.values.workbench_group_colors == v)
            && self
                .workbench_side_bar_pinned
                .is_none_or(|v| snap.values.workbench_side_bar_pinned == v)
            && self
                .workbench_panel_pinned
                .is_none_or(|v| snap.values.workbench_panel_pinned == v)
            && self
                .workbench_aux_bar_pinned
                .is_none_or(|v| snap.values.workbench_aux_bar_pinned == v)
            && self
                .terminal_windows_shell
                .is_none_or(|v| snap.values.terminal_windows_shell == v)
            && self
                .inspector_pod_layout
                .is_none_or(|v| snap.values.inspector_pod_layout == v)
            && self
                .inspector_remember_collapsed
                .is_none_or(|v| snap.values.inspector_remember_collapsed == v)
            && self
                .inspector_width
                .is_none_or(|v| snap.values.inspector_width == v)
            && self
                .inspector_service_endpoints
                .is_none_or(|v| snap.values.inspector_service_endpoints == v)
            && self
                .inspector_section_shortcuts
                .is_none_or(|v| snap.values.inspector_section_shortcuts == v)
            && self
                .inspector_pod_raw_json
                .is_none_or(|v| snap.values.inspector_pod_raw_json == v)
            && self
                .inspector_keep_deleted_snapshot
                .is_none_or(|v| snap.values.inspector_keep_deleted_snapshot == v)
            && self
                .table_sort_cycle
                .is_none_or(|v| snap.values.table_sort_cycle == v)
            && self
                .table_confirm_type_threshold
                .is_none_or(|v| snap.values.table_confirm_type_threshold == v)
            && self
                .table_hidden_rows_on_filter
                .is_none_or(|v| snap.values.table_hidden_rows_on_filter == v)
            && self
                .table_row_menu_hover
                .is_none_or(|v| snap.values.table_row_menu_hover == v)
            && self.keys().iter().all(|k| snap.modified.contains(k))
    }
}

/// Why (part of) the user file was not applied. Never carries a value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SettingsWarning {
    /// Root key outside the closed set (sanitized, ≤ [`MAX_WARNING_KEY_LEN`]).
    UnknownKey { key: String },
    /// Known key with a value of the wrong type/enum — default used.
    InvalidValue { key: SettingKey },
    /// `settingsVersion` is not a positive integer — treated as current.
    InvalidVersion,
    /// File is not a JSONC object — defaults in use; next write backs it up.
    Corrupt,
    /// File exceeds [`SETTINGS_MAX_BYTES`] — defaults in use; next write backs it up.
    TooLarge,
    /// Written by a newer k8x — values read, store is read-only.
    NewerVersion { found: u32 },
    /// File or directory is a link / reparse point or writable by others —
    /// ignored (defaults), store is read-only.
    Untrusted,
    /// No per-user settings directory — defaults, store is read-only.
    NoDirectory,
}

/// What the UI shows: effective values + which keys come from the file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSnapshot {
    pub values: Settings,
    /// Keys with a valid value in the user file, [`SettingKey::ALL`] order.
    pub modified: Vec<SettingKey>,
    /// ≤ [`MAX_SETTINGS_WARNINGS`].
    pub warnings: Vec<SettingsWarning>,
    /// `false` ⇒ `apply`/`reset` refuse (newer version, untrusted, no dir).
    pub writable: bool,
}

impl SettingsSnapshot {
    /// Defaults, nothing modified, no warnings, writable.
    #[must_use]
    pub fn defaults() -> Self {
        Self {
            values: Settings::default(),
            modified: Vec::new(),
            warnings: Vec::new(),
            writable: true,
        }
    }
}

/// Pure: parse the TEXT of a settings file (already size-checked).
/// Empty/whitespace text = defaults, no warning. Never panics.
#[must_use]
pub fn parse_settings(text: &str) -> SettingsSnapshot {
    parse_inner(text).snapshot
}

/// A parsed file: the snapshot plus the root object (when it was one).
struct Parsed {
    snapshot: SettingsSnapshot,
    root: Option<serde_json::Map<String, Value>>,
}

fn warn_only(w: SettingsWarning, writable: bool) -> SettingsSnapshot {
    SettingsSnapshot {
        warnings: vec![w],
        writable,
        ..SettingsSnapshot::defaults()
    }
}

fn corrupt_parsed() -> Parsed {
    Parsed {
        snapshot: warn_only(SettingsWarning::Corrupt, true),
        root: None,
    }
}

fn sanitize_key(raw: &str) -> String {
    raw.chars()
        .map(|c| if c.is_ascii_graphic() { c } else { '?' })
        .take(MAX_WARNING_KEY_LEN)
        .collect()
}

fn parse_inner(text: &str) -> Parsed {
    if text.trim().is_empty() {
        return Parsed {
            snapshot: SettingsSnapshot::defaults(),
            root: None,
        };
    }
    // Stack-overflow guard: the parser never sees deep input.
    if nesting_exceeds(text, MAX_NESTING_DEPTH) {
        return corrupt_parsed();
    }
    let Ok(Value::Object(root)) = load_jsonc(text) else {
        return corrupt_parsed();
    };
    // A known key named twice would be merged last-wins by serde while the
    // splice edits the first entry: treat the whole file as corrupt (defaults,
    // typed delete ON; the next write backs it up and starts fresh).
    let known: [&str; 21] = [
        SETTINGS_VERSION_KEY,
        SettingKey::WorkbenchTheme.as_str(),
        SettingKey::TableDensity.as_str(),
        SettingKey::ConfirmTypedDelete.as_str(),
        SettingKey::WindowOnClusterSwitch.as_str(),
        SettingKey::WorkbenchGroupColors.as_str(),
        SettingKey::WorkbenchSideBarPinned.as_str(),
        SettingKey::WorkbenchPanelPinned.as_str(),
        SettingKey::WorkbenchAuxBarPinned.as_str(),
        SettingKey::TerminalWindowsShell.as_str(),
        SettingKey::InspectorPodLayout.as_str(),
        SettingKey::InspectorRememberCollapsed.as_str(),
        SettingKey::InspectorWidth.as_str(),
        SettingKey::InspectorServiceEndpoints.as_str(),
        SettingKey::InspectorSectionShortcuts.as_str(),
        SettingKey::InspectorPodRawJson.as_str(),
        SettingKey::InspectorKeepDeletedSnapshot.as_str(),
        SettingKey::TableSortCycle.as_str(),
        SettingKey::TableConfirmTypeThreshold.as_str(),
        SettingKey::TableHiddenRowsOnFilter.as_str(),
        SettingKey::TableRowMenuHover.as_str(),
    ];
    if has_duplicate_root_name(text, &known) {
        return corrupt_parsed();
    }

    let mut file_level = Vec::new();
    let mut writable = true;
    if let Some(v) = root.get(SETTINGS_VERSION_KEY) {
        match v.as_u64() {
            Some(n) if n > u64::from(SETTINGS_VERSION) => {
                let found = u32::try_from(n).unwrap_or(u32::MAX);
                file_level.push(SettingsWarning::NewerVersion { found });
                writable = false;
            }
            Some(n) if n > 0 => {}
            _ => file_level.push(SettingsWarning::InvalidVersion),
        }
    }

    let mut values = Settings::default();
    let mut modified = Vec::new();
    let mut invalid = Vec::new();
    for key in SettingKey::ALL {
        let Some(v) = root.get(key.as_str()) else {
            continue;
        };
        let ok = match key {
            SettingKey::WorkbenchTheme => serde_json::from_value(v.clone())
                .map(|t| values.workbench_theme = t)
                .is_ok(),
            SettingKey::TableDensity => serde_json::from_value(v.clone())
                .map(|d| values.table_density = d)
                .is_ok(),
            SettingKey::ConfirmTypedDelete => serde_json::from_value(v.clone())
                .map(|b| values.confirm_typed_delete = b)
                .is_ok(),
            SettingKey::WindowOnClusterSwitch => serde_json::from_value(v.clone())
                .map(|p| values.window_on_cluster_switch = p)
                .is_ok(),
            // Only a JSON object (serde would also take the sequence form);
            // any bad entry rejects the WHOLE key (default `{}` + warning).
            SettingKey::WorkbenchGroupColors => {
                v.is_object()
                    && serde_json::from_value(v.clone())
                        .map(|g| values.workbench_group_colors = g)
                        .is_ok()
            }
            // Strict JSON booleans only (`"true"`, 0/1 and null are invalid).
            SettingKey::WorkbenchSideBarPinned => v
                .as_bool()
                .map(|b| values.workbench_side_bar_pinned = b)
                .is_some(),
            SettingKey::WorkbenchPanelPinned => {
                v.as_bool().map(|b| values.workbench_panel_pinned = b).is_some()
            }
            SettingKey::WorkbenchAuxBarPinned => {
                v.as_bool().map(|b| values.workbench_aux_bar_pinned = b).is_some()
            }
            SettingKey::TerminalWindowsShell => serde_json::from_value(v.clone())
                .map(|w| values.terminal_windows_shell = w)
                .is_ok(),
            SettingKey::InspectorPodLayout => serde_json::from_value(v.clone())
                .map(|l| values.inspector_pod_layout = l)
                .is_ok(),
            SettingKey::InspectorRememberCollapsed => v
                .as_bool()
                .map(|b| values.inspector_remember_collapsed = b)
                .is_some(),
            // Integer in 320..=640 only; anything else -> default + warning.
            SettingKey::InspectorWidth => inspector_width_of(v)
                .map(|w| values.inspector_width = w)
                .is_some(),
            SettingKey::InspectorServiceEndpoints => v
                .as_bool()
                .map(|b| values.inspector_service_endpoints = b)
                .is_some(),
            SettingKey::InspectorSectionShortcuts => v
                .as_bool()
                .map(|b| values.inspector_section_shortcuts = b)
                .is_some(),
            SettingKey::InspectorPodRawJson => {
                v.as_bool().map(|b| values.inspector_pod_raw_json = b).is_some()
            }
            SettingKey::InspectorKeepDeletedSnapshot => v
                .as_bool()
                .map(|b| values.inspector_keep_deleted_snapshot = b)
                .is_some(),
            SettingKey::TableSortCycle => serde_json::from_value(v.clone())
                .map(|c| values.table_sort_cycle = c)
                .is_ok(),
            // Integer 0 or 5..=50 only; anything else -> default 10 + warning
            // (bulk delete stays confirmed on any invalid value).
            SettingKey::TableConfirmTypeThreshold => confirm_threshold_of(v)
                .map(|n| values.table_confirm_type_threshold = n)
                .is_some(),
            SettingKey::TableHiddenRowsOnFilter => serde_json::from_value(v.clone())
                .map(|h| values.table_hidden_rows_on_filter = h)
                .is_ok(),
            SettingKey::TableRowMenuHover => serde_json::from_value(v.clone())
                .map(|m| values.table_row_menu_hover = m)
                .is_ok(),
        };
        if ok {
            modified.push(key);
        } else {
            invalid.push(SettingsWarning::InvalidValue { key });
        }
    }

    let mut unknown: Vec<&String> = root
        .keys()
        .filter(|k| {
            k.as_str() != SETTINGS_VERSION_KEY
                && k.as_str() != SAFE_CLUSTER_AUTO_DETECT_KEY
                && k.as_str() != SAFE_CLUSTER_OVERRIDES_KEY
                && k.as_str() != KUBECONFIG_SOURCES_KEY
                && SettingKey::parse(k).is_none()
        })
        .collect();
    unknown.sort();

    let mut warnings = file_level;
    warnings.extend(invalid);
    warnings.extend(
        unknown
            .into_iter()
            .map(|k| SettingsWarning::UnknownKey { key: sanitize_key(k) }),
    );
    warnings.truncate(MAX_SETTINGS_WARNINGS);

    Parsed {
        snapshot: SettingsSnapshot {
            values,
            modified,
            warnings,
            writable,
        },
        root: Some(root),
    }
}

/// Reset request → keys to reset: empty = every key; duplicates removed;
/// result in [`SettingKey::ALL`] order.
///
/// # Errors
/// Never in L1 (kept fallible for future caps).
pub fn normalize_reset_keys(keys: &[SettingKey]) -> Result<Vec<SettingKey>, ConfigError> {
    if keys.is_empty() {
        return Ok(SettingKey::ALL.to_vec());
    }
    Ok(SettingKey::ALL.into_iter().filter(|k| keys.contains(k)).collect())
}

/// Inputs of the per-user settings directory (pure; tests pass fakes).
#[derive(Debug, Clone, Default)]
pub struct SettingsDirEnv {
    /// Windows `%LOCALAPPDATA%`.
    pub local_app_data: Option<PathBuf>,
    /// Linux `$XDG_CONFIG_HOME`.
    pub xdg_config_home: Option<PathBuf>,
    /// Home directory (macOS, Linux fallback).
    pub home: Option<PathBuf>,
}

impl SettingsDirEnv {
    /// Read from the process environment (read-only).
    #[must_use]
    pub fn from_process() -> Self {
        Self {
            local_app_data: std::env::var_os("LOCALAPPDATA").map(PathBuf::from),
            xdg_config_home: std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from),
            home: std::env::home_dir(),
        }
    }
}

/// Per-user settings directory (design §3.1 D3; only reads metadata to
/// canonicalize the deepest existing ancestor):
/// Windows `%LOCALAPPDATA%\k8x\config`; macOS
/// `$HOME/Library/Application Support/k8x`; Linux `$XDG_CONFIG_HOME/k8x`,
/// else `$HOME/.config/k8x`. Relative inputs are ignored. On Windows only a
/// drive-letter `%LOCALAPPDATA%` (`C:\…`, `\\?\C:\…`) is accepted; UNC and
/// device paths are refused before any file-system access. A result with a
/// `.kube` / `.ssh` / `.aws` / `.gnupg` component is refused.
///
/// # Errors
/// [`ConfigError::NotWritable`] when no suitable directory exists.
pub fn settings_dir(env: &SettingsDirEnv) -> Result<PathBuf, ConfigError> {
    fn absolute(p: &Option<PathBuf>) -> Option<&Path> {
        p.as_deref().filter(|p| p.is_absolute())
    }
    let dir = if cfg!(windows) {
        // Purely lexical, BEFORE any file-system call: a UNC / device /
        // non-drive verbatim `%LOCALAPPDATA%` would touch SMB (NTLM) or open
        // a device on the `canonicalize` below.
        let base = absolute(&env.local_app_data);
        if base.is_some_and(|b| !is_local_drive_path(b)) {
            return Err(ConfigError::NotWritable {
                message: "settings directory must be on a local drive".to_owned(),
            });
        }
        base.map(|b| b.join("k8x").join("config"))
    } else if cfg!(target_os = "macos") {
        absolute(&env.home).map(|h| h.join("Library").join("Application Support").join("k8x"))
    } else {
        absolute(&env.xdg_config_home)
            .map(|x| x.join("k8x"))
            .or_else(|| absolute(&env.home).map(|h| h.join(".config").join("k8x")))
    };
    let Some(dir) = dir else {
        return Err(ConfigError::NotWritable {
            message: "no per-user settings directory available".to_owned(),
        });
    };
    // Lexical check, then the same check on the canonical form of the deepest
    // existing ancestor (resolves links / 8.3 aliases that point inside one).
    let canonical_hit = dir
        .ancestors()
        .find_map(|a| fs::canonicalize(a).ok())
        .is_some_and(|c| has_credential_component(&c));
    if has_credential_component(&dir) || canonical_hit {
        return Err(ConfigError::NotWritable {
            message: "settings directory must not be inside a credential directory".to_owned(),
        });
    }
    Ok(dir)
}

/// True when the path starts with a drive-letter prefix (`C:\…` or
/// `\\?\C:\…`). UNC, `\\?\UNC\…`, device (`\\.\…`) and other verbatim
/// prefixes are refused. Lexical only; never touches the file system.
/// (Compiled everywhere; only Windows paths ever carry a prefix.)
fn is_local_drive_path(path: &Path) -> bool {
    matches!(
        path.components().next(),
        Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    )
}

/// True when a path component names a credential directory. On Windows
/// trailing dots and spaces are ignored (`.kube.` is `.kube`).
fn has_credential_component(path: &Path) -> bool {
    path.components().any(|c| match c {
        Component::Normal(n) => {
            let n = n.to_string_lossy().to_ascii_lowercase();
            let n = if cfg!(windows) {
                n.trim_end_matches(['.', ' '])
            } else {
                n.as_str()
            };
            CREDENTIAL_DIRS.contains(&n)
        }
        _ => false,
    })
}

/// True for symlinks and (on Windows) any reparse point (junction, ...).
fn is_link_like(md: &Metadata) -> bool {
    if md.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    false
}

/// Unix: writable by "other" (design D6; group-writable is trusted).
fn other_writable(md: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        md.permissions().mode() & 0o002 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = md;
        false
    }
}

fn io_err(path: &Path, what: &str) -> ConfigError {
    ConfigError::Io {
        path: path.display().to_string(),
        what: what.to_owned(),
    }
}

fn nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

/// What is on disk, after the trust and size checks.
pub(crate) enum Disk {
    Missing,
    /// Link / reparse point / other-writable / unreadable: ignored, read-only.
    Untrusted,
    TooLarge,
    /// Not UTF-8.
    Invalid,
    Text(String),
}

/// Defaults + the right warning for a non-text [`Disk`], else the parse.
fn snapshot_of(disk: &Disk) -> Parsed {
    let only = |w, writable| Parsed {
        snapshot: warn_only(w, writable),
        root: None,
    };
    match disk {
        Disk::Missing => Parsed {
            snapshot: SettingsSnapshot::defaults(),
            root: None,
        },
        Disk::Untrusted => only(SettingsWarning::Untrusted, false),
        Disk::TooLarge => only(SettingsWarning::TooLarge, true),
        Disk::Invalid => only(SettingsWarning::Corrupt, true),
        Disk::Text(t) => parse_inner(t),
    }
}

/// Text of a brand-new file: `{ "settingsVersion": 1 }`.
fn fresh_text() -> Result<String, ConfigError> {
    set_path_preserve("{}\n", &[SETTINGS_VERSION_KEY], &Value::from(SETTINGS_VERSION))
}

/// The settings file under one directory. Cheap; holds no file handle.
#[derive(Debug, Clone)]
pub struct SettingsStore {
    dir: PathBuf,
}

impl SettingsStore {
    /// Store rooted at `dir` (created on first write, owner-only on Unix).
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// `<dir>/settings.json`.
    #[must_use]
    pub fn path(&self) -> PathBuf {
        self.dir.join(SETTINGS_FILE_NAME)
    }

    /// Directory of the store.
    #[must_use]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Read the file (≤ [`SETTINGS_MAX_BYTES`]). Missing file = defaults.
    /// Never writes, never creates the directory, never fails.
    #[must_use]
    pub fn load(&self) -> SettingsSnapshot {
        snapshot_of(&self.read_disk()).snapshot
    }

    /// Write every `Some` field of `patch` (comment-preserving, atomic) and
    /// return the new snapshot.
    ///
    /// # Errors
    /// [`ConfigError::EmptyPatch`]; [`ConfigError::NewerVersion`];
    /// [`ConfigError::NotWritable`] (untrusted file/dir);
    /// [`ConfigError::Io`] (path + operation only).
    pub fn apply(&self, patch: &SettingsPatch) -> Result<SettingsSnapshot, ConfigError> {
        let entries = patch.entries()?;
        if entries.is_empty() {
            return Err(ConfigError::EmptyPatch);
        }
        let disk = self.read_disk();
        let parsed = snapshot_of(&disk);
        guard_writable(&disk, &parsed)?;

        // Existing valid object -> edit in place; otherwise a fresh file
        // (a corrupt / oversized / non-UTF-8 original is backed up first).
        let (mut text, backup) = match &disk {
            Disk::Text(t) if parsed.root.is_some() => {
                let version_ok = parsed
                    .root
                    .as_ref()
                    .and_then(|r| r.get(SETTINGS_VERSION_KEY))
                    .and_then(Value::as_u64)
                    .is_some_and(|n| n > 0);
                if version_ok {
                    (t.clone(), false)
                } else {
                    let v = Value::from(SETTINGS_VERSION);
                    (set_path_preserve(t, &[SETTINGS_VERSION_KEY], &v)?, false)
                }
            }
            Disk::Missing => (fresh_text()?, false),
            Disk::Text(t) if t.trim().is_empty() => (fresh_text()?, false),
            _ => (fresh_text()?, true),
        };
        for (key, value) in &entries {
            text = set_path_preserve(&text, &[key.as_str()], value)?;
        }
        // Never write a file we cannot read back as asked (e.g. a layout the
        // splice cannot edit safely).
        let after = parse_inner(&text);
        let out = after.snapshot;
        if out.warnings.contains(&SettingsWarning::Corrupt) || !patch.is_applied_in(&out) {
            return Err(unsafe_layout());
        }
        // Every key the patch does not name (unknown ones included) must be
        // exactly as before; only a missing/invalid version may be added.
        if let (Some(before), Some(after_root)) = (&parsed.root, &after.root) {
            let mut touched: Vec<&str> = patch.keys().iter().map(|k| k.as_str()).collect();
            let version_valid = before
                .get(SETTINGS_VERSION_KEY)
                .and_then(Value::as_u64)
                .is_some_and(|n| n > 0);
            if !version_valid {
                touched.push(SETTINGS_VERSION_KEY);
            }
            let untouched_keys: Vec<SettingKey> = SettingKey::ALL
                .into_iter()
                .filter(|k| !touched.contains(&k.as_str()))
                .collect();
            if !untouched_preserved(before, after_root, &touched)
                || !states_preserved(&parsed.snapshot, &out, &untouched_keys)
            {
                return Err(unsafe_layout());
            }
        }
        self.write_atomic(&text, backup)?;
        Ok(out)
    }

    /// Remove `keys` from the file (empty = all known keys) so they fall back
    /// to defaults; comments and unknown keys are kept. A missing file is
    /// not created.
    ///
    /// # Errors
    /// As [`SettingsStore::apply`] (except `EmptyPatch`).
    pub fn reset(&self, keys: &[SettingKey]) -> Result<SettingsSnapshot, ConfigError> {
        let keys = normalize_reset_keys(keys)?;
        let disk = self.read_disk();
        let parsed = snapshot_of(&disk);
        guard_writable(&disk, &parsed)?;
        match &disk {
            Disk::Missing => Ok(SettingsSnapshot::defaults()),
            Disk::Text(t) if t.trim().is_empty() => Ok(parsed.snapshot),
            Disk::Text(t) if parsed.root.is_some() => {
                let mut text = t.clone();
                for key in &keys {
                    text = remove_key_preserve(&text, key.as_str())?;
                }
                if text == *t {
                    return Ok(parsed.snapshot);
                }
                let after = parse_inner(&text);
                let touched: Vec<&str> = keys.iter().map(|k| k.as_str()).collect();
                let untouched_keys: Vec<SettingKey> = SettingKey::ALL
                    .into_iter()
                    .filter(|k| !keys.contains(k))
                    .collect();
                let preserved = match (&parsed.root, &after.root) {
                    (Some(before), Some(after_root)) => untouched_preserved(before, after_root, &touched),
                    _ => false,
                };
                let out = after.snapshot;
                if out.warnings.contains(&SettingsWarning::Corrupt)
                    || keys.iter().any(|k| out.modified.contains(k))
                    || !preserved
                    || !states_preserved(&parsed.snapshot, &out, &untouched_keys)
                {
                    return Err(unsafe_layout());
                }
                self.write_atomic(&text, false)?;
                Ok(out)
            }
            _ => {
                // Corrupt / oversized / non-UTF-8: back it up, start fresh.
                let text = fresh_text()?;
                self.write_atomic(&text, true)?;
                Ok(parse_inner(&text).snapshot)
            }
        }
    }

    /// Inspect directory + file (never follows links, never writes) and read
    /// at most [`SETTINGS_MAX_BYTES`] + 1 bytes.
    fn read_disk(&self) -> Disk {
        self.read_sibling(SETTINGS_FILE_NAME, SETTINGS_MAX_BYTES)
    }

    /// [`SettingsStore::read_disk`] for any file `name` beside
    /// `settings.json` (CS-36 trust store), capped at `max` bytes.
    pub(crate) fn read_sibling(&self, name: &str, max: u64) -> Disk {
        match fs::symlink_metadata(&self.dir) {
            Ok(md) if md.is_dir() && !is_link_like(&md) && !other_writable(&md) => {}
            Ok(_) => return Disk::Untrusted,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Disk::Missing,
            Err(_) => return Disk::Untrusted,
        }
        let path = self.dir.join(name);
        let path_md = match fs::symlink_metadata(&path) {
            Ok(md) if md.is_file() && !is_link_like(&md) && !other_writable(&md) => md,
            Ok(_) => return Disk::Untrusted,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Disk::Missing,
            Err(_) => return Disk::Untrusted,
        };
        let file = match open_read(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Disk::Missing,
            Err(_) => return Disk::Untrusted,
        };
        // Re-check on the handle we actually read: a link / reparse point, or
        // (Unix) a different file than the one inspected, means a swap.
        // Residual: a FIFO swapped in could block the open (needs O_NONBLOCK,
        // i.e. libc constants) - see design.md threat model.
        match file.metadata() {
            Ok(md)
                if md.is_file() && !is_link_like(&md) && !other_writable(&md) && same_file(&path_md, &md) =>
            {
                if md.len() > max {
                    return Disk::TooLarge;
                }
            }
            _ => return Disk::Untrusted,
        }
        let mut buf = Vec::new();
        if file.take(max.saturating_add(1)).read_to_end(&mut buf).is_err() {
            return Disk::Untrusted;
        }
        if u64::try_from(buf.len()).unwrap_or(u64::MAX) > max {
            return Disk::TooLarge;
        }
        match String::from_utf8(buf) {
            Ok(s) => match s.strip_prefix('\u{feff}') {
                Some(rest) => Disk::Text(rest.to_owned()),
                None => Disk::Text(s),
            },
            Err(_) => Disk::Invalid,
        }
    }

    /// Temp file (`create_new`, 0600 on Unix) in the same directory, fsync,
    /// optional backup of the old file, rename over `settings.json`. The temp
    /// file never survives an error.
    fn write_atomic(&self, text: &str, backup: bool) -> Result<(), ConfigError> {
        self.write_sibling_atomic(SETTINGS_FILE_NAME, text, backup)
    }

    /// [`SettingsStore::write_atomic`] for any file `name` beside
    /// `settings.json` (CS-36 trust store). `backup` renames the old file to
    /// `<name>.bak` first.
    pub(crate) fn write_sibling_atomic(
        &self,
        name: &str,
        text: &str,
        backup: bool,
    ) -> Result<(), ConfigError> {
        match fs::symlink_metadata(&self.dir) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                make_dir(&self.dir).map_err(|_| io_err(&self.dir, "create directory"))?;
            }
            Err(_) => return Err(io_err(&self.dir, "inspect directory")),
        }
        let path = self.dir.join(name);
        let tmp = self
            .dir
            .join(format!("{name}.tmp-{}-{}", std::process::id(), nanos()));
        let result = (|| {
            let mut f = open_new(&tmp).map_err(|_| io_err(&tmp, "create temporary file"))?;
            f.write_all(text.as_bytes())
                .map_err(|_| io_err(&tmp, "write temporary file"))?;
            f.sync_all().map_err(|_| io_err(&tmp, "sync temporary file"))?;
            drop(f);
            if backup {
                let bak = self.dir.join(format!("{name}{SETTINGS_BACKUP_SUFFIX}"));
                match fs::rename(&path, &bak) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => return Err(io_err(&path, "back up")),
                }
            }
            fs::rename(&tmp, &path).map_err(|_| io_err(&path, "replace"))
        })();
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
            return result;
        }
        #[cfg(unix)]
        {
            if let Ok(d) = File::open(&self.dir) {
                let _ = d.sync_all();
            }
        }
        Ok(())
    }
}

/// Raw view of `settings.json` for sibling modules that own root keys outside
/// [`SettingKey`] (`safe_cluster`). Never carries a reason string or content
/// beyond what the caller parses itself.
pub(crate) enum RawSettings {
    /// Missing file or whitespace only (defaults).
    Empty,
    /// A trusted, readable JSONC object.
    Object {
        text: String,
        root: serde_json::Map<String, Value>,
        /// `Some(found)` when `settingsVersion` is newer than supported.
        newer: Option<u32>,
    },
    /// Untrusted, oversized, non-UTF-8 or corrupt (incl. duplicate known keys).
    Unusable,
}

impl SettingsStore {
    /// Read the file through the same trust / size / JSONC path as
    /// [`SettingsStore::load`]. Never writes.
    pub(crate) fn read_raw(&self) -> RawSettings {
        match self.read_disk() {
            Disk::Missing => RawSettings::Empty,
            Disk::Text(t) if t.trim().is_empty() => RawSettings::Empty,
            Disk::Text(t) => {
                let parsed = parse_inner(&t);
                if parsed.snapshot.warnings.contains(&SettingsWarning::Corrupt) {
                    return RawSettings::Unusable;
                }
                let newer = parsed.snapshot.warnings.iter().find_map(|w| match w {
                    SettingsWarning::NewerVersion { found } => Some(*found),
                    _ => None,
                });
                match parsed.root {
                    Some(root) => RawSettings::Object { text: t, root, newer },
                    None => RawSettings::Unusable,
                }
            }
            Disk::Untrusted | Disk::TooLarge | Disk::Invalid => RawSettings::Unusable,
        }
    }

    /// Replace ONE root key (`key`, never a [`SettingKey`] or the version)
    /// of the file read as `current` with `value` (comment-preserving
    /// elsewhere, atomic, 0600, no backup). A missing/invalid version is
    /// added. `verify` sees the new text and root and must return `true`,
    /// else nothing is written. Every other root key must be unchanged.
    /// Returns the new root.
    ///
    /// # Errors
    /// [`ConfigError::NotWritable`] (untrusted / unusable file);
    /// [`ConfigError::NewerVersion`]; [`ConfigError::Parse`] when the result
    /// cannot be read back as asked; [`ConfigError::Io`].
    pub(crate) fn write_root_key(
        &self,
        current: &RawSettings,
        key: &str,
        value: &Value,
        verify: impl FnOnce(&str, &serde_json::Map<String, Value>) -> bool,
    ) -> Result<serde_json::Map<String, Value>, ConfigError> {
        if key == SETTINGS_VERSION_KEY || SettingKey::parse(key).is_some() {
            return Err(ConfigError::Unsupported {
                message: "not a sibling root key".to_owned(),
            });
        }
        let (mut text, before) = match current {
            RawSettings::Empty => (fresh_text()?, None),
            RawSettings::Object {
                newer: Some(found), ..
            } => {
                return Err(ConfigError::NewerVersion {
                    found: u64::from(*found),
                    supported: SETTINGS_VERSION,
                });
            }
            RawSettings::Object {
                text,
                root,
                newer: None,
            } => (text.clone(), Some(root)),
            RawSettings::Unusable => {
                return Err(ConfigError::NotWritable {
                    message: "settings file is unreadable, corrupt or untrusted - fix or remove it"
                        .to_owned(),
                });
            }
        };
        let mut touched = vec![key];
        if let Some(root) = before {
            let version_ok = root
                .get(SETTINGS_VERSION_KEY)
                .and_then(Value::as_u64)
                .is_some_and(|n| n > 0);
            if !version_ok {
                text = set_path_preserve(&text, &[SETTINGS_VERSION_KEY], &Value::from(SETTINGS_VERSION))?;
                touched.push(SETTINGS_VERSION_KEY);
            }
        }
        text = set_path_preserve(&text, &[key], value)?;
        let after = parse_inner(&text);
        let Some(after_root) = after.root else {
            return Err(unsafe_layout());
        };
        let unchanged = before.is_none_or(|b| untouched_preserved(b, &after_root, &touched));
        if after.snapshot.warnings.contains(&SettingsWarning::Corrupt)
            || after_root.get(key) != Some(value)
            || !unchanged
            || !verify(&text, &after_root)
        {
            return Err(unsafe_layout());
        }
        // Never write a file the loader would reject as oversized: that would
        // turn every later load Invalid and a later `apply` would drop keys.
        if u64::try_from(text.len()).unwrap_or(u64::MAX) > SETTINGS_MAX_BYTES {
            return Err(ConfigError::NotWritable {
                message: "settings file would exceed the size limit".to_owned(),
            });
        }
        self.write_atomic(&text, false)?;
        Ok(after_root)
    }
}

/// Every root key outside `touched` has the same value before and after, and
/// no such key appeared or vanished (unknown keys included).
fn untouched_preserved(
    before: &serde_json::Map<String, Value>,
    after: &serde_json::Map<String, Value>,
    touched: &[&str],
) -> bool {
    let kept = |m: &serde_json::Map<String, Value>| {
        m.iter()
            .filter(|(k, _)| !touched.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    kept(before) == kept(after)
}

/// Effective value and modified flag of each of `keys` are unchanged.
fn states_preserved(before: &SettingsSnapshot, after: &SettingsSnapshot, keys: &[SettingKey]) -> bool {
    let state = |s: &SettingsSnapshot, k: SettingKey| {
        let effective = match k {
            SettingKey::WorkbenchTheme => format!("{:?}", s.values.workbench_theme),
            SettingKey::TableDensity => format!("{:?}", s.values.table_density),
            SettingKey::ConfirmTypedDelete => format!("{:?}", s.values.confirm_typed_delete),
            SettingKey::WindowOnClusterSwitch => format!("{:?}", s.values.window_on_cluster_switch),
            SettingKey::WorkbenchGroupColors => format!("{:?}", s.values.workbench_group_colors),
            SettingKey::WorkbenchSideBarPinned => {
                format!("{:?}", s.values.workbench_side_bar_pinned)
            }
            SettingKey::WorkbenchPanelPinned => format!("{:?}", s.values.workbench_panel_pinned),
            SettingKey::WorkbenchAuxBarPinned => format!("{:?}", s.values.workbench_aux_bar_pinned),
            SettingKey::TerminalWindowsShell => format!("{:?}", s.values.terminal_windows_shell),
            SettingKey::InspectorPodLayout => format!("{:?}", s.values.inspector_pod_layout),
            SettingKey::InspectorRememberCollapsed => {
                format!("{:?}", s.values.inspector_remember_collapsed)
            }
            SettingKey::InspectorWidth => format!("{:?}", s.values.inspector_width),
            SettingKey::InspectorServiceEndpoints => {
                format!("{:?}", s.values.inspector_service_endpoints)
            }
            SettingKey::InspectorSectionShortcuts => {
                format!("{:?}", s.values.inspector_section_shortcuts)
            }
            SettingKey::InspectorPodRawJson => format!("{:?}", s.values.inspector_pod_raw_json),
            SettingKey::InspectorKeepDeletedSnapshot => {
                format!("{:?}", s.values.inspector_keep_deleted_snapshot)
            }
            SettingKey::TableSortCycle => format!("{:?}", s.values.table_sort_cycle),
            SettingKey::TableConfirmTypeThreshold => {
                format!("{:?}", s.values.table_confirm_type_threshold)
            }
            SettingKey::TableHiddenRowsOnFilter => format!("{:?}", s.values.table_hidden_rows_on_filter),
            SettingKey::TableRowMenuHover => format!("{:?}", s.values.table_row_menu_hover),
        };
        (effective, s.modified.contains(&k))
    };
    keys.iter().all(|&k| state(before, k) == state(after, k))
}

fn unsafe_layout() -> ConfigError {
    ConfigError::Parse {
        message: "settings file layout cannot be edited safely - fix or remove the file".to_owned(),
    }
}

/// Untrusted => `NotWritable`; newer version => `NewerVersion`.
fn guard_writable(disk: &Disk, parsed: &Parsed) -> Result<(), ConfigError> {
    if matches!(disk, Disk::Untrusted) {
        return Err(ConfigError::NotWritable {
            message: "settings file or directory is a link, writable by others or unreadable".to_owned(),
        });
    }
    for w in &parsed.snapshot.warnings {
        if let SettingsWarning::NewerVersion { found } = w {
            return Err(ConfigError::NewerVersion {
                found: u64::from(*found),
                supported: SETTINGS_VERSION,
            });
        }
    }
    Ok(())
}

/// Create the settings directory (recursively), owner-only on Unix.
fn make_dir(path: &Path) -> std::io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        b.mode(0o700);
    }
    b.create(path)
}

/// Read handle that never follows a final link on Windows
/// (`FILE_FLAG_OPEN_REPARSE_POINT`); plain open elsewhere.
fn open_read(path: &Path) -> std::io::Result<File> {
    let mut o = OpenOptions::new();
    o.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        o.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    o.open(path)
}

/// Unix: same device + inode; elsewhere the link-like check on the handle is
/// the swap detector, so this is `true`.
fn same_file(path_md: &Metadata, handle_md: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        path_md.dev() == handle_md.dev() && path_md.ino() == handle_md.ino()
    }
    #[cfg(not(unix))]
    {
        let _ = (path_md, handle_md);
        true
    }
}

/// `create_new` write handle, 0600 at open on Unix (Windows: inherited ACL).
fn open_new(path: &Path) -> std::io::Result<File> {
    let mut o = OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
}

// ---------------------------------------------------------------------------
// CS-24 R-24-0-i: owner-only append-only files (durable audit sink). Additive
// only — reuses the private trust helpers above; nothing above changes.
// ---------------------------------------------------------------------------

/// Name of the per-user audit directory.
pub const AUDIT_DIR_NAME: &str = "audit";

/// Per-user audit directory: Windows `%LOCALAPPDATA%\k8x\audit` (sibling of
/// the `config` directory); elsewhere `<settings_dir>/audit` (the settings
/// directory already is the `k8x` directory there). Inherits every check of
/// [`settings_dir`] (local drive only on Windows, no credential directory).
///
/// # Errors
/// [`ConfigError::NotWritable`] when no suitable directory exists.
pub fn audit_dir(env: &SettingsDirEnv) -> Result<PathBuf, ConfigError> {
    let settings = settings_dir(env)?;
    let base = if cfg!(windows) {
        settings
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| ConfigError::NotWritable {
                message: "no per-user audit directory available".to_owned(),
            })?
    } else {
        settings
    };
    Ok(base.join(AUDIT_DIR_NAME))
}

/// Create `path` (recursively; 0700 on Unix for every directory created) and
/// require the result to be a real directory: not a symlink / reparse point
/// and (Unix) not writable by others.
///
/// # Errors
/// [`ConfigError::Io`] when it cannot be created or inspected;
/// [`ConfigError::NotWritable`] when it is untrusted.
pub fn ensure_owner_only_dir(path: &Path) -> Result<(), ConfigError> {
    match fs::symlink_metadata(path) {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            make_dir(path).map_err(|_| io_err(path, "create directory"))?;
        }
        Err(_) => return Err(io_err(path, "inspect directory")),
    }
    match fs::symlink_metadata(path) {
        Ok(md) if md.is_dir() && !is_link_like(&md) && !other_writable(&md) => Ok(()),
        Ok(_) => Err(untrusted_append_target()),
        Err(_) => Err(io_err(path, "inspect directory")),
    }
}

/// Append handle on `path` (created 0600 on Unix; Windows: inherited ACL and
/// a final reparse point is opened, not followed). An existing path must be
/// a regular file that is not link-like and (Unix) not writable by others;
/// the opened handle is re-checked the same way and must still be the file
/// at `path` (Unix: same device + inode). Residual (as for the settings
/// file): on Unix a link planted between the check and the open is only
/// detected after the open (no `O_NOFOLLOW` without libc constants); the
/// directory is owner-only, so only the user can plant one.
///
/// # Errors
/// [`ConfigError::Io`] when it cannot be opened or inspected;
/// [`ConfigError::NotWritable`] when it is untrusted.
pub fn open_owner_only_append(path: &Path) -> Result<File, ConfigError> {
    match fs::symlink_metadata(path) {
        Ok(md) if md.is_file() && !is_link_like(&md) && !other_writable(&md) => {}
        Ok(_) => return Err(untrusted_append_target()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(io_err(path, "inspect file")),
    }
    let file = open_append(path).map_err(|_| io_err(path, "open for append"))?;
    let handle_md = file.metadata().map_err(|_| io_err(path, "inspect file"))?;
    let path_md = fs::symlink_metadata(path).map_err(|_| io_err(path, "inspect file"))?;
    let trusted = |md: &Metadata| md.is_file() && !is_link_like(md) && !other_writable(md);
    if trusted(&handle_md) && trusted(&path_md) && same_file(&path_md, &handle_md) {
        Ok(file)
    } else {
        Err(untrusted_append_target())
    }
}

/// Append `line` + `\n` to `<dir>/<file_name>` in one write, then sync.
/// `dir` is made owner-only ([`ensure_owner_only_dir`]); the file is opened
/// with [`open_owner_only_append`]. When a non-empty file would grow past
/// `max_bytes`, it is first renamed to `<file_name>.1` (replacing an older
/// `.1`) and a fresh file is started. `line` must not contain a line break.
/// `file_name` must be one plain path component (no separator, `.`, `..`,
/// root or prefix) so the file and its `.1` stay inside `dir` (L-8).
///
/// # Errors
/// [`ConfigError::Unsupported`] for a `file_name` that is not one plain
/// component or a line containing `\n`/`\r` (both checked before any file
/// system access); the errors of the two helpers; [`ConfigError::Io`] for
/// rotate / write / sync.
pub fn append_line_rotating(
    dir: &Path,
    file_name: &str,
    line: &str,
    max_bytes: u64,
) -> Result<(), ConfigError> {
    if !is_single_file_name(file_name) {
        return Err(ConfigError::Unsupported {
            message: "an append-only file name must be a single plain path component".to_owned(),
        });
    }
    if line.contains(['\n', '\r']) {
        return Err(ConfigError::Unsupported {
            message: "an append-only record must be a single line".to_owned(),
        });
    }
    ensure_owner_only_dir(dir)?;
    let path = dir.join(file_name);
    let mut file = open_owner_only_append(&path)?;
    let current = file.metadata().map_err(|_| io_err(&path, "inspect file"))?.len();
    let mut buf = Vec::with_capacity(line.len() + 1);
    buf.extend_from_slice(line.as_bytes());
    buf.push(b'\n');
    let incoming = u64::try_from(buf.len()).unwrap_or(u64::MAX);
    if current > 0 && current.saturating_add(incoming) > max_bytes {
        drop(file);
        let rotated = dir.join(format!("{file_name}.1"));
        fs::rename(&path, &rotated).map_err(|_| io_err(&path, "rotate"))?;
        file = open_owner_only_append(&path)?;
    }
    file.write_all(&buf).map_err(|_| io_err(&path, "append"))?;
    file.sync_data().map_err(|_| io_err(&path, "sync"))
}

/// Exactly one `Component::Normal` equal to the whole input (so a trailing
/// separator, `a/b`, `..`, `.`, a root or a drive prefix are all refused).
fn is_single_file_name(file_name: &str) -> bool {
    let mut parts = Path::new(file_name).components();
    matches!(
        (parts.next(), parts.next()),
        (Some(Component::Normal(n)), None) if n == std::ffi::OsStr::new(file_name)
    )
}

fn untrusted_append_target() -> ConfigError {
    ConfigError::NotWritable {
        message: "append target is a link, not a regular file/directory, or writable by others".to_owned(),
    }
}

/// Append (create if missing) handle, 0600 at creation on Unix; on Windows a
/// final reparse point is opened rather than followed.
fn open_append(path: &Path) -> std::io::Result<File> {
    let mut o = OpenOptions::new();
    o.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        o.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    o.open(path)
}
