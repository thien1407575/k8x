//! Kubeconfig trust store (CS-36 slice 36-1, Zone A; design §2.1, G1 H1).
//!
//! Trust is a per-file decision keyed to the CANONICAL path and the SHA-256
//! of the exact bytes k8x parsed (the hash is computed by `k8x-kube`; this
//! module stores strings only). It lives in its own file beside
//! `settings.json` so a settings reset, a hand edit of the settings file or
//! the generic settings IPC can never grant or drop trust.
//!
//! - Load is tolerant and fails closed: a missing, corrupt, oversized or
//!   untrusted file (link, other-writable directory) trusts nothing.
//! - Writes use the settings machinery: atomic `create_new` temp + rename,
//!   0600 on Unix, refused in an untrusted directory.
//! - Nothing here logs; errors never echo a path or a hash.

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::ConfigError;
use crate::kubeconfig_sources::path_is_acceptable;
use crate::settings::{Disk, SettingsStore};

/// File name beside `settings.json`.
pub const TRUST_FILE_NAME: &str = "kubeconfig-trust.json";
/// Most trusted files kept; beyond it the oldest entry is dropped.
pub const MAX_TRUSTED_FILES: usize = 256;

/// Read cap of the trust file: 256 entries of at most 1024 chars (4 bytes
/// each in UTF-8, JSON-escaped at most twice) plus the hash and framing.
const TRUST_MAX_BYTES: u64 = 4 * 1024 * 1024;

const BAD_ENTRY: &str = "Not a valid trust entry.";

/// One trusted file: canonical path + lowercase SHA-256 hex of its bytes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrustedEntry {
    /// Canonical path (on Windows the verbatim drive form `\\?\C:\…`).
    pub path: String,
    /// 64 lowercase hex characters.
    pub sha256: String,
}

fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Lexical path rules of §2 + the hash shape.
///
/// # Errors
/// [`K8xError::IpcValidation`] with a static reason (never the path or hash).
pub fn validate_trust_entry(e: &TrustedEntry) -> Result<(), K8xError> {
    if path_is_acceptable(&e.path) && is_sha256_hex(&e.sha256) {
        Ok(())
    } else {
        Err(K8xError::IpcValidation(BAD_ENTRY.to_owned()))
    }
}

/// Valid entries of a parsed trust file, unique by path (first kept), capped.
fn entries_from(text: &str) -> Vec<TrustedEntry> {
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    let mut out: Vec<TrustedEntry> = Vec::new();
    for item in items {
        let Ok(e) = serde_json::from_value::<TrustedEntry>(item) else {
            continue;
        };
        if validate_trust_entry(&e).is_ok() && !out.iter().any(|o| o.path == e.path) {
            out.push(e);
        }
    }
    // keep the newest entries (the file is written oldest first)
    if out.len() > MAX_TRUSTED_FILES {
        let extra = out.len() - MAX_TRUSTED_FILES;
        out.drain(..extra);
    }
    out
}

fn untrusted_dir() -> K8xError {
    ConfigError::NotWritable {
        message: "the settings folder is a link, writable by others or unreadable".to_owned(),
    }
    .into()
}

impl SettingsStore {
    /// Current list for writing: `Err` when the directory or file is
    /// untrusted (nothing may be written); corrupt / oversized = empty.
    fn trust_for_write(&self) -> Result<Vec<TrustedEntry>, K8xError> {
        match self.read_sibling(TRUST_FILE_NAME, TRUST_MAX_BYTES) {
            Disk::Untrusted => Err(untrusted_dir()),
            Disk::Text(t) => Ok(entries_from(&t)),
            Disk::Missing | Disk::TooLarge | Disk::Invalid => Ok(Vec::new()),
        }
    }

    fn write_trust(&self, list: &[TrustedEntry]) -> Result<(), K8xError> {
        let text = serde_json::to_string_pretty(list)
            .map_err(|_| K8xError::config("settings", "cannot encode the kubeconfig trust list"))?;
        if u64::try_from(text.len()).unwrap_or(u64::MAX) > TRUST_MAX_BYTES {
            return Err(ConfigError::NotWritable {
                message: "kubeconfig trust list would exceed the size limit".to_owned(),
            }
            .into());
        }
        self.write_sibling_atomic(TRUST_FILE_NAME, &format!("{text}\n"), false)?;
        Ok(())
    }

    /// Trusted files, oldest first. Never fails, never writes: a missing,
    /// corrupt, oversized or untrusted file trusts nothing (fail closed).
    #[must_use]
    pub fn kubeconfig_trust(&self) -> Vec<TrustedEntry> {
        match self.read_sibling(TRUST_FILE_NAME, TRUST_MAX_BYTES) {
            Disk::Text(t) => entries_from(&t),
            Disk::Missing | Disk::Untrusted | Disk::TooLarge | Disk::Invalid => Vec::new(),
        }
    }

    /// Trust one file. An entry for the same path is replaced (never two
    /// hashes per path); beyond [`MAX_TRUSTED_FILES`] the oldest is dropped.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] for an invalid entry (nothing written);
    /// a mapped [`ConfigError`] for an untrusted directory or an I/O failure.
    pub fn trust_kubeconfig_file(&self, e: TrustedEntry) -> Result<(), K8xError> {
        validate_trust_entry(&e)?;
        let mut list = self.trust_for_write()?;
        list.retain(|o| o.path != e.path);
        list.push(e);
        if list.len() > MAX_TRUSTED_FILES {
            let extra = list.len() - MAX_TRUSTED_FILES;
            list.drain(..extra);
        }
        self.write_trust(&list)
    }

    /// Remove the entry stored under exactly `path` (the canonical key,
    /// never a display path). `Ok(false)` = nothing matched, nothing written.
    ///
    /// # Errors
    /// A mapped [`ConfigError`] for an untrusted directory or an I/O failure.
    pub fn untrust_kubeconfig_file(&self, path: &str) -> Result<bool, K8xError> {
        let mut list = self.trust_for_write()?;
        let before = list.len();
        list.retain(|o| o.path != path);
        if list.len() == before {
            return Ok(false);
        }
        self.write_trust(&list)?;
        Ok(true)
    }
}
