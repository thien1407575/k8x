//! CS-24-0 — read ONE data key of ONE Secret for `secret_reveal` (logic
//! reviewed as Zone A; rulings R-24-0-a/b in
//! `openspec/changes/cs-24-config-secret-data/tasks.md`).
//!
//! - Pure validation first (Secret `ResourceRef` names + data-key rule):
//!   zero requests on failure.
//! - ONE capped GET (`fetch_capped`, [`SECRET_REVEAL_RESPONSE_MAX_BYTES`]),
//!   bounded by the caller's timeout ([`SECRET_REVEAL_TIMEOUT`]).
//! - Errors are static: API errors go through `map_kube_error` (the server
//!   `Status.message` is never kept); over-cap / unreadable bodies have their
//!   own static reasons. Nothing here logs.
//! - Narrow decode: a private wire struct holding only `data` (no typed
//!   `Secret`, whose derived `Debug` prints `data`; no `Debug` at all). The
//!   requested entry is moved out and the rest of the map is dropped at once.
//! - The value is returned in [`SecretBytes`], whose `Debug` redacts.

use std::collections::BTreeMap;
use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::redact::is_valid_secret_key;
use k8x_core::{K8sErrorCode, K8xError};
use serde::Deserialize;

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout};
use crate::error::map_kube_error;
use crate::manifest::ResourceRef;

/// Body cap of the Secret GET (R-24-0-b): ~1 MiB of data after base64 plus
/// the object envelope. The per-key text cap (64 KiB) is applied by the caller.
pub const SECRET_REVEAL_RESPONSE_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Bound for send + body read of one reveal GET.
pub const SECRET_REVEAL_TIMEOUT: Duration = Duration::from_secs(10);

/// Decoded bytes of one Secret data key. `Debug` never prints them; no
/// `Display`, no `Clone`.
pub struct SecretBytes(Vec<u8>);

impl SecretBytes {
    /// Move the decoded bytes out.
    #[must_use]
    pub fn into_bytes(self) -> Vec<u8> {
        self.0
    }

    /// Decoded length in bytes.
    #[must_use]
    pub fn len(&self) -> usize {
        self.0.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl std::fmt::Debug for SecretBytes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretBytes(<redacted>)")
    }
}

/// Only `data` of the Secret document; every other field is skipped by
/// serde. Deliberately no `Debug`.
#[derive(Deserialize)]
struct WireSecretData {
    #[serde(default)]
    data: Option<BTreeMap<String, ByteString>>,
}

/// Read `data[key]` of Secret `namespace/name`. `Ok(None)` = the Secret has
/// no such key (callers map it to not-found).
///
/// # Errors
/// Validation (zero requests, `IpcValidation`); `map_kube_error(.., "get",
/// "secrets", ns)` for API errors (static hint, no server message);
/// `response too large`; `invalid response`; `timeout`.
pub async fn read_secret_key(
    conn: &ClusterConnection,
    namespace: &str,
    name: &str,
    key: &str,
    timeout: Duration,
) -> Result<Option<SecretBytes>, K8xError> {
    let target = ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "secrets".to_owned(),
        namespace: Some(namespace.to_owned()),
        name: name.to_owned(),
    };
    target.validate()?;
    if !is_valid_secret_key(key) {
        return Err(K8xError::IpcValidation(
            "invalid `key`: must be 1-253 characters of letters, digits, '-', '_' or '.' (not '.', '..' or starting with '..')"
                .to_owned(),
        ));
    }
    let run = async {
        let body = fetch_capped(
            conn.client(),
            &target.collection_path(),
            CappedGet::Get(&target.name),
            None,
            SECRET_REVEAL_RESPONSE_MAX_BYTES,
        )
        .await
        .map_err(|e| match e {
            FetchError::Kube(e) => map_kube_error(&e, "get", "secrets", Some(namespace)),
            FetchError::TooLarge => secret_too_large(),
            FetchError::Read => invalid_response(),
        })?;
        let wire: WireSecretData = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
        drop(body);
        // Move the one entry out; the rest of the map is dropped here.
        let value = wire.data.and_then(|mut data| data.remove(key));
        Ok(value.map(|ByteString(bytes)| SecretBytes(bytes)))
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

fn secret_too_large() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "response too large".to_owned(),
        hint: format!(
            "the Secret is larger than {} MiB — it cannot be revealed here",
            SECRET_REVEAL_RESPONSE_MAX_BYTES / (1024 * 1024)
        ),
    }
}

fn invalid_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid response".to_owned(),
        hint:
            "the API server returned an unreadable Secret — retry; if it persists, compare with `kubectl get`"
                .to_owned(),
    }
}
