//! Per-key Secret reveal (CS-24-0, treated as Zone A — Opus writes, Fable
//! reviews; openspec/changes/cs-24-config-secret-data/design.md).
//!
//! The ONLY path by which a Secret value leaves the backend: one key per
//! call, every attempt audited (value-free), `agentAllowed:false`, never
//! reachable from MCP/agents (DECISIONS #33/#34/#44).
//!
//! Rules:
//! - static validation first (Secret-only `ResourceRef`, key rule) ⇒ 0 requests;
//! - then `window::resolve_cluster` (CS-23 F1), then the per-window throttle,
//!   then the connection lookup; only the resolved cluster id is used;
//! - the decoded value lives only in [`SecretValue`] (redacting `Debug`, no
//!   `Display`) and in the serialized IPC response; it never reaches
//!   `tracing`, the audit record or an [`IpcError`];
//! - a typed `Secret` is never held (its derived `Debug` prints `data`);
//! - audit sink: `tracing` target `k8x::audit` (`k8x-store` audit is not
//!   wired into k8x-app — OQ-24-8), fields from
//!   [`k8x_core::redact::SecretAuditRecord`] only.
//!
//! STATUS: the `#[tauri::command] secret_reveal` and its capped Secret GET
//! are pending — `discovery::fetch_capped` is `pub(crate)` in k8x-kube and
//! k8x-app has no `kube` dependency, so the GET needs a k8x-kube helper
//! outside the 24-0 allowed files (see tasks.md "24-0 scope blocker").

use std::sync::{LazyLock, Mutex};
use std::time::Instant;

use k8x_core::redact::{
    RevealOutcome, RevealThrottle, SECRET_REVEAL_MAX_BYTES, SECRET_REVEAL_THROTTLE_LIMIT,
    SECRET_REVEAL_THROTTLE_WINDOW, SecretAuditRecord, is_valid_secret_key,
};
use k8x_kube::manifest::ResourceRef;
use serde::Serialize;
use specta::Type;

use crate::ipc_error::IpcError;

/// A decoded UTF-8 Secret value. Serializes as a plain string (IPC response
/// only); `Debug` never prints it; no `Display`, no `Clone`.
#[derive(Serialize, Type)]
#[serde(transparent)]
pub struct SecretValue(String);

impl From<String> for SecretValue {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl std::fmt::Debug for SecretValue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretValue(<redacted>)")
    }
}

/// Result of one reveal (wire: camelCase, tag `type`).
#[derive(Debug, Serialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SecretReveal {
    /// UTF-8 value, decoded server side, ≤ [`SECRET_REVEAL_MAX_BYTES`].
    #[serde(rename_all = "camelCase")]
    Text { value: SecretValue, byte_len: u32 },
    /// Not UTF-8: length only, never the bytes.
    #[serde(rename_all = "camelCase")]
    Binary { byte_len: u32 },
    /// Over [`SECRET_REVEAL_MAX_BYTES`]: length only.
    #[serde(rename_all = "camelCase")]
    TooLarge { byte_len: u32 },
}

impl SecretReveal {
    /// Audit outcome of this result.
    #[must_use]
    pub fn outcome(&self) -> RevealOutcome {
        match self {
            Self::Text { .. } => RevealOutcome::Revealed,
            Self::Binary { .. } => RevealOutcome::Binary,
            Self::TooLarge { .. } => RevealOutcome::TooLarge,
        }
    }

    /// Decoded byte length (saturating at `u32::MAX`).
    #[must_use]
    pub fn byte_len(&self) -> u32 {
        match self {
            Self::Text { byte_len, .. } | Self::Binary { byte_len } | Self::TooLarge { byte_len } => {
                *byte_len
            }
        }
    }
}

/// Classify one decoded value: over the cap ⇒ `TooLarge`, not UTF-8 ⇒
/// `Binary`, else `Text`. The bytes are consumed; nothing is copied.
#[must_use]
pub fn classify_secret_bytes(bytes: Vec<u8>) -> SecretReveal {
    let byte_len = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
    if bytes.len() > SECRET_REVEAL_MAX_BYTES {
        return SecretReveal::TooLarge { byte_len };
    }
    match String::from_utf8(bytes) {
        Ok(text) => SecretReveal::Text {
            value: SecretValue(text),
            byte_len,
        },
        Err(_) => SecretReveal::Binary { byte_len },
    }
}

/// Boundary check (before any lock or request): the target must be a
/// namespaced core `v1` `secrets` object with valid names, and `key` must
/// satisfy the Kubernetes data-key rule. Errors never echo the key.
///
/// # Errors
/// [`IpcError::Invalid`] naming the field.
pub fn validate_reveal_target(target: &ResourceRef, key: &str) -> Result<(), IpcError> {
    if !target.group.is_empty() || target.version != "v1" || target.resource != "secrets" {
        return Err(invalid(
            "`target` must be a core v1 Secret — only Secret keys can be revealed",
        ));
    }
    if target.namespace.is_none() {
        return Err(invalid("`target.namespace` is required — Secrets are namespaced"));
    }
    target.validate().map_err(IpcError::from)?;
    if !is_valid_secret_key(key) {
        return Err(invalid(
            "invalid `key`: must be 1-253 characters of letters, digits, '-', '_' or '.' (not '.', '..' or starting with '..')",
        ));
    }
    Ok(())
}

/// Process-wide reveal throttle keyed by window label (OQ-24-11). Lives here
/// rather than in `AppState` because `state.rs` is outside the 24-0 files;
/// expired buckets are pruned on every call (no close-hook reset).
static THROTTLE: LazyLock<Mutex<RevealThrottle>> = LazyLock::new(|| {
    Mutex::new(RevealThrottle::new(
        SECRET_REVEAL_THROTTLE_LIMIT,
        SECRET_REVEAL_THROTTLE_WINDOW,
    ))
});

/// Take one reveal slot for `window_label`. A poisoned lock fails closed
/// (treated as throttled).
///
/// # Errors
/// [`throttled_error`] when the window used its 30 reveals in the last minute.
pub fn acquire_reveal_slot(window_label: &str) -> Result<(), IpcError> {
    let allowed = THROTTLE
        .lock()
        .map(|mut t| t.try_acquire(window_label, Instant::now()))
        .unwrap_or(false);
    if allowed { Ok(()) } else { Err(throttled_error()) }
}

/// Distinct throttle error (UI copy keys on the reason token, not on 429).
#[must_use]
pub fn throttled_error() -> IpcError {
    IpcError::K8s {
        code: 429,
        reason: "RevealThrottled".to_owned(),
        hint: "too many reveals from this window — wait a minute and try again".to_owned(),
    }
}

/// Write the value-free audit record of one attempt (sink: `tracing`
/// target `k8x::audit`). Text fields are escaped and bounded by
/// [`SecretAuditRecord::fields`].
pub fn audit_secret_reveal(rec: &SecretAuditRecord<'_>) {
    let [window, cluster, namespace, name, key] = rec.fields();
    tracing::info!(
        target: "k8x::audit",
        window = %window,
        cluster = %cluster,
        namespace = %namespace,
        name = %name,
        key = %key,
        outcome = rec.outcome.as_str(),
        byte_len = rec.byte_len,
        "secret reveal"
    );
}

fn invalid(message: &str) -> IpcError {
    IpcError::Invalid {
        message: message.to_owned(),
    }
}
