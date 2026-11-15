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
use std::path::{Component, Path, PathBuf, Prefix};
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
/// Temporary name of an instance directory under construction:
/// `new-<pid>-<nanos>`, renamed to `inst-…` once its lock is held.
pub const INSTANCE_TEMP_DIR_PREFIX: &str = "new-";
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
    base_candidates(env)
        .first()
        .map(BaseCandidate::base)
        .ok_or_else(no_base_dir_err)
}

fn no_base_dir_err() -> K8xError {
    K8xError::config("overlay", "no per-user directory available for terminal overlays")
}

/// One candidate per-user base directory: `<root>/<middle...>/k8x/term`.
#[derive(Debug, Clone)]
struct BaseCandidate {
    /// Platform root (`%LOCALAPPDATA%`, `$XDG_RUNTIME_DIR` or the home dir).
    root: PathBuf,
    /// Directories between the root and `k8x`.
    middle: Vec<&'static str>,
    /// `$XDG_RUNTIME_DIR`: must be exactly private and not a symlink.
    #[cfg_attr(not(unix), allow(dead_code))]
    strict_root: bool,
}

impl BaseCandidate {
    fn base(&self) -> PathBuf {
        let mut p = self.root.clone();
        for m in &self.middle {
            p.push(m);
        }
        p.push("k8x");
        p.push("term");
        p
    }
}

/// True when the path starts with a drive-letter prefix (`C:\…` or
/// `\\?\C:\…`). UNC, `\\?\UNC\…`, device (`\\.\…`) and other verbatim
/// prefixes are refused. Lexical only; never touches the file system. Same
/// rule as `k8x-config` `settings_dir`. (Compiled everywhere; only Windows
/// paths ever carry a prefix.)
fn is_drive_letter_path(path: &Path) -> bool {
    matches!(
        path.components().next(),
        Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    )
}

/// Candidates in preference order (relative inputs ignored; on Windows only a
/// drive-letter `%LOCALAPPDATA%`).
fn base_candidates(env: &OverlayDirEnv) -> Vec<BaseCandidate> {
    let cand = |root: &Path, middle: Vec<&'static str>, strict_root: bool| BaseCandidate {
        root: root.to_path_buf(),
        middle,
        strict_root,
    };
    let mut out = Vec::new();
    if cfg!(windows) {
        // Lexical, before any file-system call: a UNC / device / non-drive
        // verbatim `%LOCALAPPDATA%` would touch SMB (NTLM) or open a device.
        if let Some(r) = absolute(&env.local_app_data).filter(|r| is_drive_letter_path(r)) {
            out.push(cand(r, Vec::new(), false));
        }
    } else if cfg!(target_os = "macos") {
        if let Some(r) = absolute(&env.home) {
            out.push(cand(r, vec!["Library", "Caches"], false));
        }
    } else {
        if let Some(r) = absolute(&env.xdg_runtime_dir) {
            out.push(cand(r, Vec::new(), true));
        }
        if let Some(r) = absolute(&env.home) {
            out.push(cand(r, vec![".local", "state"], false));
        }
    }
    out
}

/// Why a candidate failed; `try_next` is true only for a failed ROOT check.
struct ChainFailure {
    err: K8xError,
    try_next: bool,
}

#[cfg(unix)]
fn hard_failure(err: K8xError) -> ChainFailure {
    ChainFailure { err, try_next: false }
}

/// Verified per-user base directory (MUST 4, security review; design.md §3.1
/// "Ruling"). Unix: the platform root is verified (`$XDG_RUNTIME_DIR`: not a
/// symlink, owned by the current uid, `mode & 0o077 == 0`; home: owned by the
/// current uid, not group/other-writable), then `k8x` and `term` (and the
/// home-based intermediates) are created ONE level at a time, non-recursively,
/// each verified (owner uid, no symlink, `mode & 0o077 == 0` for `k8x`/`term`).
/// A failed XDG root falls back to the home-based path; a failed `k8x`/`term`
/// is a hard error. Windows: drive-letter `%LOCALAPPDATA%` only (UNC/device
/// refused lexically, before any fs call), then plain-directory check only
/// (inherited ACL, DECISIONS #35).
///
/// `create == false` returns `Ok(None)` when the chain does not exist yet.
///
/// # Errors
/// [`K8xError::Config`] when no safe per-user directory can be used (fail closed).
pub fn secure_overlay_base(env: &OverlayDirEnv, create: bool) -> Result<Option<PathBuf>, K8xError> {
    let candidates = base_candidates(env);
    let nanos = now_nanos();
    let mut last_err = None;
    for cand in &candidates {
        match secure_chain(cand, create, nanos) {
            Ok(found) => return Ok(found),
            Err(f) if f.try_next => last_err = Some(f.err),
            Err(f) => return Err(f.err),
        }
    }
    Err(last_err.unwrap_or_else(no_base_dir_err))
}

#[cfg(not(unix))]
fn secure_chain(cand: &BaseCandidate, create: bool, _nanos: u128) -> Result<Option<PathBuf>, ChainFailure> {
    let fail = |err| ChainFailure { err, try_next: false };
    let base = cand.base();
    match fs::symlink_metadata(&base) {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if !create {
                return Ok(None);
            }
            make_dir(&base, true).map_err(|_| fail(io_err(&base, "cannot create overlay base directory")))?;
        }
        Err(_) => return Err(fail(io_err(&base, "cannot inspect overlay base directory"))),
    }
    verify_dir(&base, None).map_err(fail)?;
    Ok(Some(base))
}

#[cfg(unix)]
fn secure_chain(cand: &BaseCandidate, create: bool, nanos: u128) -> Result<Option<PathBuf>, ChainFailure> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let root_fail = |what: &str| ChainFailure {
        err: io_err(&cand.root, what),
        try_next: true,
    };
    // Root: XDG strictly (no symlink, private); home may be a symlink to the
    // user's own directory (target checked), never group/other-writable.
    let md = if cand.strict_root {
        fs::symlink_metadata(&cand.root)
    } else {
        fs::metadata(&cand.root)
    }
    .map_err(|_| root_fail("cannot inspect overlay root"))?;
    if !md.is_dir() {
        return Err(root_fail("overlay root is not a plain directory"));
    }
    let forbidden = if cand.strict_root { 0o077 } else { 0o022 };
    if md.permissions().mode() & forbidden != 0 {
        return Err(root_fail("overlay root has unsafe permissions"));
    }
    // The root is not accessible to others (or only readable), so a probe file
    // can only be created here if we may write: its uid is ours.
    let uid = probe_uid(&cand.root, nanos)
        .ok()
        .flatten()
        .ok_or_else(|| root_fail("cannot probe overlay root"))?;
    if md.uid() != uid {
        return Err(root_fail("overlay root has an unexpected owner"));
    }

    let strict_from = cand.middle.len();
    let mut cur = cand.root.clone();
    for (i, name) in cand.middle.iter().copied().chain(["k8x", "term"]).enumerate() {
        cur.push(name);
        match fs::symlink_metadata(&cur) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if !create {
                    return Ok(None);
                }
                match make_dir(&cur, false) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(_) => return Err(hard_failure(io_err(&cur, "cannot create overlay directory"))),
                }
            }
            Err(_) => return Err(hard_failure(io_err(&cur, "cannot inspect overlay directory"))),
        }
        if i >= strict_from {
            verify_dir(&cur, Some(uid)).map_err(hard_failure)?;
        } else {
            verify_shared_dir(&cur, uid).map_err(hard_failure)?;
        }
    }
    Ok(Some(cur))
}

/// Intermediate directory below the root (`.local`, `Library`, ...): owned by
/// `uid` and not group/other-writable; a symlink to such a directory is fine.
#[cfg(unix)]
fn verify_shared_dir(path: &Path, uid: u32) -> Result<(), K8xError> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let md = fs::metadata(path).map_err(|_| io_err(path, "cannot inspect overlay directory"))?;
    if !md.is_dir() || md.uid() != uid || md.permissions().mode() & 0o022 != 0 {
        return Err(io_err(
            path,
            "overlay parent directory is not private to this user",
        ));
    }
    Ok(())
}

fn now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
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
        let nanos = now_nanos();
        match fs::symlink_metadata(base) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Unix: only the LAST component is created (ancestors are
                // verified/created by `secure_overlay_base`); Windows keeps
                // the inherited-ACL model and creates the chain.
                make_dir(base, cfg!(windows))
                    .map_err(|_| io_err(base, "cannot create overlay base directory"))?;
            }
            Err(_) => return Err(io_err(base, "cannot inspect overlay base directory")),
        }
        let uid = verify_base(base, nanos)?;

        let pid = std::process::id();
        // Unix: build under a temporary name and publish by rename. Windows cannot
        // rename a directory holding an open handle: it builds in place and the
        // sweep ignores young `inst-*` dirs instead (see `sweep_dead_instances`).
        let instance_dir = base.join(format!("{INSTANCE_DIR_PREFIX}{pid}-{nanos}"));
        let tmp_dir = if cfg!(windows) {
            instance_dir.clone()
        } else {
            base.join(format!("{INSTANCE_TEMP_DIR_PREFIX}{pid}-{nanos}"))
        };
        make_dir(&tmp_dir, false).map_err(|_| io_err(&tmp_dir, "cannot create instance directory"))?;
        match init_instance(&tmp_dir, &instance_dir, uid) {
            Ok(lock) => Ok(OverlayStore {
                instance_dir,
                _lock: lock,
            }),
            Err(e) => {
                let _ = fs::remove_file(tmp_dir.join(INSTANCE_LOCK_FILE));
                let _ = fs::remove_dir(&tmp_dir);
                Err(e)
            }
        }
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

/// Verify `base` itself (plain directory, private; Unix: owner == uid of a
/// probe file this process just created). Returns the probe uid (Unix).
fn verify_base(base: &Path, nanos: u128) -> Result<Option<u32>, K8xError> {
    verify_dir(base, None)?;
    let uid = probe_uid(base, nanos)?;
    verify_dir(base, uid)?;
    Ok(uid)
}

/// Build the instance dir under a temporary name: create + lock the liveness
/// file BEFORE the directory gets its `inst-*` name, so a sweep can never see
/// an `inst-*` directory whose lock is not yet held.
fn init_instance(tmp_dir: &Path, instance_dir: &Path, uid: Option<u32>) -> Result<File, K8xError> {
    verify_dir(tmp_dir, uid)?;
    let lock_path = tmp_dir.join(INSTANCE_LOCK_FILE);
    let lock = open_new(&lock_path).map_err(|_| io_err(&lock_path, "cannot create instance lock"))?;
    lock.try_lock()
        .map_err(|_| io_err(&lock_path, "cannot lock instance lock"))?;
    if tmp_dir != instance_dir {
        fs::rename(tmp_dir, instance_dir)
            .map_err(|_| io_err(instance_dir, "cannot publish instance directory"))?;
    }
    Ok(lock)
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
/// A missing `base` is `Ok` with an empty report (nothing to sweep). `base`
/// is verified exactly like [`OverlayStore::open`] does (plain directory,
/// private, owned by the current uid on Unix); an unverified base is an
/// error and nothing is deleted. Callers obtain `base` from
/// [`secure_overlay_base`] so the ancestors are verified too.
///
/// `inst-*` directories are swept when their lock is acquirable. `new-*`
/// (instance under construction) are ignored unless the creation time in
/// their name is older than [`TEMP_DIR_GRACE`] (then the same lock rule
/// applies); an unparsable name is never touched.
///
/// # Errors
/// [`K8xError::Config`] when `base` is not safe or cannot be listed.
pub fn sweep_dead_instances(base: &Path) -> Result<SweepReport, K8xError> {
    let mut report = SweepReport::default();
    let nanos = now_nanos();
    match fs::symlink_metadata(base) {
        Ok(md) if md.is_dir() && !is_link_like(&md) => {}
        Ok(_) => return Err(io_err(base, "overlay base is not a plain directory")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(report),
        Err(_) => return Err(io_err(base, "cannot inspect overlay base directory")),
    }
    verify_base(base, nanos)?;
    let entries = fs::read_dir(base).map_err(|_| io_err(base, "cannot list overlay base directory"))?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        // Windows builds `inst-*` in place (no rename of a dir with an open
        // handle), so there a young `inst-*` may still be mid-creation.
        let stale = temp_dir_is_stale(name, nanos);
        if name.starts_with(INSTANCE_DIR_PREFIX) {
            if cfg!(windows) && !stale {
                report.skipped_live += 1;
                continue;
            }
        } else if !(name.starts_with(INSTANCE_TEMP_DIR_PREFIX) && stale) {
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

/// Age of a `new-<pid>-<nanos>` directory beyond which it is a leftover of a
/// crashed `open`, not one under construction.
pub const TEMP_DIR_GRACE: std::time::Duration = std::time::Duration::from_secs(60);

fn temp_dir_is_stale(name: &str, now: u128) -> bool {
    name.rsplit('-')
        .next()
        .and_then(|n| n.parse::<u128>().ok())
        .is_some_and(|created| now.saturating_sub(created) > TEMP_DIR_GRACE.as_nanos())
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
    // The path may have been swapped between the check above and the open:
    // re-check the OPENED handle (regular file, within the cap).
    match file.metadata() {
        Ok(opened) if opened.is_file() && opened.len() <= OVERLAY_READ_MAX_BYTES => {}
        _ => return OverlayRead::Unreadable,
    }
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
