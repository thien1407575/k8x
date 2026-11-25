//! CS-24 R-24-0-f/i: durable, value-free audit sink for `secret_reveal`.
//!
//! One JSON line per record ([`SecretAuditRecord::json_line`]) appended to
//! the owner-only file `<audit_dir>/secret-reveal.jsonl`
//! ([`k8x_config::settings::audit_dir`]), rotated to `.1` past
//! [`SECRET_AUDIT_MAX_BYTES`]. All file IO and trust checks live in
//! [`k8x_config::settings::append_line_rotating`] (tested there); this file
//! only serialises writers and reports success so the caller can fail
//! closed. Never logs the line itself.

use std::sync::{Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use k8x_config::settings::{SettingsDirEnv, append_line_rotating, audit_dir};
use k8x_core::redact::{SECRET_AUDIT_FILE_NAME, SECRET_AUDIT_MAX_BYTES, SecretAuditRecord};

/// Serialises appends (and rotation) within the process.
static SINK: Mutex<()> = Mutex::new(());

/// CS-37 D-7: append one safe cluster audit line to `cluster-safe.jsonl`
/// (same rotating sink). `true` ⇔ durably written. BLOCKING file I/O — call
/// from a blocking task. Static, field-free warning on failure — never the
/// line, never a context name.
pub fn append_safe_cluster_audit(rec: &k8x_config::safe_cluster::SafeClusterAuditRecord<'_>) -> bool {
    let unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
    let line = rec.json_line(unix_ms);
    let written = {
        let _guard = SINK.lock().unwrap_or_else(PoisonError::into_inner);
        audit_dir(&SettingsDirEnv::from_process())
            .and_then(|dir| {
                append_line_rotating(
                    &dir,
                    k8x_config::safe_cluster::SAFE_CLUSTER_AUDIT_FILE_NAME,
                    &line,
                    k8x_config::safe_cluster::SAFE_CLUSTER_AUDIT_MAX_BYTES,
                )
            })
            .is_ok()
    };
    if !written {
        tracing::warn!(target: "k8x::audit", "safe cluster audit record could not be written");
    }
    written
}

/// Append one record. `true` ⇔ the line is durably written (synced). On
/// failure a static, field-free warning is emitted (no path, no record).
pub fn append_secret_audit(rec: &SecretAuditRecord<'_>, suppressed: Option<u64>) -> bool {
    let unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
    let line = rec.json_line(unix_ms, suppressed);
    let written = {
        let _guard = SINK.lock().unwrap_or_else(PoisonError::into_inner);
        audit_dir(&SettingsDirEnv::from_process())
            .and_then(|dir| append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, &line, SECRET_AUDIT_MAX_BYTES))
            .is_ok()
    };
    if !written {
        tracing::warn!(target: "k8x::audit", "secret reveal audit record could not be written");
    }
    written
}
