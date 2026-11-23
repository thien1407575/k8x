//! Safe cluster flag (CS-37, Zone A, DECISIONS #54): per-context read-only
//! guard against mistakes. NOT a security boundary (RBAC unchanged).
//!
//! Frozen contract: `openspec/changes/cs-37-safe-cluster/design.md` §2
//! (pinned by `crates/k8x-config/tests/safe_cluster.rs`; the write-command
//! inventory by `crates/k8x-config/tests/safe_cluster_guard.rs`).
//!
//! PLANNER STUB (red commit): compile-only signatures. Every function below
//! returns a neutral value or an error; slice 37-1 (Opus) replaces the bodies.
//! Do not change a signature without updating design.md §2.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::error::ConfigError;
use crate::settings::SettingsStore;

/// Root key in `settings.json` (bool, default `true`). NOT a [`crate::settings::SettingKey`].
pub const SAFE_CLUSTER_AUTO_DETECT_KEY: &str = "safeCluster.autoDetect";
/// Root key in `settings.json` (object: context name -> bool). NOT a `SettingKey`.
pub const SAFE_CLUSTER_OVERRIDES_KEY: &str = "safeCluster.overrides";
/// Max entries in `safeCluster.overrides` (more = invalid, fail closed).
pub const SAFE_CLUSTER_MAX_OVERRIDES: usize = 512;
/// Max chars of a context name accepted as an override key.
pub const SAFE_CLUSTER_MAX_NAME_LEN: usize = 253;
/// Audit file name inside [`crate::settings::audit_dir`].
pub const SAFE_CLUSTER_AUDIT_FILE_NAME: &str = "cluster-safe.jsonl";
/// Audit rotation cap (same as the secret-reveal sink).
pub const SAFE_CLUSTER_AUDIT_MAX_BYTES: u64 = 4 * 1024 * 1024;

/// Which kubeconfig name carried the matching token.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum NameSource {
    Context,
    Cluster,
}

/// A name token that makes a cluster prod-like (lower-case token as matched).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NameMatch {
    pub source: NameSource,
    pub token: String,
}

/// Token rule (DECISIONS #54, feature.md §3) over ONE name: the first
/// matching token, lower-cased; `None` when no token matches.
#[must_use]
pub fn detect_token(_name: &str) -> Option<String> {
    None
}

/// Token rule over the context name first, then the kubeconfig cluster name.
#[must_use]
pub fn detect(_context_name: &str, _kube_cluster: Option<&str>) -> Option<NameMatch> {
    None
}

/// Effective safe-cluster configuration read from `settings.json`.
/// `Default` = auto-detect ON, no overrides (design.md §2.2).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SafeClusterConfig {
    pub auto_detect: bool,
    /// Context name -> manual override (`true` = manual on, `false` = manual off).
    pub overrides: BTreeMap<String, bool>,
}

/// Why a cluster is (not) safe. Shown verbatim by Settings › Clusters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SafeSource {
    /// Name-detected while `autoDetect` is on and no override exists.
    Auto { matched: NameMatch },
    /// Manual override on.
    ManualOn,
    /// Manual override off; `wouldMatch` = what auto-detect would have said.
    ManualOff {
        #[serde(rename = "wouldMatch")]
        would_match: Option<NameMatch>,
    },
    /// Neither an override nor an (enabled) name match.
    NotFlagged,
    /// `safeCluster.*` in `settings.json` is invalid: every cluster is safe.
    ConfigInvalid,
}

/// Effective state of one context.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SafeState {
    pub safe: bool,
    pub source: SafeSource,
}

/// Precedence: override > (autoDetect && name match) > not flagged.
#[must_use]
pub fn evaluate(_cfg: &SafeClusterConfig, _context_name: &str, _kube_cluster: Option<&str>) -> SafeState {
    SafeState {
        safe: false,
        source: SafeSource::NotFlagged,
    }
}

/// Result of reading `safeCluster.*` from the store. `Invalid` fails closed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SafeClusterLoad {
    Loaded(SafeClusterConfig),
    Invalid,
}

/// Typed refusal reason (mapped 1-1 to `IpcError::SafeCluster.reason`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum SafeClusterReason {
    /// The cluster is flagged safe.
    Flagged,
    /// `safeCluster.*` in `settings.json` is invalid / unreadable.
    ConfigInvalid,
    /// The guard has no state for this context (not loaded, poisoned lock).
    Unavailable,
}

/// A refused write. Carries the context name only (never object data).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SafeClusterRefusal {
    pub context_name: String,
    pub reason: SafeClusterReason,
}

/// THE guard (pure). `load = None` means "state not loaded" => refuse.
///
/// # Errors
/// [`SafeClusterRefusal`] when the context is safe, the config is invalid or
/// the state is unavailable.
pub fn require_writable(
    _load: Option<&SafeClusterLoad>,
    context_name: &str,
    _kube_cluster: Option<&str>,
) -> Result<(), SafeClusterRefusal> {
    Err(SafeClusterRefusal {
        context_name: context_name.to_owned(),
        reason: SafeClusterReason::Unavailable,
    })
}

/// Context name accepted as an override key: non-empty, at most
/// [`SAFE_CLUSTER_MAX_NAME_LEN`] chars, no control characters.
///
/// # Errors
/// [`ConfigError::Unsupported`] with a static message.
pub fn validate_context_name(_name: &str) -> Result<(), ConfigError> {
    Err(stub_error())
}

/// Read `safeCluster.*` (never writes). Missing file / keys = defaults;
/// invalid value, corrupt, oversized or untrusted file = `Invalid`.
#[must_use]
pub fn load_safe_cluster(_store: &SettingsStore) -> SafeClusterLoad {
    SafeClusterLoad::Invalid
}

/// Set (`Some`) or remove (`None` = reset to auto) one override; atomic,
/// comment-preserving; other keys untouched. Returns the new config.
///
/// # Errors
/// Invalid name, too many overrides, invalid existing config, store errors.
pub fn set_safe_cluster_override(
    _store: &SettingsStore,
    _context_name: &str,
    _value: Option<bool>,
) -> Result<SafeClusterConfig, ConfigError> {
    Err(stub_error())
}

/// Write `safeCluster.autoDetect`; overrides untouched. Returns the new config.
///
/// # Errors
/// Invalid existing config, store errors.
pub fn set_safe_cluster_auto_detect(
    _store: &SettingsStore,
    _enabled: bool,
) -> Result<SafeClusterConfig, ConfigError> {
    Err(stub_error())
}

/// Audit event name (cluster key only, value-free).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SafeAuditEvent {
    /// `cluster.safe.set`
    Set,
    /// `cluster.safe.clear`
    Clear,
}

impl SafeAuditEvent {
    /// `"cluster.safe.set"` / `"cluster.safe.clear"`.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        ""
    }
}

/// What caused the change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SafeAuditVia {
    /// Override switched on/off by the user.
    Manual,
    /// Override removed ("Reset to auto").
    Reset,
    /// Global `safeCluster.autoDetect` switched.
    AutoDetect,
}

/// One audit line. `context = None` only for `via = AutoDetect`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SafeClusterAuditRecord<'a> {
    pub event: SafeAuditEvent,
    pub context: Option<&'a str>,
    pub via: SafeAuditVia,
}

impl SafeClusterAuditRecord<'_> {
    /// One JSON object, no trailing newline (design.md §2.5).
    #[must_use]
    pub fn json_line(&self, _unix_ms: u64) -> String {
        String::new()
    }
}

/// One row of Settings › Clusters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SafeClusterEntry {
    pub context_name: String,
    pub kube_cluster: Option<String>,
    pub state: SafeState,
}

/// `safe_cluster_list` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SafeClusterList {
    pub auto_detect: bool,
    pub config_invalid: bool,
    pub entries: Vec<SafeClusterEntry>,
}

/// Build the list for `(context name, kubeconfig cluster name)` pairs, in
/// the given order. `Invalid` => `configInvalid`, every entry safe.
#[must_use]
pub fn build_list(_load: &SafeClusterLoad, _contexts: &[(String, Option<String>)]) -> SafeClusterList {
    SafeClusterList {
        auto_detect: false,
        config_invalid: false,
        entries: Vec::new(),
    }
}

/// `safe_cluster_set` request: `safe = None` resets the override to auto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SafeClusterSetRequest {
    pub context_name: String,
    pub safe: Option<bool>,
}

fn stub_error() -> ConfigError {
    ConfigError::Unsupported {
        message: "safe cluster: not implemented (CS-37 slice 37-1)".to_owned(),
    }
}
