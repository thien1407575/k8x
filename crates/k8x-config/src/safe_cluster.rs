//! Safe cluster flag (CS-37, Zone A, DECISIONS #54): per-context read-only
//! guard against mistakes. NOT a security boundary (RBAC unchanged).
//!
//! Frozen contract: `openspec/changes/cs-37-safe-cluster/design.md` §2
//! (pinned by `crates/k8x-config/tests/safe_cluster.rs`; the write-command
//! inventory by `crates/k8x-config/tests/safe_cluster_guard.rs`).
//!
//! Do not change a signature without updating design.md §2.

use std::collections::{BTreeMap, BTreeSet};

use jsonc_parser::ast::Value as AstValue;
use jsonc_parser::{CollectOptions, ParseOptions, parse_to_ast};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use specta::Type;

use crate::error::ConfigError;
use crate::jsonc::has_duplicate_root_name;
use crate::settings::{RawSettings, SettingsStore};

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
pub fn detect_token(name: &str) -> Option<String> {
    name.split(|c: char| !c.is_ascii_alphanumeric())
        .map(str::to_ascii_lowercase)
        .find(|t| is_prod_token(t))
}

/// `prod`, `prd`, `production`, or `prod`/`prd` followed by ASCII digits only.
fn is_prod_token(token: &str) -> bool {
    if token == "production" {
        return true;
    }
    token
        .strip_prefix("prod")
        .or_else(|| token.strip_prefix("prd"))
        .is_some_and(|rest| rest.bytes().all(|b| b.is_ascii_digit()))
}

/// Token rule over the context name first, then the kubeconfig cluster name.
#[must_use]
pub fn detect(context_name: &str, kube_cluster: Option<&str>) -> Option<NameMatch> {
    if let Some(token) = detect_token(context_name) {
        return Some(NameMatch {
            source: NameSource::Context,
            token,
        });
    }
    kube_cluster.and_then(detect_token).map(|token| NameMatch {
        source: NameSource::Cluster,
        token,
    })
}

/// Effective safe-cluster configuration read from `settings.json`.
/// `Default` = auto-detect ON, no overrides (design.md §2.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SafeClusterConfig {
    pub auto_detect: bool,
    /// Context name -> manual override (`true` = manual on, `false` = manual off).
    pub overrides: BTreeMap<String, bool>,
}

impl Default for SafeClusterConfig {
    fn default() -> Self {
        Self {
            auto_detect: true,
            overrides: BTreeMap::new(),
        }
    }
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
pub fn evaluate(cfg: &SafeClusterConfig, context_name: &str, kube_cluster: Option<&str>) -> SafeState {
    match cfg.overrides.get(context_name) {
        Some(true) => SafeState {
            safe: true,
            source: SafeSource::ManualOn,
        },
        Some(false) => SafeState {
            safe: false,
            source: SafeSource::ManualOff {
                would_match: detect(context_name, kube_cluster),
            },
        },
        None => match detect(context_name, kube_cluster).filter(|_| cfg.auto_detect) {
            Some(matched) => SafeState {
                safe: true,
                source: SafeSource::Auto { matched },
            },
            None => SafeState {
                safe: false,
                source: SafeSource::NotFlagged,
            },
        },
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
    load: Option<&SafeClusterLoad>,
    context_name: &str,
    kube_cluster: Option<&str>,
) -> Result<(), SafeClusterRefusal> {
    let reason = match load {
        None => SafeClusterReason::Unavailable,
        Some(SafeClusterLoad::Invalid) => SafeClusterReason::ConfigInvalid,
        Some(SafeClusterLoad::Loaded(cfg)) => {
            if !evaluate(cfg, context_name, kube_cluster).safe {
                return Ok(());
            }
            SafeClusterReason::Flagged
        }
    };
    Err(SafeClusterRefusal {
        context_name: context_name.to_owned(),
        reason,
    })
}

/// Context name accepted as an override key: non-empty, at most
/// [`SAFE_CLUSTER_MAX_NAME_LEN`] chars, no control characters, no line
/// separators and no bidi controls (they would spoof the name in the UI).
///
/// # Errors
/// [`ConfigError::Unsupported`] with a static message.
pub fn validate_context_name(name: &str) -> Result<(), ConfigError> {
    if name.is_empty()
        || name.chars().count() > SAFE_CLUSTER_MAX_NAME_LEN
        || name.chars().any(|c| c.is_control() || is_spoofing_char(c))
    {
        return Err(ConfigError::Unsupported {
            message: "invalid context name (empty, too long or control characters)".to_owned(),
        });
    }
    Ok(())
}

/// Line/paragraph separators and bidi embedding, override and isolate marks.
fn is_spoofing_char(c: char) -> bool {
    matches!(
        c,
        '\u{200E}' | '\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
    )
}

/// True when a root `safeCluster.overrides` object in `text` names one
/// context twice (decoded names, so an escaped name equals its plain form):
/// serde keeps the last one, so the file is ambiguous. Unparsable text counts
/// as a duplicate (fail closed). Runs only on text the settings loader
/// already accepted (size and nesting checked first).
fn overrides_have_duplicate(text: &str) -> bool {
    let Ok(parsed) = parse_to_ast(text, &CollectOptions::default(), &ParseOptions::default()) else {
        return true;
    };
    let Some(AstValue::Object(root)) = parsed.value else {
        return false;
    };
    for prop in &root.properties {
        if prop.name.as_str() != SAFE_CLUSTER_OVERRIDES_KEY {
            continue;
        }
        if let AstValue::Object(obj) = &prop.value {
            let mut seen = BTreeSet::new();
            for entry in &obj.properties {
                if !seen.insert(entry.name.as_str()) {
                    return true;
                }
            }
        }
    }
    false
}

/// `safeCluster.*` from one parsed root object; `None` = invalid.
/// `text` is the file the root was parsed from (duplicate-name check).
fn config_from_root(text: &str, root: &Map<String, Value>) -> Option<SafeClusterConfig> {
    // serde_json keeps the last of two same-named keys while the splice edits
    // the first one: a duplicated safe key is invalid (fail closed).
    if has_duplicate_root_name(text, &[SAFE_CLUSTER_AUTO_DETECT_KEY, SAFE_CLUSTER_OVERRIDES_KEY])
        || overrides_have_duplicate(text)
    {
        return None;
    }
    let mut cfg = SafeClusterConfig::default();
    if let Some(v) = root.get(SAFE_CLUSTER_AUTO_DETECT_KEY) {
        cfg.auto_detect = v.as_bool()?;
    }
    if let Some(v) = root.get(SAFE_CLUSTER_OVERRIDES_KEY) {
        let obj = v.as_object()?;
        if obj.len() > SAFE_CLUSTER_MAX_OVERRIDES {
            return None;
        }
        for (name, flag) in obj {
            validate_context_name(name).ok()?;
            cfg.overrides.insert(name.clone(), flag.as_bool()?);
        }
    }
    Some(cfg)
}

/// Current raw file and its config (`None` = invalid, fails closed).
fn read_current(store: &SettingsStore) -> (RawSettings, Option<SafeClusterConfig>) {
    let raw = store.read_raw();
    let cfg = match &raw {
        RawSettings::Empty => Some(SafeClusterConfig::default()),
        RawSettings::Object { text, root, .. } => config_from_root(text, root),
        RawSettings::Unusable => None,
    };
    (raw, cfg)
}

fn invalid_config() -> ConfigError {
    ConfigError::NotWritable {
        message: "safeCluster settings are invalid; fix settings.json first".to_owned(),
    }
}

/// Write one safe root key; the written file must read back as `expected`.
fn write_config(
    store: &SettingsStore,
    raw: &RawSettings,
    key: &str,
    value: &Value,
    expected: SafeClusterConfig,
) -> Result<SafeClusterConfig, ConfigError> {
    store.write_root_key(raw, key, value, |text, root| {
        config_from_root(text, root).as_ref() == Some(&expected)
    })?;
    Ok(expected)
}

/// Read `safeCluster.*` (never writes). Missing file / keys = defaults;
/// invalid value, corrupt, oversized or untrusted file = `Invalid`.
#[must_use]
pub fn load_safe_cluster(store: &SettingsStore) -> SafeClusterLoad {
    match read_current(store).1 {
        Some(cfg) => SafeClusterLoad::Loaded(cfg),
        None => SafeClusterLoad::Invalid,
    }
}

/// Set (`Some`) or remove (`None` = reset to auto) one override; atomic,
/// comment-preserving; other keys untouched. Returns the new config.
/// The caller must hold the app's settings write lock (read-modify-write).
///
/// # Errors
/// Invalid name, too many overrides, invalid existing config, store errors.
pub fn set_safe_cluster_override(
    store: &SettingsStore,
    context_name: &str,
    value: Option<bool>,
) -> Result<SafeClusterConfig, ConfigError> {
    validate_context_name(context_name)?;
    let (raw, cfg) = read_current(store);
    let current = cfg.ok_or_else(invalid_config)?;
    let mut next = current.clone();
    match value {
        Some(flag) => {
            if !next.overrides.contains_key(context_name)
                && next.overrides.len() >= SAFE_CLUSTER_MAX_OVERRIDES
            {
                return Err(ConfigError::Unsupported {
                    message: format!("too many safe-cluster overrides (max {SAFE_CLUSTER_MAX_OVERRIDES})"),
                });
            }
            next.overrides.insert(context_name.to_owned(), flag);
        }
        None => {
            next.overrides.remove(context_name);
        }
    }
    if next == current {
        return Ok(current);
    }
    let overrides: Map<String, Value> = next
        .overrides
        .iter()
        .map(|(k, v)| (k.clone(), Value::Bool(*v)))
        .collect();
    write_config(
        store,
        &raw,
        SAFE_CLUSTER_OVERRIDES_KEY,
        &Value::Object(overrides),
        next,
    )
}

/// Write `safeCluster.autoDetect`; overrides untouched. Returns the new config.
/// The caller must hold the app's settings write lock (read-modify-write).
///
/// # Errors
/// Invalid existing config, store errors.
pub fn set_safe_cluster_auto_detect(
    store: &SettingsStore,
    enabled: bool,
) -> Result<SafeClusterConfig, ConfigError> {
    let (raw, cfg) = read_current(store);
    let current = cfg.ok_or_else(invalid_config)?;
    let next = SafeClusterConfig {
        auto_detect: enabled,
        ..current
    };
    write_config(
        store,
        &raw,
        SAFE_CLUSTER_AUTO_DETECT_KEY,
        &Value::Bool(enabled),
        next,
    )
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
        match self {
            SafeAuditEvent::Set => "cluster.safe.set",
            SafeAuditEvent::Clear => "cluster.safe.clear",
        }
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

impl SafeAuditVia {
    fn as_str(self) -> &'static str {
        match self {
            SafeAuditVia::Manual => "manual",
            SafeAuditVia::Reset => "reset",
            SafeAuditVia::AutoDetect => "autoDetect",
        }
    }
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
    pub fn json_line(&self, unix_ms: u64) -> String {
        serde_json::json!({
            "ts": unix_ms,
            "event": self.event.as_str(),
            "context": self.context,
            "via": self.via.as_str(),
        })
        .to_string()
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
pub fn build_list(load: &SafeClusterLoad, contexts: &[(String, Option<String>)]) -> SafeClusterList {
    let cfg = match load {
        SafeClusterLoad::Loaded(cfg) => Some(cfg),
        SafeClusterLoad::Invalid => None,
    };
    let entries = contexts
        .iter()
        .map(|(context_name, kube_cluster)| SafeClusterEntry {
            context_name: context_name.clone(),
            kube_cluster: kube_cluster.clone(),
            state: match cfg {
                Some(cfg) => evaluate(cfg, context_name, kube_cluster.as_deref()),
                None => SafeState {
                    safe: true,
                    source: SafeSource::ConfigInvalid,
                },
            },
        })
        .collect();
    SafeClusterList {
        auto_detect: cfg.is_none_or(|c| c.auto_detect),
        config_invalid: cfg.is_none(),
        entries,
    }
}

/// `safe_cluster_set` request: `safe = None` resets the override to auto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SafeClusterSetRequest {
    pub context_name: String,
    pub safe: Option<bool>,
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;
    use crate::settings::{SETTINGS_FILE_NAME, SETTINGS_MAX_BYTES};

    static NEXT: AtomicU32 = AtomicU32::new(0);

    struct Tmp(PathBuf);

    impl Tmp {
        fn new() -> Self {
            let n = NEXT.fetch_add(1, Ordering::SeqCst);
            let p = std::env::temp_dir().join(format!("k8x-cs37u-{}-{n}", std::process::id()));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(&p).expect("test-only: mkdir");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).expect("test-only: chmod");
            }
            Tmp(p)
        }
        fn store(&self, text: &str) -> SettingsStore {
            fs::write(self.file(), text).expect("test-only: write");
            SettingsStore::new(self.0.clone())
        }
        fn file(&self) -> PathBuf {
            self.0.join(SETTINGS_FILE_NAME)
        }
        fn bytes(&self) -> Vec<u8> {
            fs::read(self.file()).expect("test-only: read")
        }
    }

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn max() -> usize {
        usize::try_from(SETTINGS_MAX_BYTES).expect("test-only: fits")
    }

    #[test]
    fn setter_refuses_to_grow_file_past_the_size_limit() {
        let t = Tmp::new();
        let head = "{\n  \"settingsVersion\": 1,\n  // ";
        let tail = "\n  \"safeCluster.autoDetect\": true\n}\n";
        let pad = "x".repeat(max() - head.len() - tail.len() - 4);
        let store = t.store(&format!("{head}{pad}{tail}"));
        let before = t.bytes();
        assert!(matches!(
            load_safe_cluster(&store),
            SafeClusterLoad::Loaded(ref c) if c.auto_detect
        ));
        let err = set_safe_cluster_override(&store, "prod-eu", Some(true));
        assert!(matches!(err, Err(ConfigError::NotWritable { .. })), "{err:?}");
        assert_eq!(t.bytes(), before, "file must be untouched");
        assert!(matches!(load_safe_cluster(&store), SafeClusterLoad::Loaded(_)));
    }

    #[test]
    fn duplicate_override_names_are_invalid() {
        let t = Tmp::new();
        for text in [
            r#"{"settingsVersion":1,"safeCluster.overrides":{"a":true,"a":false}}"#,
            // Escaped name: `a` decodes to `a`.
            concat!(
                r#"{"settingsVersion":1,"safeCluster.overrides":{"a":true,""#,
                "\\",
                r#"u0061":false}}"#
            ),
        ] {
            let store = t.store(text);
            assert_eq!(load_safe_cluster(&store), SafeClusterLoad::Invalid, "{text}");
            assert!(set_safe_cluster_auto_detect(&store, false).is_err());
        }
    }

    #[test]
    fn duplicate_root_key_is_invalid() {
        let t = Tmp::new();
        let store =
            t.store(r#"{"settingsVersion":1,"safeCluster.autoDetect":true,"safeCluster.autoDetect":false}"#);
        assert_eq!(load_safe_cluster(&store), SafeClusterLoad::Invalid);
    }

    #[test]
    fn newer_version_is_read_but_never_written() {
        let t = Tmp::new();
        let store = t.store(r#"{"settingsVersion":999,"safeCluster.autoDetect":false}"#);
        let before = t.bytes();
        assert!(matches!(
            load_safe_cluster(&store),
            SafeClusterLoad::Loaded(ref c) if !c.auto_detect
        ));
        let err = set_safe_cluster_override(&store, "prod-eu", Some(true));
        assert!(matches!(err, Err(ConfigError::NewerVersion { .. })), "{err:?}");
        assert_eq!(t.bytes(), before);
    }

    #[test]
    fn bom_file_is_read_and_comments_survive_a_write() {
        let t = Tmp::new();
        let store = t.store("\u{FEFF}{\n  // keep me\n  \"settingsVersion\": 1 /* and me */\n}\n");
        assert!(matches!(load_safe_cluster(&store), SafeClusterLoad::Loaded(_)));
        set_safe_cluster_override(&store, "prod-eu", Some(true)).expect("write");
        let text = String::from_utf8(t.bytes()).expect("utf8");
        // The loader strips the BOM; every settings writer saves without it.
        assert!(text.contains("// keep me") && text.contains("/* and me */"));
        assert!(matches!(
            load_safe_cluster(&store),
            SafeClusterLoad::Loaded(ref c) if c.overrides.get("prod-eu") == Some(&true)
        ));
    }

    #[test]
    fn oversized_file_is_invalid() {
        let t = Tmp::new();
        let pad = " ".repeat(max());
        let store = t.store(&format!("{{\"settingsVersion\":1{pad}}}"));
        assert_eq!(load_safe_cluster(&store), SafeClusterLoad::Invalid);
        assert!(set_safe_cluster_auto_detect(&store, false).is_err());
    }

    #[test]
    fn spoofing_characters_are_rejected_in_names() {
        for name in [
            "a\u{2028}b",
            "a\u{2029}b",
            "\u{202E}dorp",
            "x\u{2066}y\u{2069}",
            "a\u{200F}",
        ] {
            assert!(validate_context_name(name).is_err(), "{name:?}");
        }
        assert!(validate_context_name("prod-eu.example.com").is_ok());
        let t = Tmp::new();
        let store = t.store(r#"{"settingsVersion":1,"safeCluster.overrides":{"a\u202Eb":true}}"#);
        assert_eq!(load_safe_cluster(&store), SafeClusterLoad::Invalid);
    }
}
