//! Credential-free overlay kubeconfig for pinned terminals (CS-10a).
//!
//! **Zone A** (`crates/k8x-kube/src/kubeconfig/**`) — DECISIONS #29/#35,
//! `docs/vi/design/terminal-context-pin.md` (10 MUST). Frozen interface:
//! `openspec/changes/cs-10a-local-shell/design.md` §3.1.
//!
//! Invariants (every one is pinned by `tests/overlay.rs`):
//! - the overlay type has NO clusters/users/auth field: k8x never writes a
//!   credential to disk; only `current-context` + ONE context entry copied
//!   verbatim (cluster/user/extensions) from the user's merged kubeconfig;
//!   only the namespace may differ;
//! - serialized with `serde_json` only — never string concatenation;
//! - files live in a per-user, per-instance directory (0700 / 0600 at
//!   creation, `create_new`, written through the creating handle);
//! - a startup sweep removes files of DEAD instances only (lock liveness);
//! - the `KUBECONFIG` value is built purely and only ever set on the pty's
//!   `CommandBuilder` (never `std::env::set_var`);
//! - read-back is untrusted input: capped, two fields extracted, never logged;
//! - nothing here logs overlay content; paths at `debug` level at most.
//!
//! STUB (`[red]` commit): bodies are placeholders that fail closed — the
//! implementer replaces them without changing any signature or constant.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use k8x_core::K8xError;
use kube::config::{Kubeconfig, NamedExtension};
use serde::Serialize;

/// Max bytes read back from an overlay (MUST 7). Bigger ⇒ [`OverlayRead::Unreadable`].
pub const OVERLAY_READ_MAX_BYTES: u64 = 64 * 1024;
/// Max context-name length (chars) accepted for an overlay.
pub const OVERLAY_MAX_CONTEXT_LEN: usize = 253;
/// File name suffix of one overlay: `<session-id>.kubeconfig.json`.
pub const OVERLAY_FILE_SUFFIX: &str = ".kubeconfig.json";
/// Liveness lock file inside each per-instance directory.
pub const INSTANCE_LOCK_FILE: &str = "instance.lock";
/// Per-instance directory name prefix: `inst-<pid>-<nanos>`.
pub const INSTANCE_DIR_PREFIX: &str = "inst-";
/// Platform separator for `KUBECONFIG` (MUST 6).
pub const KUBECONFIG_SEPARATOR: char = if cfg!(windows) { ';' } else { ':' };

const NOT_IMPLEMENTED: &str = "terminal overlay not implemented (CS-10a stub)";

/// Context entry body of the overlay — ONLY the four typed fields; kube's
/// `Context::other` (unknown keys) is never copied.
#[derive(Debug, Clone, Serialize)]
pub struct OverlayContext {
    pub cluster: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub namespace: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extensions: Option<Vec<NamedExtension>>,
}

/// `contexts[0]` of the overlay.
#[derive(Debug, Clone, Serialize)]
pub struct OverlayNamedContext {
    pub name: String,
    pub context: OverlayContext,
}

/// Credential-free overlay kubeconfig (MUST 1). Only [`build_overlay`]
/// constructs it.
#[derive(Debug, Clone, Serialize)]
pub struct OverlayKubeconfig {
    #[serde(rename = "apiVersion")]
    api_version: &'static str,
    kind: &'static str,
    #[serde(rename = "current-context")]
    current_context: String,
    contexts: [OverlayNamedContext; 1],
}

impl OverlayKubeconfig {
    /// The pinned context name (= `contexts[0].name`).
    pub fn current_context(&self) -> &str {
        &self.current_context
    }

    /// The single context entry.
    pub fn context(&self) -> &OverlayNamedContext {
        &self.contexts[0]
    }

    /// `serde_json::to_vec` — never string concatenation (MUST 1).
    ///
    /// # Errors
    /// [`K8xError::Config`] if serialization fails (never echoes content).
    pub fn to_json_bytes(&self) -> Result<Vec<u8>, K8xError> {
        Err(K8xError::config("overlay", NOT_IMPLEMENTED))
    }
}

/// Context name rule (MUST 3). See design.md §3.1.
///
/// # Errors
/// [`K8xError::IpcValidation`] naming `contextName` (never echoing the value).
pub fn validate_overlay_context_name(_name: &str) -> Result<(), K8xError> {
    Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
}

/// Namespace rule (MUST 3): DNS-1123 label ≤ 63; the error never echoes the value.
///
/// # Errors
/// [`K8xError::IpcValidation`].
pub fn validate_overlay_namespace(_ns: &str) -> Result<(), K8xError> {
    Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
}

/// Build the overlay for `context` from the user's merged kubeconfig
/// (MUST 1/2/3). See design.md §3.1.
///
/// # Errors
/// [`K8xError::IpcValidation`] for invalid names or a context not present.
pub fn build_overlay(
    _kc: &Kubeconfig,
    _context: &str,
    _namespace: Option<&str>,
) -> Result<OverlayKubeconfig, K8xError> {
    Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
}

/// Inputs of the per-user base directory (pure; tests pass fakes).
#[derive(Debug, Clone, Default)]
pub struct OverlayDirEnv {
    /// Windows `%LOCALAPPDATA%`.
    pub local_app_data: Option<PathBuf>,
    /// Linux `$XDG_RUNTIME_DIR`.
    pub xdg_runtime_dir: Option<PathBuf>,
    /// Home directory.
    pub home: Option<PathBuf>,
}

impl OverlayDirEnv {
    /// Read from the process environment (read-only).
    pub fn from_process() -> Self {
        Self::default()
    }
}

/// Per-user base directory (MUST 4). See design.md §3.1.
///
/// # Errors
/// [`K8xError::Config`] when no suitable per-user directory exists.
pub fn overlay_base_dir(_env: &OverlayDirEnv) -> Result<PathBuf, K8xError> {
    Err(K8xError::config("overlay", NOT_IMPLEMENTED))
}

/// One overlay file on disk. Dropping does NOT delete it.
#[derive(Debug)]
pub struct OverlayFile {
    path: PathBuf,
}

impl OverlayFile {
    /// Absolute path of the overlay.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Remove the file and a sibling `<file>.lock`; missing = `Ok`.
    ///
    /// # Errors
    /// [`K8xError::Config`] on I/O failure (path only, never content).
    pub fn remove(self) -> Result<(), K8xError> {
        Err(K8xError::config(self.path.display().to_string(), NOT_IMPLEMENTED))
    }
}

/// Result of [`sweep_dead_instances`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub removed_dirs: usize,
    pub removed_files: usize,
    pub skipped_live: usize,
}

/// Per-process overlay store (MUST 4/5).
#[derive(Debug)]
pub struct OverlayStore {
    instance_dir: PathBuf,
}

impl OverlayStore {
    /// Create/verify `base` and this process's instance directory + lock.
    ///
    /// # Errors
    /// [`K8xError::Config`] when the directory is not safe to use (symlink, wrong
    /// owner/mode) or cannot be created.
    pub fn open(base: &Path) -> Result<OverlayStore, K8xError> {
        Err(K8xError::config(base.display().to_string(), NOT_IMPLEMENTED))
    }

    /// This process's instance directory.
    pub fn instance_dir(&self) -> &Path {
        &self.instance_dir
    }

    /// Write one overlay with `create_new` (+ 0600 at open on Unix).
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] for a malformed `session_id`;
    /// [`K8xError::Config`] on I/O failure (incl. file already exists).
    pub fn create(&self, _session_id: &str, _overlay: &OverlayKubeconfig) -> Result<OverlayFile, K8xError> {
        Err(K8xError::config(
            self.instance_dir.display().to_string(),
            NOT_IMPLEMENTED,
        ))
    }
}

/// Startup sweep of dead instances (MUST 5). See design.md §3.1.
///
/// # Errors
/// [`K8xError::Config`] when `base` cannot be listed.
pub fn sweep_dead_instances(base: &Path) -> Result<SweepReport, K8xError> {
    Err(K8xError::config(base.display().to_string(), NOT_IMPLEMENTED))
}

/// PURE builder of the `KUBECONFIG` value for the pty (MUST 6).
///
/// # Errors
/// Fail closed when a path contains `sep`.
pub fn kubeconfig_env_value(
    _overlay: &Path,
    _user_kubeconfig: Option<&OsStr>,
    _default_path: Option<&Path>,
    _sep: char,
) -> Result<OsString, K8xError> {
    Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
}

/// Default kubeconfig path, resolved like `Kubeconfig::read()`.
pub fn default_kubeconfig_path() -> Option<PathBuf> {
    None
}

/// Untrusted read-back (MUST 7): `current-context` + its namespace only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverlayPin {
    pub current_context: Option<String>,
    pub namespace: Option<String>,
}

/// Outcome of [`read_overlay_pin`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OverlayRead {
    /// File does not exist.
    Missing,
    /// Too big, not a regular file, unparseable or invalid names.
    Unreadable,
    /// Extracted pin.
    Pin(OverlayPin),
}

/// Capped, validated read-back. Never logs, never returns users/clusters.
pub fn read_overlay_pin(_path: &Path) -> OverlayRead {
    OverlayRead::Unreadable
}
