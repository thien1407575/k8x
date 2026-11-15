//! Typed user settings store — `settings.json` (CS-07-0, Zone A, ADR-008 L1).
//!
//! Frozen contract: `openspec/changes/cs-07-settings/design.md` §3.1
//! (pinned by `crates/k8x-config/tests/settings.rs`).
//!
//! - One per-user JSONC file `<settings_dir>/settings.json` with FLAT,
//!   VS Code-style root keys (`"workbench.theme": "auto"`) plus
//!   `"settingsVersion": 1`. Nested objects are unknown keys.
//! - Only the closed [`SettingKey`] set is ever written; values are typed
//!   enums/bools — a caller cannot name an arbitrary key or path.
//! - [`SettingsStore::load`] never fails, never writes and never panics:
//!   unknown keys → warning, invalid values → default + warning, corrupt /
//!   oversized / untrusted file → defaults + warning.
//! - Writes are comment-preserving (`jsonc::set_path_preserve` /
//!   [`crate::jsonc::remove_key_preserve`]), atomic (temp file `create_new`
//!   0600 + rename), and back up a corrupt file to `settings.json.bak` first.
//! - Nothing here logs; errors and warnings carry key names, never values.
//!
//! Stub (`[red]`): every operation returns defaults / "not implemented".

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::error::ConfigError;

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

/// The closed set of L1 setting keys (file key = serde name).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Type)]
pub enum SettingKey {
    #[serde(rename = "workbench.theme")]
    WorkbenchTheme,
    #[serde(rename = "table.density")]
    TableDensity,
    #[serde(rename = "confirm.typedDelete")]
    ConfirmTypedDelete,
}

impl SettingKey {
    /// Canonical order (UI order, `modified` order, reset-all order).
    pub const ALL: [SettingKey; 3] = [
        SettingKey::WorkbenchTheme,
        SettingKey::TableDensity,
        SettingKey::ConfirmTypedDelete,
    ];

    /// File key (`"workbench.theme"`, ...).
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            SettingKey::WorkbenchTheme => "workbench.theme",
            SettingKey::TableDensity => "table.density",
            SettingKey::ConfirmTypedDelete => "confirm.typedDelete",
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
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            workbench_theme: ThemePreference::Auto,
            table_density: Density::Compact,
            confirm_typed_delete: true,
        }
    }
}

/// A partial update. Unknown fields are rejected at deserialization, so an
/// IPC caller can only address the closed key set.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch {
    #[serde(default)]
    pub workbench_theme: Option<ThemePreference>,
    #[serde(default)]
    pub table_density: Option<Density>,
    #[serde(default)]
    pub confirm_typed_delete: Option<bool>,
}

impl SettingsPatch {
    /// Keys this patch sets, in [`SettingKey::ALL`] order.
    #[must_use]
    pub fn keys(&self) -> Vec<SettingKey> {
        Vec::new()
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
    let _ = text;
    SettingsSnapshot::defaults()
}

/// Reset request → keys to reset: empty = every key; duplicates removed;
/// result in [`SettingKey::ALL`] order.
///
/// # Errors
/// Never in L1 (kept fallible for future caps).
pub fn normalize_reset_keys(keys: &[SettingKey]) -> Result<Vec<SettingKey>, ConfigError> {
    let _ = keys;
    Err(not_implemented())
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

/// Per-user settings directory (design §3.1 D3):
/// Windows `%LOCALAPPDATA%\k8x\config`; macOS
/// `$HOME/Library/Application Support/k8x`; Linux `$XDG_CONFIG_HOME/k8x`,
/// else `$HOME/.config/k8x`. Relative inputs are ignored. A result with a
/// `.kube` / `.ssh` / `.aws` / `.gnupg` component is refused.
///
/// # Errors
/// [`ConfigError::NotWritable`] when no suitable directory exists.
pub fn settings_dir(env: &SettingsDirEnv) -> Result<PathBuf, ConfigError> {
    let _ = env;
    Err(not_implemented())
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
        SettingsSnapshot::defaults()
    }

    /// Write every `Some` field of `patch` (comment-preserving, atomic) and
    /// return the new snapshot.
    ///
    /// # Errors
    /// [`ConfigError::EmptyPatch`]; [`ConfigError::NewerVersion`];
    /// [`ConfigError::NotWritable`] (untrusted file/dir);
    /// [`ConfigError::Io`] (path + operation only).
    pub fn apply(&self, patch: &SettingsPatch) -> Result<SettingsSnapshot, ConfigError> {
        let _ = patch;
        Err(not_implemented())
    }

    /// Remove `keys` from the file (empty = all known keys) so they fall back
    /// to defaults; comments and unknown keys are kept. A missing file is
    /// not created.
    ///
    /// # Errors
    /// As [`SettingsStore::apply`] (except `EmptyPatch`).
    pub fn reset(&self, keys: &[SettingKey]) -> Result<SettingsSnapshot, ConfigError> {
        let _ = keys;
        Err(not_implemented())
    }
}

fn not_implemented() -> ConfigError {
    ConfigError::Unsupported {
        message: "not implemented (CS-07-0 stub)".to_owned(),
    }
}
