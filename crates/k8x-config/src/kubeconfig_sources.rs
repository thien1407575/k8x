//! Extra kubeconfig sources — the `kubeconfig.extraSources` root key of
//! `settings.json` (CS-36 slice 36-1, Zone A).
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §2
//! (pinned by `crates/k8x-config/tests/kubeconfig_sources.rs`).
//!
//! - Deliberately NOT a [`crate::settings::SettingKey`]: `Settings` /
//!   `SettingsPatch` stay `Copy` and the generic settings IPC cannot name it.
//! - Stored as path references only (`[{ "kind": "file", "path": "/abs" }]`);
//!   k8x never copies, edits or deletes the referenced files (DECISIONS #29).
//! - Path validation is lexical, before any file-system call, and never
//!   echoes the value. `k8x-kube` re-validates every path it reads (§3.2).
//! - Load is tolerant (invalid entries dropped and counted); write is strict.
//! - Nothing here logs.

use std::path::{Component, Path, Prefix};

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::settings::{RawSettings, SettingsStore};

/// Root key in `settings.json`.
pub const KUBECONFIG_SOURCES_KEY: &str = "kubeconfig.extraSources";
/// Most extra sources kept (load) or accepted (write).
pub const MAX_EXTRA_SOURCES: usize = 64;
/// Longest accepted path, in chars.
pub const MAX_SOURCE_PATH_CHARS: usize = 1024;

/// Directory names a source path may never pass through (compared ASCII
/// case-insensitively; on Windows after trailing dots / spaces are stripped).
const DENIED_COMPONENTS: [&str; 6] = [".ssh", ".aws", ".gnupg", ".azure", ".docker", ".password-store"];

const BAD_PATH: &str = "Use an absolute local path outside credential folders.";
const DUPLICATE: &str = "Already added.";
const TOO_MANY: &str = "At most 64 sources.";

/// What an extra source names.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum SourceKind {
    /// One kubeconfig file.
    File,
    /// A folder whose direct children are kubeconfig files.
    Folder,
}

/// One stored source: exactly `kind` + `path`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtraSourceEntry {
    pub kind: SourceKind,
    pub path: String,
}

/// Result of a tolerant load.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KubeconfigSourcesSnapshot {
    /// Valid entries in stored order (at most [`MAX_EXTRA_SOURCES`]).
    pub entries: Vec<ExtraSourceEntry>,
    /// Entries ignored (invalid, duplicate or over the cap). Never echoed.
    pub dropped: usize,
}

fn validation(reason: &'static str) -> K8xError {
    K8xError::IpcValidation(reason.to_owned())
}

/// Lexical path rules shared with the trust store (design §2). `true` = ok.
pub(crate) fn path_is_acceptable(path: &str) -> bool {
    if path.is_empty() || path.chars().count() > MAX_SOURCE_PATH_CHARS {
        return false;
    }
    if path.chars().any(|c| c.is_control()) {
        return false;
    }
    let p = Path::new(path);
    if !p.is_absolute() {
        return false;
    }
    let rest = if cfg!(windows) {
        match p.components().next() {
            Some(Component::Prefix(pre))
                if matches!(pre.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) =>
            {
                let len = pre.as_os_str().len();
                match path.get(len..) {
                    Some(r) => r,
                    None => return false,
                }
            }
            _ => return false,
        }
    } else {
        path
    };
    if cfg!(windows) && rest.contains(':') {
        return false;
    }
    let separators: &[char] = if cfg!(windows) { &['/', '\\'] } else { &['/'] };
    rest.split(separators).all(|seg| segment_ok(seg))
}

fn segment_ok(seg: &str) -> bool {
    if seg.is_empty() {
        return true;
    }
    let name = if cfg!(windows) {
        let trimmed = seg.trim_end_matches(['.', ' ']);
        if trimmed.is_empty() {
            // `.`, `..`, `...`, `. ` and the like: Windows normalizes them away.
            return false;
        }
        trimmed
    } else {
        if seg == ".." {
            return false;
        }
        seg
    };
    !DENIED_COMPONENTS.iter().any(|d| name.eq_ignore_ascii_case(d))
}

/// Lexical check of a user-supplied source path (design §2).
///
/// # Errors
/// [`K8xError::IpcValidation`] with a static reason (never the path).
pub fn validate_source_path(path: &str) -> Result<(), K8xError> {
    if path_is_acceptable(path) {
        Ok(())
    } else {
        Err(validation(BAD_PATH))
    }
}

/// The list after adding `new`: path check, then duplicate, then the cap.
///
/// # Errors
/// [`K8xError::IpcValidation`] with a static reason.
pub fn plan_add_source(
    existing: &[ExtraSourceEntry],
    new: &ExtraSourceEntry,
) -> Result<Vec<ExtraSourceEntry>, K8xError> {
    validate_source_path(&new.path)?;
    if existing.iter().any(|e| e == new) {
        return Err(validation(DUPLICATE));
    }
    if existing.len() >= MAX_EXTRA_SOURCES {
        return Err(validation(TOO_MANY));
    }
    let mut out = existing.to_vec();
    out.push(new.clone());
    Ok(out)
}

/// The list without exact `kind` + `path` matches (reference only).
#[must_use]
pub fn plan_remove_source(
    existing: &[ExtraSourceEntry],
    kind: SourceKind,
    path: &str,
) -> Vec<ExtraSourceEntry> {
    existing
        .iter()
        .filter(|e| !(e.kind == kind && e.path == path))
        .cloned()
        .collect()
}

/// Tolerant parse of the stored value.
fn snapshot_from(value: Option<&Value>) -> KubeconfigSourcesSnapshot {
    let mut snap = KubeconfigSourcesSnapshot::default();
    let Some(Value::Array(items)) = value else {
        return snap;
    };
    for item in items {
        let parsed = serde_json::from_value::<ExtraSourceEntry>(item.clone()).ok();
        match parsed {
            Some(e)
                if path_is_acceptable(&e.path)
                    && !snap.entries.contains(&e)
                    && snap.entries.len() < MAX_EXTRA_SOURCES =>
            {
                snap.entries.push(e);
            }
            _ => snap.dropped += 1,
        }
    }
    snap
}

impl SettingsStore {
    /// The configured extra sources. Never fails, never writes, never panics:
    /// a missing / unusable file or a non-array value is an empty list.
    #[must_use]
    pub fn kubeconfig_sources(&self) -> KubeconfigSourcesSnapshot {
        match self.read_raw() {
            RawSettings::Object { root, .. } => snapshot_from(root.get(KUBECONFIG_SOURCES_KEY)),
            RawSettings::Empty | RawSettings::Unusable => KubeconfigSourcesSnapshot::default(),
        }
    }

    /// Replace the whole list (comment-preserving, atomic, owner-only).
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] for an invalid path, a duplicate or more
    /// than [`MAX_EXTRA_SOURCES`] entries (file untouched); a mapped
    /// [`crate::ConfigError`] when the file cannot be written safely.
    pub fn set_kubeconfig_sources(&self, entries: &[ExtraSourceEntry]) -> Result<(), K8xError> {
        let mut seen: Vec<&ExtraSourceEntry> = Vec::with_capacity(entries.len());
        for e in entries {
            validate_source_path(&e.path)?;
            if seen.contains(&e) {
                return Err(validation(DUPLICATE));
            }
            seen.push(e);
        }
        if entries.len() > MAX_EXTRA_SOURCES {
            return Err(validation(TOO_MANY));
        }
        let value = serde_json::to_value(entries)
            .map_err(|_| K8xError::config("settings", "cannot encode the kubeconfig sources"))?;
        let raw = self.read_raw();
        self.write_root_key(&raw, KUBECONFIG_SOURCES_KEY, &value, |_, root| {
            let back = snapshot_from(root.get(KUBECONFIG_SOURCES_KEY));
            back.dropped == 0 && back.entries == entries
        })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dot_only_segments_and_streams() {
        if cfg!(windows) {
            assert!(!path_is_acceptable(r"C:\a\...\b"));
            assert!(!path_is_acceptable(r"C:\a\.\b"));
            assert!(!path_is_acceptable(r"\\?\C:\a\b:c"));
            assert!(path_is_acceptable(r"\\?\C:\a\b"));
            assert!(!path_is_acceptable(r"//server/share/x"));
        } else {
            assert!(path_is_acceptable("/a/./b"));
            assert!(!path_is_acceptable("/a/../b"));
            assert!(path_is_acceptable("/a/b:c"));
        }
    }
}
