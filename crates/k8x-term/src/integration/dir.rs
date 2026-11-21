//! Private per-instance script directory (CS-30 30-2, design D8 / Q3, G1 L2).
//! Same rules as the #29 overlay store: owner-only at creation (`create_new`,
//! Unix 0700/0600 — never chmod-after), removed on session end, dead-instance
//! sweep by liveness lock that NEVER follows symlinks. Not a credential file.
//! Errors carry static text only (never a path, never the nonce).

use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use k8x_core::K8xError;

/// Instance directory name prefix: `scr-<pid>-<creation nanos>`.
pub const SCRIPT_INSTANCE_DIR_PREFIX: &str = "scr-";
/// Liveness lock file inside an instance directory.
pub const INSTANCE_LOCK_FILE: &str = "instance.lock";
/// An instance younger than this may be mid-creation (its lock not held yet);
/// the sweep never touches it. Also closes the create→lock race on every OS.
const INSTANCE_GRACE: Duration = Duration::from_secs(60);
/// Collision retries for the `scr-<pid>-<nanos>` name (same-pid, same-nanos).
const INSTANCE_NAME_RETRIES: usize = 8;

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
    /// Exclusive liveness lock, held for the lifetime of the store.
    _lock: File,
}

/// One session's private directory.
#[derive(Debug)]
pub struct ScriptDir {
    path: PathBuf,
}

fn err(message: &str) -> K8xError {
    K8xError::config("<terminal>", message)
}

fn now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

/// True for symlinks and (on Windows) any reparse point (junction, ...).
fn is_link_like(md: &fs::Metadata) -> bool {
    if md.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if md.file_attributes() & 0x0400 != 0 {
            // FILE_ATTRIBUTE_REPARSE_POINT
            return true;
        }
    }
    false
}

/// A plain regular file (lstat: never a symlink / reparse point).
fn is_regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|md| md.is_file() && !is_link_like(&md))
        .unwrap_or(false)
}

/// Create a directory, owner-only on Unix at creation (never chmod-after).
fn make_dir(path: &Path, recursive: bool) -> std::io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.recursive(recursive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        b.mode(0o700);
    }
    b.create(path)
}

/// `create_new` write handle, 0600 at open on Unix.
fn open_new(path: &Path) -> std::io::Result<File> {
    let mut o = OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
}

/// `^[a-z]-[0-9]{1,20}$` (same shape as the overlay session ids).
fn validate_session_id(id: &str) -> Result<(), K8xError> {
    let b = id.as_bytes();
    let ok = b.len() >= 3
        && b.len() <= 22
        && b[0].is_ascii_lowercase()
        && b[1] == b'-'
        && b[2..].iter().all(u8::is_ascii_digit);
    if ok {
        Ok(())
    } else {
        Err(K8xError::IpcValidation(
            "sessionId must match ^[a-z]-[0-9]{1,20}$".to_owned(),
        ))
    }
}

/// A plain file name: no separator, no `..`, not absolute, no drive/ADS colon,
/// no control character, no trailing dot/space, no Windows reserved device name.
fn validate_file_name(name: &str) -> Result<(), K8xError> {
    let bad = name.is_empty()
        || name == "."
        || name == ".."
        || name
            .chars()
            .any(|c| matches!(c, '/' | '\\' | '\0' | ':') || c < ' ' || c == '\u{7f}')
        || name.ends_with('.')
        || name.ends_with(' ');
    if bad {
        return Err(K8xError::IpcValidation(
            "script file name must be a plain file name".to_owned(),
        ));
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    const RESERVED: [&str; 24] = [
        "CON", "PRN", "AUX", "NUL", "CLOCK$", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "CONIN$",
    ];
    if RESERVED.contains(&stem.as_str()) {
        return Err(K8xError::IpcValidation(
            "script file name must be a plain file name".to_owned(),
        ));
    }
    Ok(())
}

impl ScriptStore {
    /// Create `base` (if missing) and this process's locked instance dir.
    ///
    /// # Errors
    /// [`K8xError::Config`] (static text) when the directory cannot be made safe.
    pub fn open(base: &Path) -> Result<ScriptStore, K8xError> {
        match fs::symlink_metadata(base) {
            Ok(md) => {
                if !md.is_dir() || is_link_like(&md) {
                    return Err(err("script base is not a plain directory"));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                make_dir(base, true).map_err(|_| err("cannot create the script base directory"))?;
            }
            Err(_) => return Err(err("cannot inspect the script base directory")),
        }
        // Keep the base dir's metadata: the owner check after instance
        // creation reuses this same `md` (CS-H3 H3-6).
        #[cfg(unix)]
        let md = {
            use std::os::unix::fs::PermissionsExt;
            let md =
                fs::symlink_metadata(base).map_err(|_| err("cannot inspect the script base directory"))?;
            if md.permissions().mode() & 0o077 != 0 {
                return Err(err("script base directory is accessible to other users"));
            }
            md
        };

        // `scr-<pid>-<nanos>`; retry on the (rare) same-pid same-nanos collision.
        let pid = std::process::id();
        let mut nanos = now_nanos();
        let mut created = None;
        for _ in 0..INSTANCE_NAME_RETRIES {
            let candidate = base.join(format!("{SCRIPT_INSTANCE_DIR_PREFIX}{pid}-{nanos}"));
            match make_dir(&candidate, false) {
                Ok(()) => {
                    created = Some(candidate);
                    break;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => nanos = now_nanos(),
                Err(_) => return Err(err("cannot create the script instance directory")),
            }
        }
        let Some(instance_dir) = created else {
            return Err(err("cannot create the script instance directory"));
        };

        // CS-H3 H3-6: the instance dir must have the same owner as the base
        // dir — a foreign-owned base is refused even at 0700 (defence in
        // depth; reuses the mode check's `md`, no second stat of the base).
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let inst_md = match fs::symlink_metadata(&instance_dir) {
                Ok(m) => m,
                Err(_) => {
                    let _ = fs::remove_dir(&instance_dir);
                    return Err(err("cannot inspect the script instance directory"));
                }
            };
            if md.uid() != inst_md.uid() {
                let _ = fs::remove_dir(&instance_dir);
                return Err(err("script base directory is owned by another user"));
            }
        }

        // Create + hold the liveness lock. The sweep skips young instances, so
        // the create→lock window is never swept on any OS.
        let lock_path = instance_dir.join(INSTANCE_LOCK_FILE);
        let lock = match open_new(&lock_path) {
            Ok(lock) => lock,
            Err(_) => {
                let _ = fs::remove_dir(&instance_dir);
                return Err(err("cannot create the script instance lock"));
            }
        };
        if lock.try_lock().is_err() {
            drop(lock);
            let _ = fs::remove_file(&lock_path);
            let _ = fs::remove_dir(&instance_dir);
            return Err(err("cannot lock the script instance lock"));
        }
        Ok(ScriptStore {
            instance_dir,
            _lock: lock,
        })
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
        validate_session_id(session_id)?;
        let path = self.instance_dir.join(session_id);
        make_dir(&path, false).map_err(|_| err("cannot create the session script directory"))?;
        Ok(ScriptDir { path })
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
        validate_file_name(name)?;
        let path = self.path.join(name);
        let mut file = open_new(&path).map_err(|_| err("cannot create the script file"))?;
        let written = file.write_all(content.as_bytes()).and_then(|()| file.flush());
        drop(file);
        if written.is_err() {
            let _ = fs::remove_file(&path);
            return Err(err("cannot write the script file"));
        }
        Ok(path)
    }

    /// Remove the directory and its files (idempotent: a missing dir is Ok).
    /// A link-like entry is removed as the link itself — its target is never
    /// touched. `remove_dir_all` never follows symlinks either.
    ///
    /// # Errors
    /// I/O failure other than "not found".
    pub fn remove(self) -> Result<(), K8xError> {
        let md = match fs::symlink_metadata(&self.path) {
            Ok(md) => md,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(err("cannot inspect the session script directory")),
        };
        let result = if is_link_like(&md) {
            // Unix symlink: remove_dir fails (not a dir) → remove_file removes
            // the link. Windows dir reparse point: remove_dir removes the link.
            fs::remove_dir(&self.path).or_else(|_| fs::remove_file(&self.path))
        } else if md.is_dir() {
            fs::remove_dir_all(&self.path)
        } else {
            fs::remove_file(&self.path)
        };
        match result {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(err("cannot remove the session script directory")),
        }
    }
}

/// Creation nanos of a `scr-<pid>-<nanos>` name; `None` for anything else
/// (an unparsable name is never touched by the sweep).
fn parse_instance_name(name: &str) -> Option<u128> {
    let rest = name.strip_prefix(SCRIPT_INSTANCE_DIR_PREFIX)?;
    let (pid, nanos) = rest.split_once('-')?;
    if pid.is_empty()
        || nanos.is_empty()
        || !pid.bytes().all(|b| b.is_ascii_digit())
        || !nanos.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    nanos.parse::<u128>().ok()
}

/// Remove instance dirs whose lock is acquirable (dead). Never follows a
/// symlink / reparse point (neither the instance dir nor anything inside it:
/// the link itself is removed, its target never touched). A missing `base` is
/// `Ok` with an empty report.
///
/// # Errors
/// `base` is not a plain directory or cannot be listed.
pub fn sweep_dead_script_instances(base: &Path) -> Result<ScriptSweepReport, K8xError> {
    let mut report = ScriptSweepReport::default();
    let md = match fs::symlink_metadata(base) {
        Ok(md) => md,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(report),
        Err(_) => return Err(err("cannot inspect the script base directory")),
    };
    if !md.is_dir() || is_link_like(&md) {
        return Err(err("script base is not a plain directory"));
    }
    let now = now_nanos();
    let entries = fs::read_dir(base).map_err(|_| err("cannot list the script base directory"))?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(created) = parse_instance_name(name) else {
            continue;
        };
        if now.saturating_sub(created) <= INSTANCE_GRACE.as_nanos() {
            // Young: possibly mid-creation (lock not held yet) — never touch.
            report.skipped_live += 1;
            continue;
        }
        let dir = entry.path();
        let Ok(md) = fs::symlink_metadata(&dir) else {
            continue;
        };
        if is_link_like(&md) {
            // Remove the link itself; the target is never touched.
            if fs::remove_dir(&dir).or_else(|_| fs::remove_file(&dir)).is_ok() {
                report.removed_dirs += 1;
            }
            continue;
        }
        if !md.is_dir() {
            continue;
        }
        sweep_one(&dir, &mut report);
    }
    Ok(report)
}

/// One old, plain instance dir: dead iff its lock is acquirable.
fn sweep_one(dir: &Path, report: &mut ScriptSweepReport) {
    let lock_path = dir.join(INSTANCE_LOCK_FILE);
    if !is_regular_file(&lock_path) {
        // Liveness cannot be established: leave it alone.
        report.skipped_live += 1;
        return;
    }
    let Ok(lock) = File::options().read(true).write(true).open(&lock_path) else {
        report.skipped_live += 1;
        return;
    };
    match lock.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock | TryLockError::Error(_)) => {
            report.skipped_live += 1;
            return;
        }
    }
    drop(lock);
    // Dead: `remove_dir_all` removes symlinks themselves, never their targets.
    if fs::remove_dir_all(dir).is_ok() {
        report.removed_dirs += 1;
    }
}
