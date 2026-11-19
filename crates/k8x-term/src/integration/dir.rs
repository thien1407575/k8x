//! Private per-instance script directory (CS-30 30-2, design D8 / Q3, G1 L2).
//! FROZEN STUBS. Same rules as the #29 overlay store: owner-only at creation
//! (`create_new`, Unix 0700/0600 — never chmod-after), removed on session end,
//! dead-instance sweep by liveness lock that NEVER follows symlinks. Not a
//! credential file.

use std::path::{Path, PathBuf};

use k8x_core::K8xError;

/// Instance directory name prefix: `scr-<pid>-<creation nanos>`.
pub const SCRIPT_INSTANCE_DIR_PREFIX: &str = "scr-";
/// Liveness lock file inside an instance directory.
pub const INSTANCE_LOCK_FILE: &str = "instance.lock";

/// Result of [`sweep_dead_script_instances`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ScriptSweepReport {
    pub removed_dirs: usize,
    pub skipped_live: usize,
}

/// Per-process store (holds the liveness lock for its lifetime).
#[derive(Debug)]
pub struct ScriptStore {
    instance_dir: PathBuf,
}

/// One session's private directory.
#[derive(Debug)]
pub struct ScriptDir {
    path: PathBuf,
}

fn not_implemented() -> K8xError {
    K8xError::config("<terminal>", "script store is not implemented")
}

impl ScriptStore {
    /// Create `base` (if missing) and this process's locked instance dir.
    ///
    /// # Errors
    /// [`K8xError::Config`] (static text) when the directory cannot be made safe.
    pub fn open(base: &Path) -> Result<ScriptStore, K8xError> {
        let _ = base;
        Err(not_implemented())
    }

    /// This process's instance directory.
    #[must_use]
    pub fn instance_dir(&self) -> &Path {
        &self.instance_dir
    }

    /// `create_new` a private directory for `session_id` (`^[a-z]-[0-9]{1,20}$`).
    ///
    /// # Errors
    /// Malformed id, already exists, or I/O failure.
    pub fn create_dir(&self, session_id: &str) -> Result<ScriptDir, K8xError> {
        let _ = session_id;
        Err(not_implemented())
    }
}

impl ScriptDir {
    /// The directory path.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// `create_new` one file named `name` (plain file name: no separator, no
    /// `..`, not absolute) with `content`; returns its path.
    ///
    /// # Errors
    /// Bad name, file exists, or I/O failure.
    pub fn write_file(&self, name: &str, content: &str) -> Result<PathBuf, K8xError> {
        let _ = (name, content);
        Err(not_implemented())
    }

    /// Remove the directory and its files (idempotent: a missing dir is Ok).
    ///
    /// # Errors
    /// I/O failure other than "not found".
    pub fn remove(self) -> Result<(), K8xError> {
        Err(not_implemented())
    }
}

/// Remove instance dirs whose lock is acquirable (dead). Never follows a
/// symlink / reparse point (neither the instance dir nor anything inside it:
/// the link itself is removed, its target never touched). A missing `base` is
/// `Ok` with an empty report.
///
/// # Errors
/// `base` is not a plain directory or cannot be listed.
pub fn sweep_dead_script_instances(base: &Path) -> Result<ScriptSweepReport, K8xError> {
    let _ = base;
    Err(not_implemented())
}
