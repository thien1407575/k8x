//! Per-key Secret reveal (CS-24-0, treated as Zone A — Opus writes, Fable
//! reviews; openspec/changes/cs-24-config-secret-data/design.md, rulings
//! R-24-0-a..d in its tasks.md).
//!
//! The ONLY path by which a Secret value leaves the backend: one key per
//! call, every attempt audited (value-free), `agentAllowed:false`, never
//! reachable from MCP/agents (DECISIONS #33/#34/#44).
//!
//! Order of `secret_reveal` (R-24-0-c):
//! 1. per-window throttle FIRST — every attempt takes a slot, valid or not,
//!    so a hostile renderer cannot flood the audit sink with unthrottled
//!    `invalid` records; a throttled window gets at most one `throttled`
//!    audit line per period, the rest are counted (`suppressed`) and the
//!    count is always written later (next throttled line, the window's next
//!    allowed attempt, or a summary line when the idle entry is pruned);
//! 2. static validation (`clusterId`, Secret-only `ResourceRef`, key rule)
//!    ⇒ zero requests;
//! 3. `window::resolve_cluster` (CS-23 F1) before any lookup; from here on
//!    only the resolved id is used;
//! 4. connection lookup (never auto-connect), ONE capped GET
//!    (`k8x_kube::secret_reveal::read_secret_key`), classification;
//! 5. `window_is_bound` re-check before the value is returned;
//! 6. exactly one audit record per attempt (except suppressed throttled ones).
//!
//! The decoded value lives only in `SecretBytes` / [`SecretValue`] (redacting
//! `Debug`, no `Display`) and in the serialized IPC response; it never
//! reaches `tracing`, the audit record or an [`IpcError`]. A typed `Secret`
//! is never held (its derived `Debug` prints `data`). Audit sink: `tracing`
//! target `k8x::audit` (`k8x-store` audit is not wired into k8x-app —
//! OQ-24-8), fields from [`k8x_core::redact::SecretAuditRecord`] only.

use std::sync::{Arc, LazyLock, Mutex};
use std::time::Instant;

use k8x_core::echo::not_connected_message;
use k8x_core::redact::{
    RevealOutcome, RevealThrottle, SECRET_REVEAL_MAX_BYTES, SECRET_REVEAL_THROTTLE_LIMIT,
    SECRET_REVEAL_THROTTLE_WINDOW, SecretAuditRecord, ThrottleAuditGate, is_valid_secret_key,
};
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::{MAX_CLUSTER_ID_CHARS, ResourceRef};
use k8x_kube::secret_reveal::{SECRET_REVEAL_TIMEOUT, read_secret_key};
use serde::Serialize;
use specta::Type;

use crate::ipc_error::IpcError;
use crate::state::AppState;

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

/// Reveal one key of one Secret of this window's cluster.
///
/// # Errors
/// [`IpcError::K8s`] `429 RevealThrottled` (throttle), [`IpcError::Invalid`]
/// (validation, foreign cluster claim, window rebound mid-call),
/// [`IpcError::NotFound`] (cluster not connected), [`IpcError::K8s`] 403 /
/// 404 (object or key) / too large / timeout — static hints only.
#[tauri::command]
#[specta::specta]
pub async fn secret_reveal(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
    key: String,
) -> Result<SecretReveal, IpcError> {
    let label = window.label().to_owned();
    let namespace = target.namespace.as_deref().unwrap_or_default();

    // 1. Throttle FIRST (R-24-0-c): every attempt takes a slot.
    let (decision, flushed) = take_reveal_slot(&label);
    for (gone, suppressed) in &flushed {
        audit_suppressed_summary(gone, *suppressed);
    }
    let pending = match decision {
        SlotDecision::Allowed { pending } => pending,
        SlotDecision::Throttled { audit } => {
            if let Some(suppressed) = audit {
                audit_secret_reveal(
                    &SecretAuditRecord {
                        window: &label,
                        cluster: &cluster_id,
                        namespace,
                        name: &target.name,
                        key: &key,
                        outcome: RevealOutcome::Throttled,
                        byte_len: None,
                    },
                    Some(suppressed),
                );
            }
            return Err(throttled_error());
        }
    };

    // 2-5. The audit names the claimed cluster until it is resolved.
    let mut audit_cluster = cluster_id.clone();
    let result = async {
        validate_reveal_request(&cluster_id, &target, &key)?;
        // CS-23 F1: the binding is the authority; the client id is only a
        // claim. From here on only the resolved id is used.
        let resolved = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
        audit_cluster.clone_from(&resolved);
        read_and_classify(&state, &label, &resolved, &target, &key).await
    }
    .await;

    // 6. Exactly one value-free audit record for this attempt.
    let (outcome, byte_len) = match &result {
        Ok(reveal) => (reveal.outcome(), Some(reveal.byte_len())),
        Err(err) => (outcome_of_error(err), None),
    };
    audit_secret_reveal(
        &SecretAuditRecord {
            window: &label,
            cluster: &audit_cluster,
            namespace,
            name: &target.name,
            key: &key,
            outcome,
            byte_len,
        },
        pending,
    );
    result
}

/// Step 2 of [`secret_reveal`]: static checks, zero requests.
fn validate_reveal_request(cluster_id: &str, target: &ResourceRef, key: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() || cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(invalid(
            "`clusterId` must be non-blank and at most 253 characters",
        ));
    }
    validate_reveal_target(target, key)
}

/// Steps 4-5 of [`secret_reveal`], on the RESOLVED cluster id only.
async fn read_and_classify(
    state: &tauri::State<'_, AppState>,
    label: &str,
    cluster_id: &str,
    target: &ResourceRef,
    key: &str,
) -> Result<SecretReveal, IpcError> {
    let conn = connected(state, cluster_id).await?;
    let namespace = target
        .namespace
        .as_deref()
        .ok_or_else(|| invalid("`target.namespace` is required — Secrets are namespaced"))?;
    let bytes = read_secret_key(&conn, namespace, &target.name, key, SECRET_REVEAL_TIMEOUT)
        .await
        .map_err(IpcError::from)?
        .ok_or_else(key_not_found)?;
    let revealed = classify_secret_bytes(bytes.into_bytes());

    // Defence in depth (CS-23-2c MEDIUM-1): never hand a value to a window
    // that was rebound or unbound while the GET was in flight.
    if !crate::window::window_is_bound(state, label, cluster_id) {
        drop(revealed);
        return Err(invalid("this window's cluster changed while revealing — retry"));
    }
    Ok(revealed)
}

/// Outcome of the throttle step.
enum SlotDecision {
    /// `pending`: refusals of the window's last throttling episode not yet
    /// reported; written on this attempt's audit record.
    Allowed { pending: Option<u64> },
    /// `audit`: `Some(suppressed)` ⇒ write one `throttled` line now.
    Throttled { audit: Option<u64> },
}

/// Throttle + audit gate, one lock (OQ-24-11, R-24-0-c). Lives here rather
/// than in `AppState` because `state.rs` is outside the 24-0 files; expired
/// entries are pruned on every call (no close-hook reset — R-24-0-d).
struct RevealLimiter {
    throttle: RevealThrottle,
    gate: ThrottleAuditGate,
}

static LIMITER: LazyLock<Mutex<RevealLimiter>> = LazyLock::new(|| {
    Mutex::new(RevealLimiter {
        throttle: RevealThrottle::new(SECRET_REVEAL_THROTTLE_LIMIT, SECRET_REVEAL_THROTTLE_WINDOW),
        gate: ThrottleAuditGate::new(SECRET_REVEAL_THROTTLE_WINDOW),
    })
});

/// Take one reveal slot for `window_label`; also returns the idle gate
/// entries whose unreported count must be written now (outside the lock).
/// A poisoned lock fails closed (throttled, and audited).
fn take_reveal_slot(window_label: &str) -> (SlotDecision, Vec<(String, u64)>) {
    let now = Instant::now();
    let Ok(mut limiter) = LIMITER.lock() else {
        return (SlotDecision::Throttled { audit: Some(0) }, Vec::new());
    };
    let flushed = limiter.gate.prune(now);
    let decision = if limiter.throttle.try_acquire(window_label, now) {
        SlotDecision::Allowed {
            pending: limiter.gate.on_allowed(window_label),
        }
    } else {
        SlotDecision::Throttled {
            audit: limiter.gate.on_throttled(window_label, now),
        }
    };
    (decision, flushed)
}

/// Summary line for a pruned throttled window: only the label and the
/// count of refusals not audited one by one (no target is known).
fn audit_suppressed_summary(window_label: &str, suppressed: u64) {
    audit_secret_reveal(
        &SecretAuditRecord {
            window: window_label,
            cluster: "",
            namespace: "",
            name: "",
            key: "",
            outcome: RevealOutcome::Throttled,
            byte_len: None,
        },
        Some(suppressed),
    );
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
/// [`SecretAuditRecord::fields`]; `suppressed` counts the refusals of this
/// window not audited one by one since its previous throttled line (set on
/// throttled lines, on the first allowed attempt after an episode, and on
/// prune summary lines).
pub fn audit_secret_reveal(rec: &SecretAuditRecord<'_>, suppressed: Option<u64>) {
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
        suppressed = suppressed,
        "secret reveal"
    );
}

/// Audit class of a failed attempt.
fn outcome_of_error(err: &IpcError) -> RevealOutcome {
    match err {
        IpcError::Invalid { .. } => RevealOutcome::Invalid,
        IpcError::K8s { code, .. } => RevealOutcome::from_http_status(*code),
        _ => RevealOutcome::Failed,
    }
}

/// The Secret exists but has no such key (same row copy as a missing object).
fn key_not_found() -> IpcError {
    IpcError::K8s {
        code: 404,
        reason: "NotFound".to_owned(),
        hint: "the Secret has no such key — refresh the panel and retry".to_owned(),
    }
}

/// Clone the connection `Arc` and release the lock before any network call.
async fn connected(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
) -> Result<Arc<ClusterConnection>, IpcError> {
    state
        .connections
        .lock()
        .await
        .get(cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(cluster_id),
        })
}

fn invalid(message: &str) -> IpcError {
    IpcError::Invalid {
        message: message.to_owned(),
    }
}
