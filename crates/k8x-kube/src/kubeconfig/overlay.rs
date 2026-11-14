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

use std::ffi::{OsStr, OsString};
use std::fs::{self, File, Metadata, OpenOptions, TryLockError};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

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

/// Maximum namespace length (DNS-1123 label).
const MAX_NAMESPACE_LEN: usize = 63;
/// Suffix of a client-go lock sibling file (`<file>.lock`).
const LOCK_SUFFIX: &str = ".lock";
/// Windows `FILE_ATTRIBUTE_REPARSE_POINT`.
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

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
        serde_json::to_vec(self).map_err(|_| K8xError::config("overlay", "failed to serialize overlay"))
    }
}

/// Context name rule (MUST 3). See design.md §3.1.
///
/// # Errors
/// [`K8xError::IpcValidation`] naming `contextName` (never echoing the value).
pub fn validate_overlay_context_name(name: &str) -> Result<(), K8xError> {
    let bad = name.is_empty()
        || name.chars().count() > OVERLAY_MAX_CONTEXT_LEN
        || name
            .chars()
            .any(|c| c.is_control() || c == '\u{2028}' || c == '\u{2029}');
    if bad {
        return Err(K8xError::IpcValidation(
            "contextName must be 1-253 characters without control characters".to_owned(),
        ));
    }
    Ok(())
}

/// Namespace rule (MUST 3): DNS-1123 label ≤ 63; the error never echoes the value.
///
/// # Errors
/// [`K8xError::IpcValidation`].
pub fn validate_overlay_namespace(ns: &str) -> Result<(), K8xError> {
    let alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    let bytes = ns.as_bytes();
    let ok = !bytes.is_empty()
        && bytes.len() <= MAX_NAMESPACE_LEN
        && bytes.iter().all(|&b| alnum(b) || b == b'-')
        && bytes.first().is_some_and(|&b| alnum(b))
        && bytes.last().is_some_and(|&b| alnum(b));
    if ok {
        Ok(())
    } else {
        Err(K8xError::IpcValidation(
            "namespace must be a DNS-1123 label (max 63 characters)".to_owned(),
        ))
    }
}

/// Build the overlay for `context` from the user's merged kubeconfig
/// (MUST 1/2/3). See design.md §3.1.
///
/// # Errors
/// [`K8xError::IpcValidation`] for invalid names or a context not present.
pub fn build_overlay(
    kc: &Kubeconfig,
    context: &str,
    namespace: Option<&str>,
) -> Result<OverlayKubeconfig, K8xError> {
    validate_overlay_context_name(context)?;
    if let Some(ns) = namespace {
        validate_overlay_namespace(ns)?;
    }
    let body = kc
        .contexts
        .iter()
        .find(|c| c.name == context)
        .and_then(|c| c.context.as_ref())
        .ok_or_else(|| K8xError::IpcValidation("context not found in kubeconfig".to_owned()))?;
    let namespace = match namespace {
        Some(ns) => Some(ns.to_owned()),
        None => body.namespace.clone(),
    };
    Ok(OverlayKubeconfig {
        api_version: "v1",
        kind: "Config",
        current_context: context.to_owned(),
        contexts: [OverlayNamedContext {
            name: context.to_owned(),
            context: OverlayContext {
                cluster: body.cluster.clone(),
                user: body.user.clone(),
                namespace,
                extensions: body.extensions.clone(),
            },
        }],
    })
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
        Self {
            local_app_data: std::env::var_os("LOCALAPPDATA").map(PathBuf::from),
            xdg_runtime_dir: std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from),
            home: std::env::home_dir(),
        }
    }
}

fn absolute(p: &Option<PathBuf>) -> Option<&Path> {
    p.as_deref().filter(|p| p.is_absolute())
}

/// Per-user base directory (MUST 4). See design.md §3.1.
///
/// # Errors
/// [`K8xError::Config`] when no suitable per-user directory exists.
pub fn overlay_base_dir(env: &OverlayDirEnv) -> Result<PathBuf, K8xError> {
    let tail = Path::new("k8x").join("term");
    let base = if cfg!(windows) {
        absolute(&env.local_app_data).map(|p| p.join(&tail))
    } else if cfg!(target_os = "macos") {
        absolute(&env.home).map(|p| p.join("Library").join("Caches").join(&tail))
    } else {
        absolute(&env.xdg_runtime_dir)
            .map(|p| p.join(&tail))
            .or_else(|| absolute(&env.home).map(|p| p.join(".local").join("state").join(&tail)))
    };
    base.ok_or_else(|| K8xError::config("overlay", "no per-user directory available for terminal overlays"))
}

/// Verified per-user base directory (MUST 4, security review): see design.md
/// §3.1 "Ruling". Stub — implemented in the green commit.
///
/// # Errors
/// [`K8xError::Config`] when no safe per-user directory can be used.
pub fn secure_overlay_base(env: &OverlayDirEnv, create: bool) -> Result<Option<PathBuf>, K8xError> {
    let _ = (env, create);
    Err(K8xError::config(
        "overlay",
        "secure_overlay_base is not implemented",
    ))
}

/// True for symlinks and (on Windows) any reparse point (junction, ...).
fn is_link_like(md: &Metadata) -> bool {
    if md.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    false
}

fn is_regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|md| md.is_file() && !is_link_like(&md))
        .unwrap_or(false)
}

fn io_err(path: &Path, what: &str) -> K8xError {
    K8xError::config(path.display().to_string(), what)
}

/// Create a directory (non-recursive unless asked), owner-only on Unix at creation.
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

/// Directory must be a real directory (no symlink/reparse point); on Unix it
/// must be owned by `owner_uid` and not group/other accessible.
fn verify_dir(path: &Path, owner_uid: Option<u32>) -> Result<(), K8xError> {
    let md = fs::symlink_metadata(path).map_err(|_| io_err(path, "cannot inspect overlay directory"))?;
    if !md.is_dir() || is_link_like(&md) {
        return Err(io_err(path, "overlay directory is not a plain directory"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        if md.permissions().mode() & 0o077 != 0 {
            return Err(io_err(path, "overlay directory is accessible to other users"));
        }
        if let Some(uid) = owner_uid
            && md.uid() != uid
        {
            return Err(io_err(path, "overlay directory has an unexpected owner"));
        }
    }
    #[cfg(not(unix))]
    let _ = owner_uid;
    Ok(())
}

/// uid of a probe file created by this process (Unix); `None` elsewhere.
fn probe_uid(base: &Path, nanos: u128) -> Result<Option<u32>, K8xError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let probe = base.join(format!(".probe-{}-{nanos}", std::process::id()));
        let f = open_new(&probe).map_err(|_| io_err(base, "cannot create probe file"))?;
        let uid = f
            .metadata()
            .map(|m| m.uid())
            .map_err(|_| io_err(base, "cannot inspect probe file"));
        drop(f);
        let _ = fs::remove_file(&probe);
        uid.map(Some)
    }
    #[cfg(not(unix))]
    {
        let _ = (base, nanos);
        Ok(None)
    }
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
        let mut lock = self.path.clone().into_os_string();
        lock.push(LOCK_SUFFIX);
        let lock = PathBuf::from(lock);
        let mut failed = false;
        for p in [&self.path, &lock] {
            match fs::remove_file(p) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => failed = true,
            }
        }
        if failed {
            Err(io_err(&self.path, "failed to remove overlay"))
        } else {
            Ok(())
        }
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
    /// Exclusive liveness lock, held for the lifetime of the store.
    _lock: File,
}

impl OverlayStore {
    /// Create/verify `base` and this process's instance directory + lock.
    ///
    /// # Errors
    /// [`K8xError::Config`] when the directory is not safe to use (symlink, wrong
    /// owner/mode) or cannot be created.
    pub fn open(base: &Path) -> Result<OverlayStore, K8xError> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        match fs::symlink_metadata(base) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                make_dir(base, true).map_err(|_| io_err(base, "cannot create overlay base directory"))?;
            }
            Err(_) => return Err(io_err(base, "cannot inspect overlay base directory")),
        }
        verify_dir(base, None)?;
        let uid = probe_uid(base, nanos)?;
        verify_dir(base, uid)?;

        let instance_dir = base.join(format!("{INSTANCE_DIR_PREFIX}{}-{nanos}", std::process::id()));
        make_dir(&instance_dir, false)
            .map_err(|_| io_err(&instance_dir, "cannot create instance directory"))?;
        verify_dir(&instance_dir, uid)?;

        let lock_path = instance_dir.join(INSTANCE_LOCK_FILE);
        let lock = open_new(&lock_path).map_err(|_| io_err(&lock_path, "cannot create instance lock"))?;
        lock.try_lock()
            .map_err(|_| io_err(&lock_path, "cannot lock instance lock"))?;
        Ok(OverlayStore {
            instance_dir,
            _lock: lock,
        })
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
    pub fn create(&self, session_id: &str, overlay: &OverlayKubeconfig) -> Result<OverlayFile, K8xError> {
        validate_session_id(session_id)?;
        let bytes = overlay.to_json_bytes()?;
        let path = self
            .instance_dir
            .join(format!("{session_id}{OVERLAY_FILE_SUFFIX}"));
        let mut file = open_new(&path).map_err(|_| io_err(&path, "cannot create overlay file"))?;
        let written = file.write_all(&bytes).and_then(|()| file.flush());
        drop(file);
        if written.is_err() {
            let _ = fs::remove_file(&path);
            return Err(io_err(&path, "cannot write overlay file"));
        }
        Ok(OverlayFile { path })
    }
}

/// `^[a-z]-[0-9]{1,20}$`.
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

/// Startup sweep of dead instances (MUST 5). See design.md §3.1.
///
/// A missing `base` is `Ok` with an empty report (nothing to sweep).
///
/// # Errors
/// [`K8xError::Config`] when `base` cannot be listed.
pub fn sweep_dead_instances(base: &Path) -> Result<SweepReport, K8xError> {
    let mut report = SweepReport::default();
    match fs::symlink_metadata(base) {
        Ok(md) if md.is_dir() && !is_link_like(&md) => {}
        Ok(_) => return Err(io_err(base, "overlay base is not a plain directory")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(report),
        Err(_) => return Err(io_err(base, "cannot inspect overlay base directory")),
    }
    let entries = fs::read_dir(base).map_err(|_| io_err(base, "cannot list overlay base directory"))?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !name.to_str().is_some_and(|n| n.starts_with(INSTANCE_DIR_PREFIX)) {
            continue;
        }
        let dir = entry.path();
        match fs::symlink_metadata(&dir) {
            Ok(md) if md.is_dir() && !is_link_like(&md) => {}
            _ => continue,
        }
        sweep_one(&dir, &mut report);
    }
    Ok(report)
}

fn sweep_one(dir: &Path, report: &mut SweepReport) {
    let lock_path = dir.join(INSTANCE_LOCK_FILE);
    if !is_regular_file(&lock_path) {
        // Liveness cannot be established: leave it alone.
        report.skipped_live += 1;
        return;
    }
    let Ok(lock) = File::open(&lock_path) else {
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
    // Dead instance: only direct children, regular files, known names.
    if let Ok(children) = fs::read_dir(dir) {
        for child in children.flatten() {
            let cname = child.file_name();
            let Some(cname) = cname.to_str() else { continue };
            if cname == INSTANCE_LOCK_FILE
                || !(cname.ends_with(OVERLAY_FILE_SUFFIX) || cname.ends_with(LOCK_SUFFIX))
            {
                continue;
            }
            let p = child.path();
            if is_regular_file(&p) && fs::remove_file(&p).is_ok() {
                report.removed_files += 1;
            }
        }
    }
    if fs::remove_file(&lock_path).is_ok() {
        report.removed_files += 1;
    }
    drop(lock);
    if fs::remove_dir(dir).is_ok() {
        report.removed_dirs += 1;
    }
}

/// Split a `KUBECONFIG`-style list on `sep` (empty parts kept).
fn split_parts(value: &OsStr, sep: char) -> Result<Vec<OsString>, K8xError> {
    #[cfg(unix)]
    if let Ok(sep_byte) = u8::try_from(sep)
        && sep_byte.is_ascii()
    {
        use std::os::unix::ffi::{OsStrExt, OsStringExt};
        return Ok(value
            .as_bytes()
            .split(|b| *b == sep_byte)
            .map(|p| OsString::from_vec(p.to_vec()))
            .collect());
    }
    let s = value
        .to_str()
        .ok_or_else(|| K8xError::IpcValidation("kubeconfig path is not valid Unicode".to_owned()))?;
    Ok(s.split(sep).map(OsString::from).collect())
}

/// PURE builder of the `KUBECONFIG` value for the pty (MUST 6).
///
/// # Errors
/// Fail closed when a path contains `sep`.
pub fn kubeconfig_env_value(
    overlay: &Path,
    user_kubeconfig: Option<&OsStr>,
    default_path: Option<&Path>,
    sep: char,
) -> Result<OsString, K8xError> {
    let sep_err = || K8xError::IpcValidation("kubeconfig path contains the list separator".to_owned());
    if split_parts(overlay.as_os_str(), sep)?.len() != 1 {
        return Err(sep_err());
    }
    let mut entries: Vec<OsString> = vec![overlay.as_os_str().to_owned()];
    let mut user_entries: Vec<OsString> = match user_kubeconfig {
        Some(v) => split_parts(v, sep)?
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect(),
        None => Vec::new(),
    };
    if user_entries.is_empty()
        && let Some(d) = default_path
    {
        if split_parts(d.as_os_str(), sep)?.len() != 1 {
            return Err(sep_err());
        }
        user_entries.push(d.as_os_str().to_owned());
    }
    for e in user_entries {
        if !entries.contains(&e) {
            entries.push(e);
        }
    }
    let mut out = OsString::new();
    for (i, e) in entries.iter().enumerate() {
        if i > 0 {
            out.push(sep.to_string());
        }
        out.push(e);
    }
    Ok(out)
}

/// Default kubeconfig path, resolved like `Kubeconfig::read()`.
pub fn default_kubeconfig_path() -> Option<PathBuf> {
    std::env::home_dir().map(|h| h.join(".kube").join("config"))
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
pub fn read_overlay_pin(path: &Path) -> OverlayRead {
    let md = match fs::symlink_metadata(path) {
        Ok(md) => md,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return OverlayRead::Missing,
        Err(_) => return OverlayRead::Unreadable,
    };
    if !md.is_file() || is_link_like(&md) || md.len() > OVERLAY_READ_MAX_BYTES {
        return OverlayRead::Unreadable;
    }
    let Ok(file) = File::open(path) else {
        return OverlayRead::Unreadable;
    };
    let mut buf = Vec::new();
    if file
        .take(OVERLAY_READ_MAX_BYTES.saturating_add(1))
        .read_to_end(&mut buf)
        .is_err()
        || u64::try_from(buf.len()).map_or(true, |n| n > OVERLAY_READ_MAX_BYTES)
    {
        return OverlayRead::Unreadable;
    }
    let Ok(text) = String::from_utf8(buf) else {
        return OverlayRead::Unreadable;
    };
    let Ok(kc) = Kubeconfig::from_yaml(&text) else {
        return OverlayRead::Unreadable;
    };
    extract_pin(&kc).map_or(OverlayRead::Unreadable, OverlayRead::Pin)
}

fn extract_pin(kc: &Kubeconfig) -> Option<OverlayPin> {
    let current = kc.current_context.as_deref().filter(|c| !c.is_empty());
    let Some(current) = current else {
        return Some(OverlayPin {
            current_context: None,
            namespace: None,
        });
    };
    validate_overlay_context_name(current).ok()?;
    let namespace = kc
        .contexts
        .iter()
        .find(|c| c.name == current)
        .and_then(|c| c.context.as_ref())
        .and_then(|c| c.namespace.as_deref())
        .filter(|ns| !ns.is_empty());
    if let Some(ns) = namespace {
        validate_overlay_namespace(ns).ok()?;
    }
    Some(OverlayPin {
        current_context: Some(current.to_owned()),
        namespace: namespace.map(str::to_owned),
    })
}
