//! Extra kubeconfig sources: bounded loading, per-file resolution, trust gate
//! and the terminal `KUBECONFIG` list (CS-36 slice 36-1, Zone A).
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §3
//! (pinned by `crates/k8x-kube/tests/sources_merge.rs`).
//!
//! - Base files (`KUBECONFIG` / the default path) keep kubectl semantics:
//!   merged in order, first definition wins, never re-validated.
//! - Every extra file is resolved on its own: a context of an extra file may
//!   only use the cluster and user defined in that same file, its file
//!   references must stay inside the file's directory, and anything that runs
//!   a program or weakens TLS needs per-file trust (canonical path + SHA-256 of
//!   the exact bytes parsed).
//! - Loading is infallible and bounded (file count, bytes, directory entries,
//!   wall clock, parse budget). Every problem is a status, never an error.
//! - [`MergedKubeconfig::connectable`] is the only way a `Kubeconfig` leaves
//!   this module, and it carries exactly one context.
//! - Paste import (36-4, design §5): pasted text becomes ONE new owner-only
//!   file in `<local app data>/k8x/kubeconfigs`, create-only.
//! - Nothing here logs. Errors are static text: never a path, file content,
//!   argument, env value or hash.

use std::collections::{BTreeSet, HashMap};
use std::ffi::{OsStr, OsString};
use std::fmt;
use std::fs::{self, File, Metadata};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use kube::config::{AuthInfo, Cluster, Kubeconfig, NamedAuthInfo, NamedCluster, NamedContext};
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::ContextInfo;

/// Most files read from one folder source.
pub const FOLDER_MAX_FILES: usize = 100;
/// Largest kubeconfig file read (inclusive).
pub const SOURCE_FILE_MAX_BYTES: u64 = 1024 * 1024;
/// Most extra sources considered per load.
pub const MAX_EXTRA_SOURCES: usize = 64;
/// Most files read per load, across all sources (M5).
pub const GLOBAL_MAX_FILES: usize = 256;
/// Most bytes read per load, across all sources (M5).
pub const GLOBAL_MAX_BYTES: u64 = 16 * 1024 * 1024;
/// Most directory entries enumerated per folder (M5).
pub const DIR_MAX_ENTRIES: usize = 10_000;
/// Wall-clock budget of one load (M5).
pub const LOAD_TIMEOUT: Duration = Duration::from_secs(5);
/// Cap of the terminal `KUBECONFIG` value (L3).
pub const TERMINAL_KUBECONFIG_MAX_BYTES: usize = 16 * 1024;
/// Programs listed per file by [`program_detail`].
pub const PROGRAM_DETAIL_MAX_PROGRAMS: usize = 16;
/// Arguments listed per program by [`program_detail`].
pub const PROGRAM_DETAIL_MAX_ARGS: usize = 64;
/// Chars per path / argument after sanitizing in [`program_detail`].
pub const PROGRAM_DETAIL_MAX_CHARS: usize = 512;

/// Distinct referenced files (CA / client cert / client key) read per load,
/// counted apart from [`GLOBAL_MAX_FILES`] (N2).
const REFERENCE_MAX_FILES: usize = GLOBAL_MAX_FILES;
/// Bytes of referenced files read per load, counted apart from
/// [`GLOBAL_MAX_BYTES`] (N2).
const REFERENCE_MAX_BYTES: u64 = GLOBAL_MAX_BYTES;

/// Longest accepted path, in chars (same as the settings store).
const MAX_PATH_CHARS: usize = 1024;
/// Longest reported program basename, in chars.
const PROGRAM_NAME_MAX_CHARS: usize = 64;
/// Directory names a source path may never pass through (mirrors
/// `k8x_config::kubeconfig_sources`).
const DENIED_COMPONENTS: [&str; 6] = [".ssh", ".aws", ".gnupg", ".azure", ".docker", ".password-store"];
/// The four proxy variables an exec plugin may receive, only next to a
/// visible `proxy-url`.
const PROXY_ENV_NAMES: [&str; 4] = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

/// `O_NONBLOCK` (S2): a FIFO or device swapped in for a kubeconfig must not
/// hang the load at `open`. Values copied from `libc` 0.2 per target (`libc`
/// is not a direct dependency and none may be added); targets not listed
/// open without it (the post-open `is_file` check still refuses them).
#[cfg(all(
    any(target_os = "linux", target_os = "android"),
    any(
        target_arch = "x86",
        target_arch = "x86_64",
        target_arch = "arm",
        target_arch = "aarch64",
        target_arch = "riscv32",
        target_arch = "riscv64",
        target_arch = "powerpc",
        target_arch = "powerpc64",
        target_arch = "s390x",
        target_arch = "loongarch64"
    )
))]
const OPEN_NONBLOCK: i32 = 0o4000;
#[cfg(any(
    target_os = "macos",
    target_os = "ios",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd",
    target_os = "dragonfly"
))]
const OPEN_NONBLOCK: i32 = 0x4;
#[cfg(all(
    unix,
    not(any(
        all(
            any(target_os = "linux", target_os = "android"),
            any(
                target_arch = "x86",
                target_arch = "x86_64",
                target_arch = "arm",
                target_arch = "aarch64",
                target_arch = "riscv32",
                target_arch = "riscv64",
                target_arch = "powerpc",
                target_arch = "powerpc64",
                target_arch = "s390x",
                target_arch = "loongarch64"
            )
        ),
        target_os = "macos",
        target_os = "ios",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd",
        target_os = "dragonfly"
    ))
))]
const OPEN_NONBLOCK: i32 = 0;

/// Per-load caps. `Default` = the constants above.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LoadLimits {
    pub max_files: usize,
    pub max_bytes: u64,
    pub max_dir_entries: usize,
    pub timeout: Duration,
}

impl Default for LoadLimits {
    fn default() -> Self {
        Self {
            max_files: GLOBAL_MAX_FILES,
            max_bytes: GLOBAL_MAX_BYTES,
            max_dir_entries: DIR_MAX_ENTRIES,
            timeout: LOAD_TIMEOUT,
        }
    }
}

/// What an extra source names.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SourceKind {
    File,
    Folder,
}

/// Where a source comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SourceOrigin {
    /// `KUBECONFIG` / the default path (kubectl semantics).
    Base,
    /// A source the user added in k8x.
    Extra,
}

/// Outcome of reading one source or file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SourceStatus {
    Ok,
    Missing,
    NotRegularFile,
    NotADirectory,
    TooLarge,
    Unreadable,
    Invalid,
    /// Deny-list, path shape, UNC, ... (M2).
    NotAllowed,
    /// Skipped: a global cap or the timeout was reached (M5).
    OverLimit,
}

/// A visible security-relevant setting of a context (M1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContextFlag {
    InsecureSkipTlsVerify,
    ProxyUrl,
}

/// Why a listed context can never connect. Declaration order = precedence.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum UnavailableReason {
    CrossFileReference,
    FileReferenceNotAllowed,
    /// One user has both `exec` and `auth-provider` (F4).
    ConflictingAuth,
    ProgramPathNotAllowed,
    /// `exec.env` / gcp `cmd-drop-env` outside the allow-list (C1).
    ProgramEnvNotAllowed,
}

/// One configured extra source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExtraSource {
    pub kind: SourceKind,
    pub path: PathBuf,
}

/// One trusted file: canonical path + lowercase SHA-256 hex of its bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustedFile {
    pub path: PathBuf,
    pub sha256: String,
}

/// Report of one file read (or skipped).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileReport {
    pub path: String,
    pub status: SourceStatus,
    pub contexts: usize,
    /// SHA-256 hex of the bytes read (Ok or Invalid), else `None`.
    pub digest: Option<String>,
    /// Basenames only, de-duplicated.
    pub runs_programs: Vec<String>,
    pub flags: Vec<ContextFlag>,
    pub needs_trust: bool,
    pub trusted: bool,
    /// `false` = kept out of the terminal `KUBECONFIG` (§3.5).
    pub in_terminal: bool,
    /// One per distinct program of any user of the file, sorted by name (C2).
    pub programs: Vec<ProgramInfo>,
    /// Canonical path string = the trust-store key (C4).
    pub trust_key: Option<String>,
}

/// Indicators of one program a file may start; never its arguments or env values.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProgramInfo {
    pub name: String,
    pub absolute: bool,
    pub arg_count: usize,
    pub env_names: Vec<String>,
    pub interpreter: bool,
}

/// Report of one source (base file, extra file or folder).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SourceReport {
    pub origin: SourceOrigin,
    pub kind: SourceKind,
    pub path: String,
    pub status: SourceStatus,
    pub files: Vec<FileReport>,
    pub truncated: bool,
}

/// A context name defined again in a later file (the later one is hidden).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShadowedContext {
    pub name: String,
    pub source: String,
    pub winner: String,
}

/// Per-context trust and availability facts, same order as `contexts`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextMeta {
    pub name: String,
    pub origin: SourceOrigin,
    pub file: String,
    /// Basename of the exec command / gcp cmd-path, or the provider name.
    pub runs_program: Option<String>,
    pub flags: Vec<ContextFlag>,
    pub needs_trust: bool,
    pub unavailable: Option<UnavailableReason>,
}

/// One file that parsed (kept private: credentials live here).
struct ParsedFile {
    origin: SourceOrigin,
    /// Path to report and to hand to the terminal (as configured / joined).
    path: PathBuf,
    display: String,
    /// Canonical directory of the file (containment root); `None` = unknown.
    canon_dir: Option<PathBuf>,
    kc: Kubeconfig,
    /// Contained references that could not be pinned at load (N1/N4).
    unpinned: Unpinned,
    trusted: bool,
    src_idx: usize,
    file_idx: usize,
}

/// Names of an extra file's clusters / users with a contained reference that
/// could not be pinned at load (N1/N4): their contexts are unavailable
/// (`FileReferenceNotAllowed`) instead of letting kube-client read the path.
#[derive(Default)]
struct Unpinned {
    clusters: BTreeSet<String>,
    users: BTreeSet<String>,
}

/// Which file a listed context came from.
#[derive(Clone, Copy)]
struct Owner {
    file: usize,
}

/// Result of [`load_merged_with`].
pub struct MergedKubeconfig {
    pub contexts: Vec<ContextInfo>,
    pub context_meta: Vec<ContextMeta>,
    pub shadowed: Vec<ShadowedContext>,
    pub sources: Vec<SourceReport>,
    parsed: Vec<ParsedFile>,
    owners: Vec<Owner>,
}

impl fmt::Debug for MergedKubeconfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let statuses: Vec<SourceStatus> = self.sources.iter().map(|s| s.status).collect();
        f.debug_struct("MergedKubeconfig")
            .field("contexts", &self.contexts.len())
            .field("shadowed", &self.shadowed.len())
            .field("sources", &statuses)
            .field("parsed_files", &self.parsed.len())
            .finish()
    }
}

/// Why [`MergedKubeconfig::connectable`] refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnectBlock {
    UnknownContext,
    NoCurrentContext,
    NeedsTrust,
    Unavailable(UnavailableReason),
}

impl fmt::Display for ConnectBlock {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let text = match self {
            Self::UnknownContext => "This context is not in the kubeconfig list. Reload the list.",
            Self::NoCurrentContext => "No current context is set. Pick a context.",
            Self::NeedsTrust => {
                "This kubeconfig file runs a program or changes TLS. Review and trust it first."
            }
            Self::Unavailable(UnavailableReason::CrossFileReference) => {
                "This context uses a cluster or user from another file. Keep them in one file."
            }
            Self::Unavailable(UnavailableReason::FileReferenceNotAllowed) => {
                "This context references a file outside its kubeconfig's folder."
            }
            Self::Unavailable(UnavailableReason::ConflictingAuth) => {
                "This user sets both exec and auth-provider. Keep only one."
            }
            Self::Unavailable(UnavailableReason::ProgramPathNotAllowed) => {
                "This context's program path is not allowed. Use an absolute path outside the kubeconfig's folder."
            }
            Self::Unavailable(UnavailableReason::ProgramEnvNotAllowed) => {
                "This context's program environment is not allowed."
            }
        };
        f.write_str(text)
    }
}

// Design §3 names `From<ConnectBlock> for K8xError`; a second `From` impl
// for `K8xError` breaks `?` type inference elsewhere in the crate
// (`mutation.rs`), so the conversion is an inherent method instead.
impl ConnectBlock {
    /// [`K8xError::IpcValidation`] with the static [`fmt::Display`] text.
    #[must_use]
    pub fn into_error(self) -> K8xError {
        K8xError::IpcValidation(self.to_string())
    }
}

/// One program of a file, shown to the owner on demand (OQ-13).
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProgramDetail {
    pub name: String,
    pub path: String,
    pub args: Vec<String>,
    pub truncated: bool,
}

impl fmt::Debug for ProgramDetail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProgramDetail")
            .field("args", &self.args.len())
            .field("truncated", &self.truncated)
            .finish_non_exhaustive()
    }
}

/// All programs of one file, bound to the digest the user was shown.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProgramDetails {
    pub digest: String,
    pub programs: Vec<ProgramDetail>,
    pub truncated: bool,
}

impl fmt::Debug for ProgramDetails {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProgramDetails")
            .field("programs", &self.programs.len())
            .field("truncated", &self.truncated)
            .finish_non_exhaustive()
    }
}

/// Terminal `KUBECONFIG` value plus how many extra files did not fit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerminalKubeconfig {
    pub value: Option<OsString>,
    pub dropped_extra: usize,
}

/// Coalesces concurrent reloads: one runs, the rest request one rerun (§3.8).
#[derive(Debug, Default)]
pub struct ReloadGate {
    /// `(in_flight, rerun_requested)`.
    state: Mutex<(bool, bool)>,
}

/// Held while a reload runs; dropping it frees the gate.
#[derive(Debug)]
pub struct ReloadTicket<'a> {
    gate: &'a ReloadGate,
    finished: bool,
}

impl ReloadGate {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `Some` = run the reload now; `None` = one is in flight, a rerun was requested.
    pub fn begin(&self) -> Option<ReloadTicket<'_>> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.0 {
            st.1 = true;
            None
        } else {
            *st = (true, false);
            Some(ReloadTicket {
                gate: self,
                finished: false,
            })
        }
    }
}

impl ReloadTicket<'_> {
    /// Free the gate; `true` = a rerun was requested meanwhile.
    #[must_use]
    pub fn finish(mut self) -> bool {
        self.finished = true;
        let mut st = self.gate.state.lock().unwrap_or_else(|e| e.into_inner());
        let rerun = st.1;
        *st = (false, false);
        rerun
    }
}

impl Drop for ReloadTicket<'_> {
    fn drop(&mut self) {
        if !self.finished {
            let mut st = self.gate.state.lock().unwrap_or_else(|e| e.into_inner());
            st.0 = false;
        }
    }
}

// ---------------------------------------------------------------------------
// Path rules (mirror of k8x_config::kubeconfig_sources::path_is_acceptable)
// ---------------------------------------------------------------------------

fn path_is_acceptable(path: &str) -> bool {
    if path.is_empty() || path.chars().count() > MAX_PATH_CHARS {
        return false;
    }
    if path.chars().any(char::is_control) {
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
    rest.split(separators).all(segment_ok)
}

fn segment_ok(seg: &str) -> bool {
    if seg.is_empty() {
        return true;
    }
    let name = if cfg!(windows) {
        let trimmed = seg.trim_end_matches(['.', ' ']);
        if trimmed.is_empty() {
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

fn path_ok(p: &Path) -> bool {
    p.to_str().is_some_and(path_is_acceptable)
}

/// Canonical form of `p` when it exists, else the canonical deepest existing
/// ancestor with the rest re-appended. `None` for a relative path, a `..`
/// anywhere, or nothing resolvable.
fn canonical_or_lexical(p: &Path) -> Option<PathBuf> {
    if !p.is_absolute() || p.components().any(|c| matches!(c, Component::ParentDir)) {
        return None;
    }
    let mut anc = p;
    loop {
        if let Ok(c) = fs::canonicalize(anc) {
            let rest = p.strip_prefix(anc).ok()?;
            return Some(if rest.as_os_str().is_empty() {
                c
            } else {
                c.join(rest)
            });
        }
        anc = anc.parent()?;
    }
}

/// Canonical form of a file reference of an extra file when it is inside
/// the file's directory and an allowed path, else `None`.
fn contained_reference(canon_dir: Option<&Path>, reference: &str) -> Option<PathBuf> {
    let dir = canon_dir?;
    let r = canonical_or_lexical(Path::new(reference))?;
    (r.starts_with(dir) && path_ok(&r)).then_some(r)
}

/// A file reference of an extra file: inside its directory, allowed path.
fn reference_ok(canon_dir: Option<&Path>, reference: &str) -> bool {
    contained_reference(canon_dir, reference).is_some()
}

/// A program of an extra file: a bare name for PATH lookup, or an absolute
/// allowed path outside the file's directory (never remapped).
fn program_ok(canon_dir: Option<&Path>, command: &str) -> bool {
    if command.is_empty() || command.chars().any(char::is_control) {
        return false;
    }
    if !command.contains(['/', '\\']) {
        return !command.contains(':');
    }
    let p = Path::new(command);
    if !p.is_absolute() || !path_is_acceptable(command) {
        return false;
    }
    match (canon_dir, canonical_or_lexical(p)) {
        (Some(dir), Some(r)) => !r.starts_with(dir) && path_ok(&r),
        _ => false,
    }
}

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

/// Same file system object: device + inode.
#[cfg(unix)]
#[must_use]
pub fn same_file_identity(a: &Metadata, b: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}

// ---------------------------------------------------------------------------
// Bounded reading and parsing
// ---------------------------------------------------------------------------

struct Budget {
    started: Instant,
    limits: LoadLimits,
    files: usize,
    bytes: u64,
}

impl Budget {
    fn new(limits: &LoadLimits) -> Self {
        Self {
            started: Instant::now(),
            limits: *limits,
            files: 0,
            bytes: 0,
        }
    }

    fn expired(&self) -> bool {
        self.started.elapsed() >= self.limits.timeout
    }
}

fn io_status(e: &std::io::Error) -> SourceStatus {
    if e.kind() == std::io::ErrorKind::NotFound {
        SourceStatus::Missing
    } else {
        SourceStatus::Unreadable
    }
}

/// Open read-only; on unix with `O_NONBLOCK` so a FIFO never blocks (S2).
fn open_for_read(path: &Path) -> std::io::Result<File> {
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(OPEN_NONBLOCK);
    }
    opts.open(path)
}

/// Read one file within the per-file and global caps. `lstat` = the
/// no-follow metadata a folder child was classified with (it must be the
/// object that gets opened).
fn read_file_capped(
    path: &Path,
    budget: &mut Budget,
    lstat: Option<&Metadata>,
) -> Result<Vec<u8>, SourceStatus> {
    if budget.expired() || budget.files >= budget.limits.max_files {
        return Err(SourceStatus::OverLimit);
    }
    let md = fs::metadata(path).map_err(|e| io_status(&e))?;
    if !md.is_file() {
        return Err(SourceStatus::NotRegularFile);
    }
    if md.len() > SOURCE_FILE_MAX_BYTES {
        return Err(SourceStatus::TooLarge);
    }
    if budget.bytes.saturating_add(md.len()) > budget.limits.max_bytes {
        return Err(SourceStatus::OverLimit);
    }
    let file = open_for_read(path).map_err(|e| io_status(&e))?;
    let fmd = file.metadata().map_err(|_| SourceStatus::Unreadable)?;
    if !fmd.is_file() {
        return Err(SourceStatus::NotRegularFile);
    }
    // S6: the size of the object actually opened, not of the path.
    if fmd.len() > SOURCE_FILE_MAX_BYTES {
        return Err(SourceStatus::TooLarge);
    }
    if budget.bytes.saturating_add(fmd.len()) > budget.limits.max_bytes {
        return Err(SourceStatus::OverLimit);
    }
    #[cfg(unix)]
    {
        if !same_file_identity(&md, &fmd) {
            return Err(SourceStatus::Unreadable);
        }
        if let Some(l) = lstat
            && !same_file_identity(l, &fmd)
        {
            return Err(SourceStatus::NotRegularFile);
        }
    }
    let mut buf = Vec::new();
    file.take(SOURCE_FILE_MAX_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|_| SourceStatus::Unreadable)?;
    let len = u64::try_from(buf.len()).unwrap_or(u64::MAX);
    if len > SOURCE_FILE_MAX_BYTES {
        return Err(SourceStatus::TooLarge);
    }
    if budget.bytes.saturating_add(len) > budget.limits.max_bytes {
        return Err(SourceStatus::OverLimit);
    }
    #[cfg(not(unix))]
    {
        // No stable file identity on this platform: re-check that the
        // classified child is still not a link after the read.
        if lstat.is_some() {
            match fs::symlink_metadata(path) {
                Ok(l) if !is_link_like(&l) && l.is_file() => {}
                _ => return Err(SourceStatus::NotRegularFile),
            }
        }
    }
    budget.files += 1;
    budget.bytes = budget.bytes.saturating_add(len);
    Ok(buf)
}

/// At most one directory entry names this object (unix: `nlink <= 1`, N4).
fn single_link(md: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        md.nlink() <= 1
    }
    #[cfg(not(unix))]
    {
        let _ = md;
        true
    }
}

/// Bytes of a contained reference (S1): a regular, non-link, single-link
/// file read through the capped reader, bound to the object checked, still
/// canonical after.
fn read_reference(canon: &Path, budget: &mut Budget) -> Option<Vec<u8>> {
    let l = fs::symlink_metadata(canon).ok()?;
    if is_link_like(&l) || !l.is_file() || !single_link(&l) {
        return None;
    }
    let bytes = read_file_capped(canon, budget, Some(&l)).ok()?;
    (fs::canonicalize(canon).ok()?.as_path() == canon).then_some(bytes)
}

const B64: [u8; 64] = *b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// RFC 4648 standard base64 with padding (what kube-client decodes).
fn base64_standard(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk.first().copied().unwrap_or(0);
        let b1 = chunk.get(1).copied().unwrap_or(0);
        let b2 = chunk.get(2).copied().unwrap_or(0);
        let sextets = [
            b0 >> 2,
            ((b0 & 0x03) << 4) | (b1 >> 4),
            ((b1 & 0x0f) << 2) | (b2 >> 6),
            b2 & 0x3f,
        ];
        let keep = chunk.len() + 1;
        for (i, x) in sextets.into_iter().enumerate() {
            out.push(if i < keep {
                char::from(B64[usize::from(x)])
            } else {
                '='
            });
        }
    }
    out
}

/// Reference pinning state of one load (N2): its own count / byte budget
/// (sharing the load's clock) and the base64 of every canonical path already
/// read, so many references to one file cost one read. P1: every copy
/// handed out (cache hits included) is also charged, by raw length, against
/// `inlined`, capped at [`REFERENCE_MAX_BYTES`], so the inlined data of one
/// load stays bounded however often a file is referenced. Never `Debug`.
struct RefPinner {
    budget: Budget,
    /// Base64 and raw length of every canonical path already read.
    cache: HashMap<PathBuf, Option<(String, u64)>>,
    /// Raw bytes of every copy handed out by [`RefPinner::pinned`].
    inlined: u64,
}

impl RefPinner {
    fn new(started: Instant, timeout: Duration) -> Self {
        Self {
            budget: Budget {
                started,
                limits: LoadLimits {
                    max_files: REFERENCE_MAX_FILES,
                    max_bytes: REFERENCE_MAX_BYTES,
                    max_dir_entries: 0,
                    timeout,
                },
                files: 0,
                bytes: 0,
            },
            cache: HashMap::new(),
            inlined: 0,
        }
    }

    /// Standard base64 of the bytes of `canon`, or `None` when it cannot be
    /// pinned (a read failure is cached: a failure stays a failure) or when
    /// the load's clock or inline budget is spent (P1: checked on cache hits
    /// too, every copy charged; the file read itself counts once against the
    /// read budget).
    fn pinned(&mut self, canon: &Path) -> Option<String> {
        if self.budget.expired() {
            return None;
        }
        if !self.cache.contains_key(canon) {
            let got = read_reference(canon, &mut self.budget).map(|b| {
                let len = u64::try_from(b.len()).unwrap_or(u64::MAX);
                (base64_standard(&b), len)
            });
            self.cache.insert(canon.to_path_buf(), got);
        }
        let (data, len) = self.cache.get(canon)?.as_ref()?;
        let total = self.inlined.saturating_add(*len);
        if total > REFERENCE_MAX_BYTES {
            return None;
        }
        self.inlined = total;
        Some(data.clone())
    }
}

/// Data to inline for one contained reference without inline data:
/// `Some(base64)` or `None` = cannot be pinned (non-UTF-8 canonical path,
/// or the read failed), which fails closed (N1).
fn pin_data(canon: &Path, pinner: &mut RefPinner) -> Option<String> {
    canon.to_str()?;
    pinner.pinned(canon)
}

/// N4: a contained `tokenFile` (re-read by kube-client, never inlined) must be
/// a regular, non-link, single-link file within the size cap at load.
fn token_file_ok(canon: &Path) -> bool {
    fs::symlink_metadata(canon).is_ok_and(|l| {
        l.is_file() && !is_link_like(&l) && single_link(&l) && l.len() <= SOURCE_FILE_MAX_BYTES
    })
}

/// S1: contained references of an extra file reach kube-client as the bytes
/// read at load (`*-data`, which kube-client prefers over the path) plus the
/// canonical path that passed containment; `tokenFile` as the canonical path
/// only (kube-client re-reads it: design §4 T13 residual). N1: a contained
/// CA / client cert / client key without inline data that cannot be pinned,
/// or a `tokenFile` failing [`token_file_ok`] (N4), puts its cluster / user
/// name in the returned set (the context fails closed). P2: containment is
/// decided once, here: a present reference that fails containment also goes
/// into the set (and stays as written), so a directory that is swapped
/// between this check and [`refusal`] cannot make it pass later.
fn pin_references(kc: &mut Kubeconfig, canon_dir: Option<&Path>, pinner: &mut RefPinner) -> Unpinned {
    let mut unpinned = Unpinned::default();
    for named in &mut kc.clusters {
        let Some(c) = &mut named.cluster else {
            continue;
        };
        let mut failed = false;
        match c
            .certificate_authority
            .as_deref()
            .map(|p| contained_reference(canon_dir, p))
        {
            None => {}
            Some(None) => failed = true,
            Some(Some(canon)) => {
                if c.certificate_authority_data.is_none() {
                    c.certificate_authority_data = pin_data(&canon, pinner);
                    failed |= c.certificate_authority_data.is_none();
                }
                if let Some(text) = canon.to_str() {
                    c.certificate_authority = Some(text.to_owned());
                }
            }
        }
        if failed {
            unpinned.clusters.insert(named.name.clone());
        }
    }
    for named in &mut kc.auth_infos {
        let Some(a) = &mut named.auth_info else {
            continue;
        };
        let mut failed = false;
        match a
            .client_certificate
            .as_deref()
            .map(|p| contained_reference(canon_dir, p))
        {
            None => {}
            Some(None) => failed = true,
            Some(Some(canon)) => {
                if a.client_certificate_data.is_none() {
                    a.client_certificate_data = pin_data(&canon, pinner);
                    failed |= a.client_certificate_data.is_none();
                }
                if let Some(text) = canon.to_str() {
                    a.client_certificate = Some(text.to_owned());
                }
            }
        }
        match a.client_key.as_deref().map(|p| contained_reference(canon_dir, p)) {
            None => {}
            Some(None) => failed = true,
            Some(Some(canon)) => {
                if a.client_key_data.is_none() {
                    match pin_data(&canon, pinner) {
                        Some(d) => a.client_key_data = Some(d.into()),
                        None => failed = true,
                    }
                }
                if let Some(text) = canon.to_str() {
                    a.client_key = Some(text.to_owned());
                }
            }
        }
        match a.token_file.as_deref().map(|p| contained_reference(canon_dir, p)) {
            None => {}
            Some(None) => failed = true,
            Some(Some(canon)) => match canon.to_str() {
                Some(text) if token_file_ok(&canon) => a.token_file = Some(text.to_owned()),
                _ => failed = true,
            },
        }
        if failed {
            unpinned.users.insert(named.name.clone());
        }
    }
    unpinned
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push(char::from(HEX[usize::from(b >> 4)]));
        out.push(char::from(HEX[usize::from(b & 0x0f)]));
    }
    out
}

const HEX: [u8; 16] = *b"0123456789abcdef";

fn utf16(rest: &[u8], f: fn([u8; 2]) -> u16) -> Option<String> {
    let (pairs, tail) = rest.as_chunks::<2>();
    if !tail.is_empty() {
        return None;
    }
    let units: Vec<u16> = pairs.iter().map(|c| f(*c)).collect();
    String::from_utf16(&units).ok()
}

/// Text of a kubeconfig file (same BOM handling as kube-client).
fn decode(bytes: &[u8]) -> Option<String> {
    match bytes {
        [0xFF, 0xFE, rest @ ..] => utf16(rest, u16::from_le_bytes),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, u16::from_be_bytes),
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8(rest.to_vec()).ok(),
        _ => String::from_utf8(bytes.to_vec()).ok(),
    }
}

/// Parse with a bounded budget; `None` = Invalid (the error is never formatted).
fn parse(bytes: &[u8]) -> Option<Kubeconfig> {
    let text = decode(bytes)?;
    let options = serde_saphyr::options! {
        budget: serde_saphyr::budget! {
            max_documents: 16,
            max_anchors: 64,
            max_aliases: 64,
            max_nodes: 100_000,
            max_events: 400_000,
            max_depth: 32,
        },
        alias_limits: serde_saphyr::alias_limits! {
            max_total_replayed_events: 100_000,
        },
        // Same as kube-client's parser: `insecure-skip-tls-verify: "true"` is a boolean.
        coerce_quoted_scalars: true,
    };
    let docs: Vec<Kubeconfig> = serde_saphyr::from_multiple_with_options(&text, options).ok()?;
    let mut merged: Option<Kubeconfig> = None;
    for doc in docs {
        if doc.kind.as_deref().is_some_and(|k| k != "Config")
            || doc.api_version.as_deref().is_some_and(|v| v != "v1")
        {
            return None;
        }
        merged = Some(match merged {
            Some(m) => m.merge(doc).ok()?,
            None => doc,
        });
    }
    Some(merged.unwrap_or_default())
}

fn to_absolute(dir: &Path, file: &str) -> Option<String> {
    let p = Path::new(file);
    if p.is_relative() {
        dir.join(p).to_str().map(str::to_owned)
    } else {
        None
    }
}

/// kube-client `read_from` remapping; exec commands only for base files.
fn remap(kc: &mut Kubeconfig, dir: &Path, base: bool) {
    for named in &mut kc.clusters {
        if let Some(c) = &mut named.cluster
            && let Some(abs) = c
                .certificate_authority
                .as_deref()
                .and_then(|p| to_absolute(dir, p))
        {
            c.certificate_authority = Some(abs);
        }
    }
    for named in &mut kc.auth_infos {
        let Some(a) = &mut named.auth_info else {
            continue;
        };
        for field in [&mut a.client_certificate, &mut a.client_key, &mut a.token_file] {
            if let Some(abs) = field.as_deref().and_then(|p| to_absolute(dir, p)) {
                *field = Some(abs);
            }
        }
        if base
            && let Some(exec) = &mut a.exec
            && let Some(abs) = exec
                .command
                .as_deref()
                .filter(|c| c.contains(std::path::MAIN_SEPARATOR))
                .and_then(|c| to_absolute(dir, c))
        {
            exec.command = Some(abs);
        }
    }
}

// ---------------------------------------------------------------------------
// Program / flag facts
// ---------------------------------------------------------------------------

/// Last path component, control / bidi / zero-width chars dropped, capped (S3).
fn basename(command: &str) -> String {
    let last = command.rsplit(['/', '\\']).next().unwrap_or(command);
    last.chars()
        .filter(|c| !invisible(*c))
        .take(PROGRAM_NAME_MAX_CHARS)
        .collect()
}

fn gcp_cmd_path(a: &AuthInfo) -> Option<&str> {
    a.auth_provider
        .as_ref()
        .filter(|p| p.name == "gcp")
        .and_then(|p| p.config.get("cmd-path"))
        .map(String::as_str)
}

fn runs_program(a: Option<&AuthInfo>) -> Option<String> {
    let a = a?;
    if let Some(exec) = &a.exec {
        return Some(match exec.command.as_deref() {
            Some(c) => basename(c),
            None => "exec".to_owned(),
        });
    }
    if let Some(c) = gcp_cmd_path(a) {
        return Some(basename(c));
    }
    a.auth_provider.as_ref().map(|p| basename(&p.name))
}

fn flags_of(c: Option<&Cluster>) -> Vec<ContextFlag> {
    let mut out = Vec::new();
    if let Some(c) = c {
        if c.insecure_skip_tls_verify == Some(true) {
            out.push(ContextFlag::InsecureSkipTlsVerify);
        }
        if c.proxy_url.is_some() {
            out.push(ContextFlag::ProxyUrl);
        }
    }
    out
}

/// One indicator per program name and kind (input sorted by name, then
/// `absolute`), N3: env names united (capped), the larger argument count,
/// `interpreter` when any is. P3: a bare (PATH) and an absolute program of
/// the same name stay two indicators, so the absolute path is never hidden
/// behind the bare name.
fn merge_same_name(programs: Vec<ProgramInfo>) -> Vec<ProgramInfo> {
    let mut out: Vec<ProgramInfo> = Vec::with_capacity(programs.len());
    for p in programs {
        match out.last_mut() {
            Some(last) if last.name == p.name && last.absolute == p.absolute => {
                last.interpreter |= p.interpreter;
                last.arg_count = last.arg_count.max(p.arg_count);
                last.env_names.extend(p.env_names);
                last.env_names.sort();
                last.env_names.dedup();
                last.env_names.truncate(PROGRAM_DETAIL_MAX_ARGS);
            }
            _ => out.push(p),
        }
    }
    out
}

fn programs_of(a: &AuthInfo) -> Vec<ProgramInfo> {
    let mut out = Vec::new();
    if let Some(exec) = &a.exec
        && let Some(cmd) = exec.command.as_deref()
    {
        // S3: only names of the allowed charset, capped in length and count
        // (a name failing the charset already makes the context unavailable).
        let mut env_names: Vec<String> = exec
            .env
            .iter()
            .flatten()
            .filter_map(|e| e.get("name"))
            .filter(|n| {
                !n.is_empty()
                    && n.len() <= PROGRAM_DETAIL_MAX_CHARS
                    && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            })
            .cloned()
            .collect();
        env_names.sort();
        env_names.dedup();
        env_names.truncate(PROGRAM_DETAIL_MAX_ARGS);
        let name = basename(cmd);
        out.push(ProgramInfo {
            interpreter: is_shell_or_interpreter(&name),
            name,
            absolute: cmd.contains(['/', '\\']) && Path::new(cmd).is_absolute(),
            arg_count: exec.args.as_ref().map_or(0, Vec::len),
            env_names,
        });
    }
    if let Some(cmd) = gcp_cmd_path(a) {
        let name = basename(cmd);
        let arg_count = a
            .auth_provider
            .as_ref()
            .and_then(|p| p.config.get("cmd-args"))
            .map_or(0, |s| s.trim().split(' ').count());
        out.push(ProgramInfo {
            interpreter: is_shell_or_interpreter(&name),
            name,
            absolute: cmd.contains(['/', '\\']) && Path::new(cmd).is_absolute(),
            arg_count,
            env_names: Vec::new(),
        });
    }
    out
}

/// `true` when a shell or script interpreter (case-insensitive; one
/// `.exe` / `.cmd` / `.bat` / `.com` suffix stripped).
#[must_use]
pub fn is_shell_or_interpreter(basename: &str) -> bool {
    let lower = basename.to_ascii_lowercase();
    let stem = [".exe", ".cmd", ".bat", ".com"]
        .iter()
        .find_map(|ext| lower.strip_suffix(ext))
        .unwrap_or(&lower);
    const SHELLS: [&str; 14] = [
        "sh",
        "bash",
        "zsh",
        "cmd",
        "powershell",
        "pwsh",
        "node",
        "perl",
        "ruby",
        "wscript",
        "cscript",
        "mshta",
        "rundll32",
        "env",
    ];
    SHELLS.contains(&stem) || stem.starts_with("python")
}

/// Allow-list for one `exec.env` entry (C1, F1-F5). `proxy_url` = the url the
/// context's cluster shows with the `ProxyUrl` flag. The value is inspected,
/// never reported.
#[must_use]
pub fn exec_env_allowed(name: &str, value: &str, proxy_url: Option<&str>) -> bool {
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        return false;
    }
    let up = name.to_ascii_uppercase();
    if PROXY_ENV_NAMES.contains(&up.as_str()) {
        let Some(url) = proxy_url else {
            return false;
        };
        return up == "NO_PROXY" || value == url;
    }
    if up == "KUBECONFIG"
        || up == "KUBE_EDITOR"
        || up == "KUBERNETES_EXEC_INFO"
        || up.starts_with("KUBECTL_")
        || up.starts_with("CLOUDSDK_PYTHON")
        || up == "GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES"
    {
        return false;
    }
    const DENIED_PARTS: [&str; 8] = [
        "PAGER",
        "EDITOR",
        "BROWSER",
        "PROXY",
        "ENDPOINT",
        "_COMMAND",
        "_PROCESS",
        "EXECUTABLE",
    ];
    if DENIED_PARTS.iter().any(|d| up.contains(d)) {
        return false;
    }
    const DENIED_SUFFIXES: [&str; 10] = [
        "_URL",
        "_URI",
        "_HOST",
        "_FILE",
        "_DIR",
        "_PATH",
        "_CONFIG",
        "_CREDENTIALS",
        "_BUNDLE",
        "_HOME",
    ];
    if DENIED_SUFFIXES.iter().any(|d| up.ends_with(d)) {
        return false;
    }
    const ALLOWED_PREFIXES: [&str; 5] = ["AWS_", "GOOGLE_", "CLOUDSDK_", "AZURE_", "KUBE"];
    if !ALLOWED_PREFIXES.iter().any(|p| up.starts_with(p)) {
        return false;
    }
    env_value_ok(value)
}

/// A value that does not name a URL or a file.
fn env_value_ok(value: &str) -> bool {
    if value.contains("://") || value.contains('\\') {
        return false;
    }
    if value.starts_with(['/', '~', '.']) {
        return false;
    }
    let b = value.as_bytes();
    !(b.len() >= 2 && b.first().is_some_and(u8::is_ascii_alphabetic) && b.get(1) == Some(&b':'))
}

/// First refusal of one user/cluster pair of an extra file, in precedence
/// order (cross-file references are checked by the caller).
fn refusal(
    canon_dir: Option<&Path>,
    cluster: Option<&Cluster>,
    user: Option<&AuthInfo>,
) -> Option<UnavailableReason> {
    let mut refs: Vec<&str> = Vec::new();
    if let Some(c) = cluster
        && let Some(p) = c.certificate_authority.as_deref()
    {
        refs.push(p);
    }
    if let Some(a) = user {
        refs.extend(a.client_certificate.as_deref());
        refs.extend(a.client_key.as_deref());
        refs.extend(a.token_file.as_deref());
    }
    if refs.iter().any(|r| !reference_ok(canon_dir, r)) {
        return Some(UnavailableReason::FileReferenceNotAllowed);
    }
    // S4 (defensive): kube-client 5.0.0's oidc refresh does not read this CA
    // file, but kubectl / client-go and later kube-client versions may, and it
    // is never contained-checked or pinned: refuse it on an extra file.
    if user
        .and_then(|a| a.auth_provider.as_ref())
        .is_some_and(|p| p.config.contains_key("idp-certificate-authority"))
    {
        return Some(UnavailableReason::FileReferenceNotAllowed);
    }
    let a = user?;
    if a.exec.is_some() && a.auth_provider.is_some() {
        return Some(UnavailableReason::ConflictingAuth);
    }
    if let Some(exec) = &a.exec
        && let Some(cmd) = exec.command.as_deref()
        && !program_ok(canon_dir, cmd)
    {
        return Some(UnavailableReason::ProgramPathNotAllowed);
    }
    if let Some(cmd) = gcp_cmd_path(a)
        && !program_ok(canon_dir, cmd)
    {
        return Some(UnavailableReason::ProgramPathNotAllowed);
    }
    let proxy = cluster.and_then(|c| c.proxy_url.as_deref());
    if let Some(exec) = &a.exec {
        for entry in exec.env.iter().flatten() {
            let shape_ok = entry.len() == 2 && entry.contains_key("name") && entry.contains_key("value");
            let allowed = match (entry.get("name"), entry.get("value")) {
                (Some(n), Some(v)) => exec_env_allowed(n, v, proxy),
                _ => false,
            };
            if !shape_ok || !allowed {
                return Some(UnavailableReason::ProgramEnvNotAllowed);
            }
        }
    }
    if a.auth_provider
        .as_ref()
        .is_some_and(|p| p.config.contains_key("cmd-drop-env"))
    {
        return Some(UnavailableReason::ProgramEnvNotAllowed);
    }
    None
}

/// [`refusal`] of one cluster / user of an extra file, plus its references
/// that failed containment or could not be pinned at load (N1/N4/P2), which
/// refuse like a reference outside the directory (same precedence: file
/// references come first). P2 structural invariant: on an extra file a CA /
/// client cert / client key path is only ever handed on with its `*-data`
/// (which kube-client reads instead of the path), so a path without data is
/// refused whatever the file system says now.
fn file_refusal(
    file: &ParsedFile,
    cluster: Option<&NamedCluster>,
    user: Option<&NamedAuthInfo>,
) -> Option<UnavailableReason> {
    if cluster.is_some_and(|c| file.unpinned.clusters.contains(&c.name))
        || user.is_some_and(|u| file.unpinned.users.contains(&u.name))
    {
        return Some(UnavailableReason::FileReferenceNotAllowed);
    }
    if file.origin == SourceOrigin::Extra
        && (cluster
            .and_then(|c| c.cluster.as_ref())
            .is_some_and(path_without_data)
            || user
                .and_then(|u| u.auth_info.as_ref())
                .is_some_and(paths_without_data))
    {
        return Some(UnavailableReason::FileReferenceNotAllowed);
    }
    refusal(
        file.canon_dir.as_deref(),
        cluster.and_then(|c| c.cluster.as_ref()),
        user.and_then(|u| u.auth_info.as_ref()),
    )
}

/// A CA path without inline CA data (P2).
fn path_without_data(c: &Cluster) -> bool {
    c.certificate_authority.is_some() && c.certificate_authority_data.is_none()
}

/// A client cert or key path without its inline data (P2).
fn paths_without_data(a: &AuthInfo) -> bool {
    (a.client_certificate.is_some() && a.client_certificate_data.is_none())
        || (a.client_key.is_some() && a.client_key_data.is_none())
}

fn find_cluster<'a>(kc: &'a Kubeconfig, name: &str) -> Option<&'a NamedCluster> {
    kc.clusters.iter().find(|c| c.name == name)
}

fn find_user<'a>(kc: &'a Kubeconfig, name: &str) -> Option<&'a NamedAuthInfo> {
    kc.auth_infos.iter().find(|u| u.name == name)
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

fn empty_file_report(path: String, status: SourceStatus) -> FileReport {
    FileReport {
        path,
        status,
        contexts: 0,
        digest: None,
        runs_programs: Vec::new(),
        flags: Vec::new(),
        needs_trust: false,
        trusted: false,
        in_terminal: false,
        programs: Vec::new(),
        trust_key: None,
    }
}

struct Loader<'a> {
    budget: Budget,
    refs: RefPinner,
    trusted: &'a [TrustedFile],
    sources: Vec<SourceReport>,
    parsed: Vec<ParsedFile>,
}

impl Loader<'_> {
    /// Read + hash + parse one file and append its report to source `src_idx`.
    fn load_file(
        &mut self,
        src_idx: usize,
        origin: SourceOrigin,
        shown_path: &Path,
        read_path: &Path,
        canon_dir: Option<PathBuf>,
        lstat: Option<&Metadata>,
    ) -> SourceStatus {
        let display = shown_path.display().to_string();
        let mut report = empty_file_report(display.clone(), SourceStatus::Ok);
        let status = match read_file_capped(read_path, &mut self.budget, lstat) {
            Err(st) => st,
            Ok(bytes) => {
                let digest = sha256_hex(&bytes);
                let canon = fs::canonicalize(read_path).ok();
                if origin == SourceOrigin::Extra {
                    report.trust_key = canon.as_deref().and_then(Path::to_str).map(str::to_owned);
                }
                let trusted = origin == SourceOrigin::Extra
                    && canon
                        .as_deref()
                        .is_some_and(|c| self.trusted.iter().any(|t| t.path == c && t.sha256 == digest));
                report.digest = Some(digest);
                match parse(&bytes) {
                    None => SourceStatus::Invalid,
                    Some(mut kc) => {
                        let dir = shown_path.parent().unwrap_or_else(|| Path::new(""));
                        remap(&mut kc, dir, origin == SourceOrigin::Base);
                        let unpinned = if origin == SourceOrigin::Extra {
                            pin_references(&mut kc, canon_dir.as_deref(), &mut self.refs)
                        } else {
                            Unpinned::default()
                        };
                        report.contexts = kc.contexts.len();
                        report.trusted = trusted;
                        let file_idx = self.sources.get(src_idx).map_or(0, |s| s.files.len());
                        self.parsed.push(ParsedFile {
                            origin,
                            path: shown_path.to_path_buf(),
                            display: display.clone(),
                            canon_dir,
                            kc,
                            unpinned,
                            trusted,
                            src_idx,
                            file_idx,
                        });
                        SourceStatus::Ok
                    }
                }
            }
        };
        report.status = status;
        if let Some(s) = self.sources.get_mut(src_idx) {
            s.files.push(report);
        }
        status
    }

    fn push_source(&mut self, origin: SourceOrigin, kind: SourceKind, path: &Path) -> usize {
        self.sources.push(SourceReport {
            origin,
            kind,
            path: path.display().to_string(),
            status: SourceStatus::Ok,
            files: Vec::new(),
            truncated: false,
        });
        self.sources.len() - 1
    }

    fn set_status(&mut self, idx: usize, status: SourceStatus) {
        if let Some(s) = self.sources.get_mut(idx) {
            s.status = status;
        }
    }

    fn base(&mut self, path: &Path) {
        let idx = self.push_source(SourceOrigin::Base, SourceKind::File, path);
        let st = self.load_file(idx, SourceOrigin::Base, path, path, None, None);
        self.set_status(idx, st);
    }

    /// Single-file report for a source refused before any read.
    fn refuse(&mut self, idx: usize, kind: SourceKind, path: &Path, status: SourceStatus) {
        self.set_status(idx, status);
        if kind == SourceKind::File
            && let Some(s) = self.sources.get_mut(idx)
        {
            s.files
                .push(empty_file_report(path.display().to_string(), status));
        }
    }

    fn extra(&mut self, src: &ExtraSource) {
        let idx = self.push_source(SourceOrigin::Extra, src.kind, &src.path);
        if self.budget.expired() {
            return self.refuse(idx, src.kind, &src.path, SourceStatus::OverLimit);
        }
        if !path_ok(&src.path) {
            return self.refuse(idx, src.kind, &src.path, SourceStatus::NotAllowed);
        }
        if let Err(e) = fs::symlink_metadata(&src.path) {
            return self.refuse(idx, src.kind, &src.path, io_status(&e));
        }
        let canon = match fs::canonicalize(&src.path) {
            Ok(c) => c,
            Err(e) => return self.refuse(idx, src.kind, &src.path, io_status(&e)),
        };
        if !path_ok(&canon) {
            return self.refuse(idx, src.kind, &src.path, SourceStatus::NotAllowed);
        }
        match src.kind {
            SourceKind::File => {
                if canon.is_dir() {
                    return self.refuse(idx, src.kind, &src.path, SourceStatus::NotRegularFile);
                }
                let canon_dir = src.path.parent().and_then(|d| fs::canonicalize(d).ok());
                let st = self.load_file(idx, SourceOrigin::Extra, &src.path, &canon, canon_dir, None);
                self.set_status(idx, st);
            }
            SourceKind::Folder => self.folder(idx, &src.path, &canon),
        }
    }

    fn folder(&mut self, idx: usize, shown: &Path, canon: &Path) {
        if !canon.is_dir() {
            return self.set_status(idx, SourceStatus::NotADirectory);
        }
        let Ok(rd) = fs::read_dir(canon) else {
            return self.set_status(idx, SourceStatus::Unreadable);
        };
        let mut truncated = false;
        // (name, lstat metadata or None when it could not be read)
        let mut children: Vec<(OsString, Option<Metadata>)> = Vec::new();
        for (n, entry) in rd.enumerate() {
            if n >= self.budget.limits.max_dir_entries || self.budget.expired() {
                truncated = true;
                break;
            }
            let Ok(entry) = entry else {
                continue;
            };
            let name = entry.file_name();
            if name.as_encoded_bytes().first() == Some(&b'.') {
                continue;
            }
            let md = fs::symlink_metadata(canon.join(&name)).ok();
            if md.as_ref().is_some_and(|m| m.is_dir() && !is_link_like(m)) {
                continue;
            }
            children.push((name, md));
        }
        children.sort_by(|a, b| a.0.as_encoded_bytes().cmp(b.0.as_encoded_bytes()));
        if children.len() > FOLDER_MAX_FILES {
            children.truncate(FOLDER_MAX_FILES);
            truncated = true;
        }
        if let Some(s) = self.sources.get_mut(idx) {
            s.truncated = truncated;
        }
        for (name, md) in children {
            let shown_child = shown.join(&name);
            let real_child = canon.join(&name);
            let regular = md
                .as_ref()
                .is_some_and(|m| m.is_file() && !is_link_like(m) && single_link(m));
            match md {
                Some(m) if regular => {
                    self.load_file(
                        idx,
                        SourceOrigin::Extra,
                        &shown_child,
                        &real_child,
                        Some(canon.to_path_buf()),
                        Some(&m),
                    );
                }
                Some(_) => self.push_child(idx, &shown_child, SourceStatus::NotRegularFile),
                None => self.push_child(idx, &shown_child, SourceStatus::Unreadable),
            }
        }
    }

    fn push_child(&mut self, idx: usize, path: &Path, status: SourceStatus) {
        if let Some(s) = self.sources.get_mut(idx) {
            s.files
                .push(empty_file_report(path.display().to_string(), status));
        }
    }
}

/// [`load_merged_with`] with nothing trusted and the default limits.
#[must_use]
pub fn load_merged(base: &[PathBuf], extra: &[ExtraSource]) -> MergedKubeconfig {
    load_merged_with(base, extra, &[], &LoadLimits::default())
}

/// Load base files (kubectl semantics) then extra sources (per-file
/// resolution). Infallible: every problem is a status in `sources`.
#[must_use]
pub fn load_merged_with(
    base: &[PathBuf],
    extra: &[ExtraSource],
    trusted: &[TrustedFile],
    limits: &LoadLimits,
) -> MergedKubeconfig {
    let budget = Budget::new(limits);
    let refs = RefPinner::new(budget.started, limits.timeout);
    let mut loader = Loader {
        budget,
        refs,
        trusted,
        sources: Vec::new(),
        parsed: Vec::new(),
    };
    for p in base {
        loader.base(p);
    }
    for src in extra.iter().take(MAX_EXTRA_SOURCES) {
        loader.extra(src);
    }
    let mut merged = MergedKubeconfig {
        contexts: Vec::new(),
        context_meta: Vec::new(),
        shadowed: Vec::new(),
        sources: loader.sources,
        parsed: loader.parsed,
        owners: Vec::new(),
    };
    merged.resolve();
    merged
}

impl MergedKubeconfig {
    fn base_files(&self) -> impl Iterator<Item = &ParsedFile> {
        self.parsed.iter().filter(|f| f.origin == SourceOrigin::Base)
    }

    fn base_cluster(&self, name: &str) -> Option<&NamedCluster> {
        self.base_files().find_map(|f| find_cluster(&f.kc, name))
    }

    fn base_user(&self, name: &str) -> Option<&NamedAuthInfo> {
        self.base_files().find_map(|f| find_user(&f.kc, name))
    }

    fn defined_before(&self, fi: usize, cluster: Option<&str>, user: Option<&str>) -> bool {
        self.parsed.iter().take(fi).any(|f| {
            cluster.is_some_and(|c| find_cluster(&f.kc, c).is_some())
                || user.is_some_and(|u| find_user(&f.kc, u).is_some())
        })
    }

    fn resolve(&mut self) {
        let current = self
            .base_files()
            .find_map(|f| f.kc.current_context.clone().filter(|c| !c.is_empty()));
        let mut contexts = Vec::new();
        let mut metas = Vec::new();
        let mut owners = Vec::new();
        let mut shadowed = Vec::new();
        let mut seen: Vec<(String, usize)> = Vec::new();
        for (fi, file) in self.parsed.iter().enumerate() {
            for nc in &file.kc.contexts {
                if let Some((_, w)) = seen.iter().find(|(n, _)| *n == nc.name) {
                    if *w != fi {
                        shadowed.push(ShadowedContext {
                            name: nc.name.clone(),
                            source: file.display.clone(),
                            winner: self.parsed.get(*w).map(|f| f.display.clone()).unwrap_or_default(),
                        });
                    }
                    continue;
                }
                seen.push((nc.name.clone(), fi));
                let (info, meta) = self.describe(fi, file, nc, current.as_deref());
                contexts.push(info);
                metas.push(meta);
                owners.push(Owner { file: fi });
            }
        }
        self.contexts = contexts;
        self.context_meta = metas;
        self.owners = owners;
        self.shadowed = shadowed;
        self.fill_file_reports();
    }

    fn describe(
        &self,
        fi: usize,
        file: &ParsedFile,
        nc: &NamedContext,
        current: Option<&str>,
    ) -> (ContextInfo, ContextMeta) {
        let (cluster_name, namespace, user_name) = match &nc.context {
            Some(c) => (c.cluster.clone(), c.namespace.clone(), c.user.clone()),
            None => (String::new(), None, None),
        };
        let mut unavailable = None;
        let (cluster, user) = match file.origin {
            SourceOrigin::Base => {
                let c = self.base_cluster(&cluster_name);
                let u = user_name.as_deref().and_then(|n| self.base_user(n));
                let elsewhere = |cl: bool, n: &str| {
                    self.parsed.iter().any(|f| {
                        f.origin == SourceOrigin::Extra
                            && if cl {
                                find_cluster(&f.kc, n).is_some()
                            } else {
                                find_user(&f.kc, n).is_some()
                            }
                    })
                };
                if (c.is_none() && elsewhere(true, &cluster_name))
                    || (u.is_none() && user_name.as_deref().is_some_and(|n| elsewhere(false, n)))
                {
                    unavailable = Some(UnavailableReason::CrossFileReference);
                }
                (c, u)
            }
            SourceOrigin::Extra => {
                let c = find_cluster(&file.kc, &cluster_name);
                let u = user_name.as_deref().and_then(|n| find_user(&file.kc, n));
                let cross = nc.context.is_none()
                    || c.is_none()
                    || (user_name.is_some() && u.is_none())
                    || self.defined_before(fi, Some(&cluster_name), user_name.as_deref());
                if cross {
                    unavailable = Some(UnavailableReason::CrossFileReference);
                } else {
                    unavailable = file_refusal(file, c, u);
                }
                (c, u)
            }
        };
        let cluster_body = cluster.and_then(|c| c.cluster.as_ref());
        let user_body = user.and_then(|u| u.auth_info.as_ref());
        let runs = runs_program(user_body);
        let flags = flags_of(cluster_body);
        let needs_trust =
            file.origin == SourceOrigin::Extra && (runs.is_some() || !flags.is_empty()) && !file.trusted;
        let info = ContextInfo {
            name: nc.name.clone(),
            current: file.origin == SourceOrigin::Base && current == Some(nc.name.as_str()),
            cluster: cluster_name,
            server: cluster_body.and_then(|c| c.server.clone()),
            namespace,
            user: user_name,
            source: Some(file.display.clone()),
        };
        let meta = ContextMeta {
            name: nc.name.clone(),
            origin: file.origin,
            file: file.display.clone(),
            runs_program: runs,
            flags,
            needs_trust,
            unavailable,
        };
        (info, meta)
    }

    /// Per-file facts over ALL users and clusters, and the terminal decision.
    fn fill_file_reports(&mut self) {
        let mut updates: Vec<(usize, usize, FileReport)> = Vec::new();
        for (fi, file) in self.parsed.iter().enumerate() {
            let Some(mut rep) = self
                .sources
                .get(file.src_idx)
                .and_then(|s| s.files.get(file.file_idx))
                .cloned()
            else {
                continue;
            };
            let mut runs: Vec<String> = Vec::new();
            let mut programs: Vec<ProgramInfo> = Vec::new();
            for u in &file.kc.auth_infos {
                let Some(a) = u.auth_info.as_ref() else {
                    continue;
                };
                if let Some(r) = runs_program(Some(a))
                    && !runs.contains(&r)
                {
                    runs.push(r);
                }
                programs.extend(programs_of(a));
            }
            programs.sort_by(|a, b| a.name.cmp(&b.name).then(a.absolute.cmp(&b.absolute)));
            let mut programs = merge_same_name(programs);
            if programs.len() > PROGRAM_DETAIL_MAX_PROGRAMS {
                // N3: never cut an interpreter from the trust block.
                programs.sort_by_key(|p| !p.interpreter);
                programs.truncate(PROGRAM_DETAIL_MAX_PROGRAMS);
                programs.sort_by(|a, b| a.name.cmp(&b.name));
            }
            if runs.len() > PROGRAM_DETAIL_MAX_PROGRAMS {
                runs.sort_by_key(|r| !is_shell_or_interpreter(r));
                runs.truncate(PROGRAM_DETAIL_MAX_PROGRAMS);
            }
            let flags: BTreeSet<ContextFlag> = file
                .kc
                .clusters
                .iter()
                .flat_map(|c| flags_of(c.cluster.as_ref()))
                .collect();
            rep.runs_programs = runs;
            rep.flags = flags.into_iter().collect();
            rep.programs = programs;
            rep.trusted = file.trusted;
            if file.origin == SourceOrigin::Extra {
                rep.needs_trust = (!rep.runs_programs.is_empty() || !rep.flags.is_empty()) && !file.trusted;
                rep.in_terminal = !rep.needs_trust && self.terminal_safe(fi, file);
            }
            updates.push((file.src_idx, file.file_idx, rep));
        }
        for (si, fidx, rep) in updates {
            if let Some(slot) = self.sources.get_mut(si).and_then(|s| s.files.get_mut(fidx)) {
                *slot = rep;
            }
        }
    }

    /// May this extra file join the terminal `KUBECONFIG`? (trust checked by the caller)
    fn terminal_safe(&self, fi: usize, file: &ParsedFile) -> bool {
        let own_unavailable = self
            .owners
            .iter()
            .zip(&self.context_meta)
            .any(|(o, m)| o.file == fi && m.unavailable.is_some());
        if own_unavailable {
            return false;
        }
        let user_refused = file
            .kc
            .auth_infos
            .iter()
            .any(|u| file_refusal(file, None, Some(u)).is_some());
        let cluster_refused = file
            .kc
            .clusters
            .iter()
            .any(|c| file_refusal(file, Some(c), None).is_some());
        if user_refused || cluster_refused {
            return false;
        }
        // kubectl merges first-wins: a name defined or referenced earlier
        // would make this file supply credentials to someone else's context.
        let earlier = self.parsed.iter().take(fi);
        let clash = earlier.into_iter().any(|e| {
            file.kc.clusters.iter().any(|c| {
                find_cluster(&e.kc, &c.name).is_some()
                    || e.kc
                        .contexts
                        .iter()
                        .any(|x| x.context.as_ref().is_some_and(|x| x.cluster == c.name))
            }) || file.kc.auth_infos.iter().any(|u| {
                find_user(&e.kc, &u.name).is_some()
                    || e.kc.contexts.iter().any(|x| {
                        x.context
                            .as_ref()
                            .is_some_and(|x| x.user.as_deref() == Some(u.name.as_str()))
                    })
            })
        });
        !clash
    }

    /// A single-context config for `context` (or the current context), or why not.
    ///
    /// # Errors
    /// [`ConnectBlock`] when the context is unknown, unavailable or needs trust.
    pub fn connectable(&self, context: Option<&str>) -> Result<Kubeconfig, ConnectBlock> {
        let name = match context {
            Some(n) => n,
            None => self
                .contexts
                .iter()
                .find(|c| c.current)
                .map(|c| c.name.as_str())
                .ok_or(ConnectBlock::NoCurrentContext)?,
        };
        let i = self
            .contexts
            .iter()
            .position(|c| c.name == name)
            .ok_or(ConnectBlock::UnknownContext)?;
        let meta = self.context_meta.get(i).ok_or(ConnectBlock::UnknownContext)?;
        if let Some(r) = meta.unavailable {
            return Err(ConnectBlock::Unavailable(r));
        }
        if meta.needs_trust {
            return Err(ConnectBlock::NeedsTrust);
        }
        let owner = self.owners.get(i).ok_or(ConnectBlock::UnknownContext)?;
        let file = self.parsed.get(owner.file).ok_or(ConnectBlock::UnknownContext)?;
        let nc = file
            .kc
            .contexts
            .iter()
            .find(|c| c.name == name)
            .ok_or(ConnectBlock::UnknownContext)?;
        let (cluster_name, user_name) = match &nc.context {
            Some(c) => (c.cluster.as_str(), c.user.as_deref()),
            None => ("", None),
        };
        let (cluster, user) = match file.origin {
            SourceOrigin::Base => (
                self.base_cluster(cluster_name),
                user_name.and_then(|u| self.base_user(u)),
            ),
            SourceOrigin::Extra => (
                find_cluster(&file.kc, cluster_name),
                user_name.and_then(|u| find_user(&file.kc, u)),
            ),
        };
        Ok(Kubeconfig {
            clusters: cluster.cloned().into_iter().collect(),
            auth_infos: user.cloned().into_iter().collect(),
            contexts: vec![nc.clone()],
            current_context: Some(name.to_owned()),
            kind: Some("Config".to_owned()),
            api_version: Some("v1".to_owned()),
            ..Kubeconfig::default()
        })
    }

    /// `(context name, kubeconfig cluster name)` of every listed context, base
    /// and extra sources alike, in list order (first wins, like
    /// [`Self::connectable`]); an empty cluster name is `None`. The safe-cluster
    /// index reads cluster names from here so auto-detection covers every
    /// source the app connects with.
    #[must_use]
    pub fn context_clusters(&self) -> Vec<(String, Option<String>)> {
        self.contexts
            .iter()
            .map(|c| (c.name.clone(), Some(c.cluster.clone()).filter(|s| !s.is_empty())))
            .collect()
    }

    /// Kubeconfig cluster name of `context`: `None` when the context is not
    /// listed (callers fail closed), `Some(None)` when it is listed without a
    /// cluster name.
    #[must_use]
    pub fn kube_cluster_for(&self, context: &str) -> Option<Option<String>> {
        self.contexts
            .iter()
            .find(|c| c.name == context)
            .map(|c| Some(c.cluster.clone()).filter(|s| !s.is_empty()))
    }

    fn extra_files(&self, terminal_only: bool) -> Vec<PathBuf> {
        self.parsed
            .iter()
            .filter(|f| f.origin == SourceOrigin::Extra)
            .filter(|f| {
                !terminal_only
                    || self
                        .sources
                        .get(f.src_idx)
                        .and_then(|s| s.files.get(f.file_idx))
                        .is_some_and(|r| r.in_terminal)
            })
            .map(|f| f.path.clone())
            .collect()
    }

    /// Ok files of extra sources, in merge order.
    #[must_use]
    pub fn readable_extra_files(&self) -> Vec<PathBuf> {
        self.extra_files(false)
    }

    /// The subset allowed in the terminal `KUBECONFIG` (§3.5).
    #[must_use]
    pub fn terminal_extra_files(&self) -> Vec<PathBuf> {
        self.extra_files(true)
    }

    /// Trust keys of the files of the extra source `kind` + `path` (C4).
    #[must_use]
    pub fn trust_keys_for(&self, kind: SourceKind, path: &Path) -> Vec<String> {
        let shown = path.display().to_string();
        self.sources
            .iter()
            .filter(|s| s.origin == SourceOrigin::Extra && s.kind == kind && s.path == shown)
            .flat_map(|s| s.files.iter().filter_map(|f| f.trust_key.clone()))
            .collect()
    }
}

// ---------------------------------------------------------------------------
// Add / trust / detail commands
// ---------------------------------------------------------------------------

fn validation(text: &'static str) -> K8xError {
    K8xError::IpcValidation(text.to_owned())
}

/// Static add-time error for a source status; `None` for `Ok`.
#[must_use]
pub fn add_error_for(status: SourceStatus) -> Option<K8xError> {
    let text = match status {
        SourceStatus::Ok => return None,
        SourceStatus::Missing => "Not found. Check the path.",
        SourceStatus::NotRegularFile => "Not a regular file. Choose a kubeconfig file.",
        SourceStatus::NotADirectory => "Not a folder. Add it as a file instead.",
        SourceStatus::TooLarge => "File is larger than 1 MiB.",
        SourceStatus::Unreadable => "Cannot be read. Check the permissions.",
        SourceStatus::Invalid => "Not a valid kubeconfig file.",
        SourceStatus::NotAllowed => "Use an absolute local path outside credential folders.",
        SourceStatus::OverLimit => "Skipped: too many files or too slow. Remove a source.",
    };
    Some(validation(text))
}

fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Re-read `path` and check it still hashes to `expected`: (canonical, bytes).
fn verified_bytes(path: &Path, expected: &str) -> Result<(PathBuf, Vec<u8>), K8xError> {
    if !is_sha256_hex(expected) {
        return Err(validation("Not a valid file digest."));
    }
    if !path_ok(path) {
        return Err(validation(
            "Use an absolute local path outside credential folders.",
        ));
    }
    let canon = fs::canonicalize(path).map_err(|_| validation("Not found. Check the path."))?;
    if !path_ok(&canon) {
        return Err(validation(
            "Use an absolute local path outside credential folders.",
        ));
    }
    let mut budget = Budget::new(&LoadLimits::default());
    let bytes = read_file_capped(&canon, &mut budget, None).map_err(|st| {
        add_error_for(st).unwrap_or_else(|| validation("Cannot be read. Check the permissions."))
    })?;
    if sha256_hex(&bytes) != expected {
        return Err(validation("The file changed. Review it again."));
    }
    Ok((canon, bytes))
}

/// Core of the trust command: the file still has the bytes the user saw.
///
/// # Errors
/// [`K8xError::IpcValidation`] with static text (never the path or hash).
pub fn trust_candidate(path: &Path, expected_sha256: &str) -> Result<TrustedFile, K8xError> {
    let (canon, _) = verified_bytes(path, expected_sha256)?;
    Ok(TrustedFile {
        path: canon,
        sha256: expected_sha256.to_owned(),
    })
}

fn invisible(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{00AD}'
                | '\u{061C}'
                | '\u{180E}'
                | '\u{200B}'..='\u{200F}'
                | '\u{2028}'..='\u{202E}'
                | '\u{2060}'..='\u{206F}'
                | '\u{FEFF}'
                | '\u{E0000}'..='\u{E007F}'
        )
}

/// Strip control / bidi / zero-width chars and cap; `true` = something removed.
fn sanitize(s: &str) -> (String, bool) {
    let mut out = String::new();
    let mut changed = false;
    let mut n = 0;
    for c in s.chars() {
        if invisible(c) {
            changed = true;
            continue;
        }
        if n >= PROGRAM_DETAIL_MAX_CHARS {
            changed = true;
            break;
        }
        out.push(c);
        n += 1;
    }
    (out, changed)
}

fn detail(path: &str, args: &[&str]) -> ProgramDetail {
    let (clean_path, mut truncated) = sanitize(path);
    let mut out_args = Vec::new();
    for (i, a) in args.iter().enumerate() {
        if i >= PROGRAM_DETAIL_MAX_ARGS {
            truncated = true;
            break;
        }
        let (clean, cut) = sanitize(a);
        truncated |= cut;
        out_args.push(clean);
    }
    ProgramDetail {
        name: basename(&clean_path),
        path: clean_path,
        args: out_args,
        truncated,
    }
}

/// Full program paths and arguments of a file, for its owner, bound to the
/// digest shown (OQ-13). Never env names or values.
///
/// # Errors
/// [`K8xError::IpcValidation`] with static text (never the path or content).
pub fn program_detail(path: &Path, expected_sha256: &str) -> Result<ProgramDetails, K8xError> {
    let (_, bytes) = verified_bytes(path, expected_sha256)?;
    let kc = parse(&bytes).ok_or_else(|| validation("Not a valid kubeconfig file."))?;
    let mut programs: Vec<ProgramDetail> = Vec::new();
    for u in &kc.auth_infos {
        let Some(a) = u.auth_info.as_ref() else {
            continue;
        };
        if let Some(exec) = &a.exec
            && let Some(cmd) = exec.command.as_deref()
        {
            let args: Vec<&str> = exec.args.iter().flatten().map(String::as_str).collect();
            programs.push(detail(cmd, &args));
        }
        if let Some(cmd) = gcp_cmd_path(a) {
            let args: Vec<&str> = a
                .auth_provider
                .as_ref()
                .and_then(|p| p.config.get("cmd-args"))
                .map(|s| s.trim().split(' ').collect())
                .unwrap_or_default();
            programs.push(detail(cmd, &args));
        }
    }
    programs.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.path.cmp(&b.path)));
    programs.dedup();
    let truncated = programs.len() > PROGRAM_DETAIL_MAX_PROGRAMS;
    programs.truncate(PROGRAM_DETAIL_MAX_PROGRAMS);
    Ok(ProgramDetails {
        digest: expected_sha256.to_owned(),
        programs,
        truncated,
    })
}

// ---------------------------------------------------------------------------
// Terminal KUBECONFIG
// ---------------------------------------------------------------------------

#[cfg(unix)]
fn split_os(value: &OsStr, sep: char) -> Vec<OsString> {
    use std::os::unix::ffi::OsStrExt;
    let mut buf = [0u8; 4];
    let sep = sep.encode_utf8(&mut buf).as_bytes();
    let bytes = value.as_bytes();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        if bytes.get(i..).is_some_and(|r| r.starts_with(sep)) {
            out.push(OsStr::from_bytes(bytes.get(start..i).unwrap_or_default()).to_os_string());
            i += sep.len();
            start = i;
        } else {
            i += 1;
        }
    }
    out.push(OsStr::from_bytes(bytes.get(start..).unwrap_or_default()).to_os_string());
    out
}

#[cfg(windows)]
fn split_os(value: &OsStr, sep: char) -> Vec<OsString> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    let mut buf = [0u16; 2];
    let sep: &[u16] = sep.encode_utf16(&mut buf);
    let wide: Vec<u16> = value.encode_wide().collect();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < wide.len() {
        if wide.get(i..).is_some_and(|r| r.starts_with(sep)) {
            out.push(OsString::from_wide(wide.get(start..i).unwrap_or_default()));
            i += sep.len();
            start = i;
        } else {
            i += 1;
        }
    }
    out.push(OsString::from_wide(wide.get(start..).unwrap_or_default()));
    out
}

#[cfg(unix)]
fn contains_sep(value: &OsStr, sep: char) -> bool {
    split_os(value, sep).len() > 1
}

#[cfg(windows)]
fn contains_sep(value: &OsStr, sep: char) -> bool {
    split_os(value, sep).len() > 1
}

/// The base kubeconfig paths: `KUBECONFIG` split on `sep` (empties dropped,
/// de-duplicated in order), else the default path when given.
#[must_use]
pub fn base_paths(env: Option<&OsStr>, default: Option<&Path>, sep: char) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    if let Some(v) = env {
        for part in split_os(v, sep) {
            if part.is_empty() {
                continue;
            }
            let p = PathBuf::from(part);
            if !out.contains(&p) {
                out.push(p);
            }
        }
    }
    if out.is_empty()
        && let Some(d) = default
    {
        out.push(d.to_path_buf());
    }
    out
}

/// [`terminal_kubeconfig_value`] with [`TERMINAL_KUBECONFIG_MAX_BYTES`].
///
/// # Errors
/// [`K8xError::IpcValidation`] (static) when a path contains `sep`.
pub fn terminal_kubeconfig_list(
    env: Option<&OsStr>,
    default: Option<&Path>,
    extra_files: &[PathBuf],
    sep: char,
) -> Result<Option<OsString>, K8xError> {
    terminal_kubeconfig_value(env, default, extra_files, sep, TERMINAL_KUBECONFIG_MAX_BYTES).map(|t| t.value)
}

/// Base paths, then the extra files that fit in `max_bytes` (dropped whole,
/// never cut; the base list is never dropped).
///
/// # Errors
/// [`K8xError::IpcValidation`] (static) when any path contains `sep`.
pub fn terminal_kubeconfig_value(
    env: Option<&OsStr>,
    default: Option<&Path>,
    extra_files: &[PathBuf],
    sep: char,
    max_bytes: usize,
) -> Result<TerminalKubeconfig, K8xError> {
    let sep_err =
        || validation("A kubeconfig path contains the list separator. Rename it to use it in the terminal.");
    let base = base_paths(env, default, sep);
    if default.is_some_and(|d| contains_sep(d.as_os_str(), sep))
        || base
            .iter()
            .chain(extra_files)
            .any(|p| contains_sep(p.as_os_str(), sep))
    {
        return Err(sep_err());
    }
    let mut sep_buf = [0u8; 4];
    let sep_os = OsStr::new(sep.encode_utf8(&mut sep_buf));
    let mut value = OsString::new();
    let mut listed: Vec<&Path> = Vec::new();
    for p in &base {
        if !value.is_empty() {
            value.push(sep_os);
        }
        value.push(p.as_os_str());
        listed.push(p);
    }
    let mut dropped = 0;
    let mut full = false;
    for p in extra_files {
        if listed.contains(&p.as_path()) {
            continue;
        }
        let add = p.as_os_str().len() + if value.is_empty() { 0 } else { sep_os.len() };
        if full || value.len().saturating_add(add) > max_bytes {
            full = true;
            dropped += 1;
            continue;
        }
        if !value.is_empty() {
            value.push(sep_os);
        }
        value.push(p.as_os_str());
        listed.push(p);
    }
    Ok(TerminalKubeconfig {
        value: if value.is_empty() { None } else { Some(value) },
        dropped_extra: dropped,
    })
}

// ---------------------------------------------------------------------------
// Paste import (slice 36-4, design §5, DECISIONS #56)
// ---------------------------------------------------------------------------

/// Longest accepted file name of a pasted kubeconfig, in characters.
pub const PASTE_NAME_MAX_CHARS: usize = 64;

/// Windows reserved device names (refused on every OS, with any extension).
const RESERVED_DEVICE_NAMES: [&str; 24] = [
    "CON", "PRN", "AUX", "NUL", "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

const PASTE_BAD_NAME: &str =
    "Use a file name of letters, digits, '-', '_' or '.', ending in .yaml or .yml (at most 64 characters).";
const PASTE_TOO_LARGE: &str = "The pasted text is larger than 1 MiB.";
const PASTE_INVALID: &str = "The pasted text is not a valid kubeconfig.";
const PASTE_NO_CONTEXTS: &str = "The pasted kubeconfig has no contexts.";
const PASTE_NO_BASE: &str = "The per-user app data folder is not available.";
const PASTE_FOLDER: &str =
    "Cannot use the k8x kubeconfigs folder. Check that it is a plain folder only you can write.";
const PASTE_EXISTS: &str = "A file with that name already exists. Choose another name.";
const PASTE_WRITE: &str = "Cannot write the file. Check the free space and permissions.";

/// A kubeconfig created from pasted text.
#[derive(Debug, Clone)]
pub struct PastedKubeconfig {
    /// The new file: `paste_dir(local_app_data)` joined with the chosen name.
    pub path: PathBuf,
    /// The contexts of the pasted text (`source: None`).
    pub contexts: Vec<ContextInfo>,
}

/// `<local app data>/k8x/kubeconfigs` (never Roaming, never user-chosen).
#[must_use]
pub fn paste_dir(local_app_data: &Path) -> PathBuf {
    local_app_data.join("k8x").join("kubeconfigs")
}

/// The file name rule of a pasted kubeconfig (pure; design §5.1): one path
/// component of ASCII letters, digits, `-`, `_` and `.`; no leading or
/// trailing dot, no `..`; ends with `.yaml` or `.yml` (any case) after a
/// non-empty stem; at most [`PASTE_NAME_MAX_CHARS`]; not a Windows reserved
/// device name (with or without extension).
///
/// # Errors
/// [`K8xError::IpcValidation`] with static text (never the name).
pub fn validate_paste_name(name: &str) -> Result<(), K8xError> {
    let bad = || validation(PASTE_BAD_NAME);
    if name.is_empty() || name.len() > PASTE_NAME_MAX_CHARS {
        return Err(bad());
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err(bad());
    }
    if name.starts_with('.') || name.ends_with('.') || name.contains("..") {
        return Err(bad());
    }
    let lower = name.to_ascii_lowercase();
    let stem_len = if lower.ends_with(".yaml") {
        name.len() - ".yaml".len()
    } else if lower.ends_with(".yml") {
        name.len() - ".yml".len()
    } else {
        return Err(bad());
    };
    if stem_len == 0 {
        return Err(bad());
    }
    let device = name.split('.').next().unwrap_or(name);
    if RESERVED_DEVICE_NAMES
        .iter()
        .any(|r| device.eq_ignore_ascii_case(r))
    {
        return Err(bad());
    }
    Ok(())
}

/// Create (or verify) one folder of the paste chain without following a link:
/// non-recursive, 0700 on unix. The result must be a plain directory; on unix
/// it must also have the owner of `base` and must not be writable by group or
/// others (`private`: not accessible to them at all).
fn ensure_paste_folder(path: &Path, base: &Metadata, private: bool) -> Result<(), K8xError> {
    let folder = || validation(PASTE_FOLDER);
    match fs::symlink_metadata(path) {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let mut builder = fs::DirBuilder::new();
            builder.recursive(false);
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            match builder.create(path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(_) => return Err(folder()),
            }
        }
        Err(_) => return Err(folder()),
    }
    let md = fs::symlink_metadata(path).map_err(|_| folder())?;
    if is_link_like(&md) || !md.is_dir() {
        return Err(folder());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let deny = if private { 0o077 } else { 0o022 };
        if md.uid() != base.uid() || md.permissions().mode() & deny != 0 {
            return Err(folder());
        }
    }
    #[cfg(not(unix))]
    let _ = (base, private);
    Ok(())
}

/// Validate pasted kubeconfig text and store it, byte for byte, as ONE new
/// owner-only file `paste_dir(local_app_data)/file_name` (design §5,
/// DECISIONS #56). Order: size cap, name rule, `local_app_data` (absolute,
/// a drive-letter path on Windows, outside credential folders, existing,
/// not group/world-writable on unix),
/// budgeted parse with at least one context; only then are `k8x` and
/// `kubeconfigs` created (one level at a time, links refused) and the file
/// created with `create_new` (never overwrites, never follows a link). A
/// failed write removes the half-written file. Nothing is logged; errors
/// never carry the text, the name or a path.
///
/// # Errors
/// [`K8xError::IpcValidation`] with static text.
pub fn create_pasted_kubeconfig(
    local_app_data: &Path,
    file_name: &str,
    text: &str,
) -> Result<PastedKubeconfig, K8xError> {
    if u64::try_from(text.len()).map_or(true, |n| n > SOURCE_FILE_MAX_BYTES) {
        return Err(validation(PASTE_TOO_LARGE));
    }
    validate_paste_name(file_name)?;
    let dir = paste_dir(local_app_data);
    let target = dir.join(file_name);
    // Lexical, before any file-system call: absolute, drive-letter only on
    // Windows (no UNC / device), no credential folder, no control chars.
    if !local_app_data.is_absolute() || !path_ok(&target) {
        return Err(validation(PASTE_NO_BASE));
    }
    let base = match fs::metadata(local_app_data) {
        Ok(md) if md.is_dir() => md,
        _ => return Err(validation(PASTE_NO_BASE)),
    };
    // Unix (security-review-36-4 R1): a base writable by group or others
    // could have `k8x` swapped under us; refuse it before creating anything.
    // `metadata` follows a symlinked base (a link itself is always 0777);
    // the owner is not checked (normal `~/.local/share` setups vary).
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if base.permissions().mode() & 0o022 != 0 {
            return Err(validation(PASTE_NO_BASE));
        }
    }
    let kc = parse(text.as_bytes()).ok_or_else(|| validation(PASTE_INVALID))?;
    let contexts = super::context_infos(&kc);
    if contexts.is_empty() {
        return Err(validation(PASTE_NO_CONTEXTS));
    }

    ensure_paste_folder(&local_app_data.join("k8x"), &base, false)?;
    ensure_paste_folder(&dir, &base, true)?;

    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = match opts.open(&target) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err(validation(PASTE_EXISTS)),
        Err(_) => return Err(validation(PASTE_WRITE)),
    };
    // From here on the file is ours: any failure removes it (the handle is
    // closed first, so the removal also works on Windows).
    let written = file
        .write_all(text.as_bytes())
        .and_then(|()| file.flush())
        .and_then(|()| file.sync_all());
    drop(file);
    if written.is_err() {
        let _ = fs::remove_file(&target);
        return Err(validation(PASTE_WRITE));
    }
    Ok(PastedKubeconfig {
        path: target,
        contexts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kc(text: &str) -> Kubeconfig {
        parse(text.as_bytes()).unwrap_or_default()
    }

    #[test]
    fn hyphenated_token_file_is_not_a_reference_field() {
        let k = kc("users:\n  - name: u\n    user:\n      token-file: x\n");
        let a = k.auth_infos.first().and_then(|u| u.auth_info.as_ref());
        assert!(a.is_some_and(|a| a.token_file.is_none() && a.other.contains_key("token-file")));
    }

    #[test]
    fn token_file_outside_the_directory_is_refused() {
        let dir = std::env::temp_dir();
        let Ok(canon) = fs::canonicalize(&dir) else {
            return;
        };
        let inner = canon.join("k8x-cs36-unit-missing-dir");
        let k = kc("users:\n  - name: u\n    user:\n      tokenFile: x\n");
        let mut k2 = k.clone();
        remap(&mut k2, &dir.join("elsewhere"), false);
        let a = k2.auth_infos.first().and_then(|u| u.auth_info.as_ref());
        assert_eq!(
            refusal(Some(&inner), None, a),
            Some(UnavailableReason::FileReferenceNotAllowed)
        );
    }

    #[test]
    fn env_value_rejects_paths_and_urls() {
        for bad in ["/x", "~/x", "./x", "a\\b", "C:x", "https://x"] {
            assert!(!env_value_ok(bad), "{bad}");
        }
        assert!(env_value_ok("prod"));
    }

    #[test]
    fn base64_matches_rfc4648_vectors() {
        for (raw, enc) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64_standard(raw.as_bytes()), enc, "{raw}");
        }
        assert_eq!(base64_standard(&[0xfb, 0xff]), "+/8=");
    }

    #[test]
    fn invisible_covers_format_and_tag_chars() {
        for c in [
            '\u{00AD}',
            '\u{061C}',
            '\u{2028}',
            '\u{2062}',
            '\u{E0041}',
            '\u{202E}',
        ] {
            assert!(invisible(c), "{c:?}");
        }
        assert!(!invisible('a'));
        assert_eq!(basename("/x/k\u{200B}ube\u{E0041}ctl"), "kubectl");
    }

    #[test]
    fn utf16_bom_is_decoded() {
        let mut b = vec![0xFF, 0xFE];
        for u in "kind: Config\n".encode_utf16() {
            b.extend_from_slice(&u.to_le_bytes());
        }
        assert_eq!(decode(&b).as_deref(), Some("kind: Config\n"));
        assert_eq!(decode(&[0xFF, 0xFE, 0x41]), None);
    }

    // 36-1c (security-review-36-1b.md N2, N6): additions only.

    /// N2: many references to one file cost one read of the reference budget.
    #[test]
    fn n2_many_references_to_one_file_cost_one_read() {
        let dir = std::env::temp_dir().join(format!("k8x-cs36-unit-n2-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(
            fs::create_dir_all(&dir).is_ok() && fs::write(dir.join("ca.crt"), "CA").is_ok(),
            "test-only: scratch setup"
        );
        let canon_dir = fs::canonicalize(&dir);
        assert!(canon_dir.is_ok(), "test-only: canonicalize");
        let canon_dir = canon_dir.unwrap_or_default();
        let ca = dir.join("ca.crt");
        let mut text = String::from(
            "clusters:
",
        );
        for i in 0..(REFERENCE_MAX_FILES + 8) {
            text.push_str(&format!(
                "  - name: c{i}
    cluster:
      server: https://c.example.com
      certificate-authority: '{}'
",
                ca.display()
            ));
        }
        text.push_str(
            "users:
",
        );
        for i in 0..8 {
            text.push_str(&format!(
                "  - name: u{i}
    user:
      client-certificate: '{0}'
      client-key: '{0}'
",
                ca.display()
            ));
        }
        let mut k = kc(&text);
        assert_eq!(k.clusters.len(), REFERENCE_MAX_FILES + 8);
        let mut pinner = RefPinner::new(Instant::now(), LOAD_TIMEOUT);
        let unpinned = pin_references(&mut k, Some(&canon_dir), &mut pinner);
        assert!(unpinned.clusters.is_empty() && unpinned.users.is_empty());
        assert_eq!(pinner.budget.files, 1, "one read for every reference");
        assert_eq!(pinner.budget.bytes, 2);
        assert!(k.clusters.iter().all(|c| {
            c.cluster
                .as_ref()
                .and_then(|c| c.certificate_authority_data.as_deref())
                == Some("Q0E=")
        }));
        let _ = fs::remove_dir_all(&dir);
    }

    /// N6: opening a FIFO that has no writer returns at once (`O_NONBLOCK`).
    #[cfg(unix)]
    #[test]
    fn n6_open_for_read_of_a_fifo_without_a_writer_returns_promptly() {
        let dir = std::env::temp_dir().join(format!("k8x-cs36-unit-n6-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(fs::create_dir_all(&dir).is_ok(), "test-only: scratch setup");
        let fifo = dir.join("pipe");
        let made = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .is_ok_and(|st| st.success());
        assert!(
            made,
            "mkfifo must exist on unix CI: this test must never pass vacuously"
        );
        let (tx, rx) = std::sync::mpsc::channel();
        let path = fifo.clone();
        std::thread::spawn(move || {
            let _ = tx.send(open_for_read(&path).is_ok());
        });
        let opened = rx.recv_timeout(Duration::from_secs(10));
        assert_eq!(
            opened,
            Ok(true),
            "a FIFO without a writer must open without blocking"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    // 36-1d (security-review-36-1c.md P1, P2): additions only.

    /// Scratch directory with `name` written in it; returns (dir, canonical dir).
    fn p_scratch(tag: &str, name: &str, body: &[u8]) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("k8x-cs36-unit-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(
            fs::create_dir_all(&dir).is_ok() && fs::write(dir.join(name), body).is_ok(),
            "test-only: scratch setup"
        );
        let canon_dir = fs::canonicalize(&dir);
        assert!(canon_dir.is_ok(), "test-only: canonicalize");
        (dir, canon_dir.unwrap_or_default())
    }

    fn extra_file(canon_dir: &Path, kc: Kubeconfig, unpinned: Unpinned) -> ParsedFile {
        ParsedFile {
            origin: SourceOrigin::Extra,
            path: canon_dir.join("f.yaml"),
            display: String::new(),
            canon_dir: Some(canon_dir.to_path_buf()),
            kc,
            unpinned,
            trusted: false,
            src_idx: 0,
            file_idx: 0,
        }
    }

    /// P1: every inlined copy is charged, cache hits included: many references
    /// to one large file inline at most `REFERENCE_MAX_BYTES`, the rest fail
    /// closed; the file is still read once.
    #[test]
    fn p1_every_inlined_copy_is_charged_cache_hits_included() {
        const SIZE: u64 = 1_000_000;
        let body = vec![b'x'; usize::try_from(SIZE).unwrap_or(0)];
        let (dir, canon_dir) = p_scratch("p1", "ca.crt", &body);
        let ca = dir.join("ca.crt");
        let n = 64;
        let mut text = String::from("clusters:\n");
        for i in 0..n {
            text.push_str(&format!(
                "  - name: c{i}\n    cluster:\n      server: https://c.example.com\n      certificate-authority: '{}'\n",
                ca.display()
            ));
        }
        let mut k = kc(&text);
        assert_eq!(k.clusters.len(), n);
        let mut pinner = RefPinner::new(Instant::now(), LOAD_TIMEOUT);
        let unpinned = pin_references(&mut k, Some(&canon_dir), &mut pinner);
        let fits = usize::try_from(REFERENCE_MAX_BYTES / SIZE).unwrap_or(0);
        assert!(fits >= 1 && fits < n, "test-only: the cap must cut");
        let pinned = k
            .clusters
            .iter()
            .filter(|c| {
                c.cluster
                    .as_ref()
                    .is_some_and(|c| c.certificate_authority_data.is_some())
            })
            .count();
        assert_eq!(pinned, fits);
        assert_eq!(unpinned.clusters.len(), n - fits);
        assert!(pinner.inlined <= REFERENCE_MAX_BYTES);
        assert_eq!(pinner.inlined, SIZE * u64::try_from(fits).unwrap_or(0));
        assert_eq!(pinner.budget.files, 1, "still one read");
        assert_eq!(pinner.budget.bytes, SIZE);
        let _ = fs::remove_dir_all(&dir);
    }

    /// P1: the load clock is checked on cache hits too.
    #[test]
    fn p1_a_cache_hit_after_the_timeout_is_not_pinned() {
        let (dir, canon_dir) = p_scratch("p1-clock", "ca.crt", b"CA");
        let ca = canon_dir.join("ca.crt");
        let mut pinner = RefPinner::new(Instant::now(), LOAD_TIMEOUT);
        assert_eq!(pinner.pinned(&ca).as_deref(), Some("Q0E="));
        pinner.budget.limits.timeout = Duration::ZERO;
        assert_eq!(pinner.pinned(&ca), None, "cached, but the clock is spent");
        assert_eq!(pinner.budget.files, 1);
        assert_eq!(pinner.inlined, 2, "the refused copy is not charged");
        let _ = fs::remove_dir_all(&dir);
    }

    /// P2: containment is decided at load: a present CA / cert / key /
    /// `tokenFile` reference outside the directory goes into the unpinned set
    /// and is never read.
    #[test]
    fn p2_references_failing_containment_are_recorded_at_load() {
        let (dir, _) = p_scratch("p2-outside", "ca.crt", b"CA");
        let inner = dir.join("inner");
        assert!(fs::create_dir_all(&inner).is_ok(), "test-only: mkdir");
        let canon_inner = fs::canonicalize(&inner);
        assert!(canon_inner.is_ok(), "test-only: canonicalize");
        let canon_inner = canon_inner.unwrap_or_default();
        let ca = dir.join("ca.crt");
        let mut text = format!(
            "clusters:\n  - name: c\n    cluster:\n      server: https://c.example.com\n      certificate-authority: '{}'\nusers:\n",
            ca.display()
        );
        for field in ["client-certificate", "client-key", "tokenFile"] {
            text.push_str(&format!(
                "  - name: u-{field}\n    user:\n      {field}: '{}'\n",
                ca.display()
            ));
        }
        let mut k = kc(&text);
        let mut pinner = RefPinner::new(Instant::now(), LOAD_TIMEOUT);
        let unpinned = pin_references(&mut k, Some(&canon_inner), &mut pinner);
        assert!(unpinned.clusters.contains("c"));
        for field in ["client-certificate", "client-key", "tokenFile"] {
            assert!(unpinned.users.contains(&format!("u-{field}")), "{field}");
        }
        assert_eq!(pinner.budget.files, 0, "never read");
        let file = extra_file(&canon_inner, k, unpinned);
        for c in &file.kc.clusters {
            assert_eq!(
                file_refusal(&file, Some(c), None),
                Some(UnavailableReason::FileReferenceNotAllowed)
            );
        }
        for u in &file.kc.auth_infos {
            assert_eq!(
                file_refusal(&file, None, Some(u)),
                Some(UnavailableReason::FileReferenceNotAllowed),
                "{}",
                u.name
            );
        }
        let _ = fs::remove_dir_all(&dir);
    }

    /// P2 structural invariant: on an extra file a contained CA / client cert /
    /// client key path without `*-data` is refused even when it is not in the
    /// unpinned set and `refusal` would pass it; base files are exempt.
    #[test]
    fn p2_a_reference_path_without_data_on_an_extra_file_is_refused() {
        let (dir, canon_dir) = p_scratch("p2-invariant", "ca.crt", b"CA");
        let ca = canon_dir.join("ca.crt");
        let mut text = format!(
            "clusters:\n  - name: c\n    cluster:\n      server: https://c.example.com\n      certificate-authority: '{}'\nusers:\n",
            ca.display()
        );
        for field in ["client-certificate", "client-key"] {
            text.push_str(&format!(
                "  - name: u-{field}\n    user:\n      {field}: '{}'\n",
                ca.display()
            ));
        }
        let mut file = extra_file(&canon_dir, kc(&text), Unpinned::default());
        for c in &file.kc.clusters {
            assert_eq!(refusal(Some(&canon_dir), c.cluster.as_ref(), None), None);
            assert_eq!(
                file_refusal(&file, Some(c), None),
                Some(UnavailableReason::FileReferenceNotAllowed)
            );
        }
        for u in &file.kc.auth_infos {
            assert_eq!(refusal(Some(&canon_dir), None, u.auth_info.as_ref()), None);
            assert_eq!(
                file_refusal(&file, None, Some(u)),
                Some(UnavailableReason::FileReferenceNotAllowed),
                "{}",
                u.name
            );
        }
        file.origin = SourceOrigin::Base;
        for c in &file.kc.clusters {
            assert_eq!(file_refusal(&file, Some(c), None), None, "base exempt");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    /// P2: a reference through a directory that is a symlink out of the
    /// folder at load stays refused after the directory is swapped back for a
    /// real one (which `refusal` alone would now pass).
    #[cfg(unix)]
    #[test]
    fn p2_a_directory_swapped_back_after_load_stays_refused() {
        use std::os::unix::fs::symlink;
        let (root, _) = p_scratch("p2-flip", "marker", b"");
        let kc_dir = root.join("kc");
        let outside = root.join("outside");
        assert!(
            fs::create_dir_all(&kc_dir).is_ok()
                && fs::create_dir_all(&outside).is_ok()
                && fs::write(outside.join("ca.crt"), "CA").is_ok()
                && symlink(&outside, kc_dir.join("sub")).is_ok(),
            "test-only: scratch setup"
        );
        let canon_dir = fs::canonicalize(&kc_dir);
        assert!(canon_dir.is_ok(), "test-only: canonicalize");
        let canon_dir = canon_dir.unwrap_or_default();
        let ca = kc_dir.join("sub").join("ca.crt");
        let mut k = kc(&format!(
            "clusters:\n  - name: c\n    cluster:\n      server: https://c.example.com\n      certificate-authority: '{}'\n",
            ca.display()
        ));
        let mut pinner = RefPinner::new(Instant::now(), LOAD_TIMEOUT);
        let unpinned = pin_references(&mut k, Some(&canon_dir), &mut pinner);
        assert!(unpinned.clusters.contains("c"), "refused at load");
        assert_eq!(pinner.budget.files, 0, "never read");
        assert!(
            fs::remove_file(kc_dir.join("sub")).is_ok()
                && fs::create_dir_all(kc_dir.join("sub")).is_ok()
                && fs::write(&ca, "CA").is_ok(),
            "test-only: swap the directory back"
        );
        let file = extra_file(&canon_dir, k, unpinned);
        let c = file.kc.clusters.first();
        assert_eq!(
            refusal(Some(&canon_dir), c.and_then(|c| c.cluster.as_ref()), None),
            None,
            "contained now"
        );
        assert_eq!(
            file_refusal(&file, c, None),
            Some(UnavailableReason::FileReferenceNotAllowed),
            "decided at load"
        );
        let _ = fs::remove_dir_all(&root);
    }
}
