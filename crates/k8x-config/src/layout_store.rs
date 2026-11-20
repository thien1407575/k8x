//! CS-31a: the `layout.json` byte store (Zone A; `openspec/changes/cs-31-layout`
//! design §3, security-design-review conditions 3–4).
//!
//! The store knows nothing about the layout schema: it moves opaque bytes
//! between memory and one fixed file, `<settings dir>/layout.json`. Schema,
//! size-cap verdicts and corruption handling live in `k8x_core::layout`.
//!
//! Guarantees:
//! - the only file name is [`LAYOUT_FILE_NAME`]; no API takes a key or name,
//!   and the temp-file name depends only on the constant, pid and clock;
//! - reads never follow a link / junction, refuse an untrusted (link-like,
//!   non-directory, other-writable) directory or file, and are bounded to
//!   `MAX_LAYOUT_FILE_BYTES + 1` bytes so an oversized file reaches core as
//!   `TooLarge`;
//! - writes refuse more than `MAX_LAYOUT_FILE_BYTES` before touching disk,
//!   apply the same trust checks, write a `create_new` owner-only temp file in
//!   the same directory, fsync, and rename it over `layout.json`. An existing
//!   corrupt or oversized `layout.json` is replaceable (the `layout_reset`
//!   path, review LOW-1);
//! - errors carry static messages only — never the directory path or content.
//!
//! The file-system helpers below mirror the private ones in `settings.rs`
//! (CS-07, frozen) on purpose: that module is not edited by this change.

use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, Prefix};
use std::time::{SystemTime, UNIX_EPOCH};

use k8x_core::layout::MAX_LAYOUT_FILE_BYTES;

use crate::error::ConfigError;

/// The only file this store ever reads or writes, inside the settings dir.
pub const LAYOUT_FILE_NAME: &str = "layout.json";

/// Windows `FILE_ATTRIBUTE_REPARSE_POINT`.
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
/// Windows `FILE_FLAG_OPEN_REPARSE_POINT`.
#[cfg(windows)]
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
/// Directory names the store must never live in (same list as settings).
const CREDENTIAL_DIRS: [&str; 4] = [".kube", ".ssh", ".aws", ".gnupg"];

/// Read `<dir>/layout.json`.
///
/// Returns `Ok(None)` when the directory or the file does not exist. Returns at
/// most `MAX_LAYOUT_FILE_BYTES + 1` bytes (an oversized file is not an error
/// here; core reports it as `TooLarge`). Never creates anything.
///
/// # Errors
/// [`ConfigError::NotWritable`] when the directory or file is untrusted (link,
/// junction, not a directory / regular file, writable by others, not a local
/// absolute path); [`ConfigError::Io`] when the read itself fails.
pub fn read_layout_bytes(dir: &Path) -> Result<Option<Vec<u8>>, ConfigError> {
    check_dir_path(dir)?;
    match fs::symlink_metadata(dir) {
        Ok(md) if trusted_dir(&md) => {}
        Ok(_) => return Err(untrusted()),
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(untrusted()),
    }
    let path = dir.join(LAYOUT_FILE_NAME);
    let path_md = match fs::symlink_metadata(&path) {
        Ok(md) if trusted_file(&md) => md,
        Ok(_) => return Err(untrusted()),
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(untrusted()),
    };
    let file = match open_read(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(untrusted()),
    };
    // Re-check on the handle actually read: a link / reparse point, or (Unix)
    // a different file than the one inspected, means a swap.
    match file.metadata() {
        Ok(md) if trusted_file(&md) && same_file(&path_md, &md) => {}
        _ => return Err(untrusted()),
    }
    let limit = u64::try_from(MAX_LAYOUT_FILE_BYTES)
        .unwrap_or(u64::MAX)
        .saturating_add(1);
    let mut buf = Vec::new();
    file.take(limit)
        .read_to_end(&mut buf)
        .map_err(|_| io_err("read layout"))?;
    Ok(Some(buf))
}

/// Atomically replace `<dir>/layout.json` with `bytes`, creating `dir`
/// (owner-only on Unix) when missing.
///
/// # Errors
/// - [`ConfigError::Unsupported`] when `bytes` exceeds `MAX_LAYOUT_FILE_BYTES`
///   (nothing is touched);
/// - [`ConfigError::NotWritable`] when the directory or an existing
///   `layout.json` is untrusted;
/// - [`ConfigError::Io`] when a file-system step fails (the temp file never
///   survives an error).
pub fn write_layout_bytes(dir: &Path, bytes: &[u8]) -> Result<(), ConfigError> {
    if bytes.len() > MAX_LAYOUT_FILE_BYTES {
        return Err(ConfigError::Unsupported {
            message: "layout exceeds the size cap".to_owned(),
        });
    }
    check_dir_path(dir)?;
    match fs::symlink_metadata(dir) {
        Ok(md) if trusted_dir(&md) => {}
        Ok(_) => return Err(untrusted()),
        Err(e) if e.kind() == ErrorKind::NotFound => {
            make_dir(dir).map_err(|_| io_err("create layout directory"))?;
            match fs::symlink_metadata(dir) {
                Ok(md) if trusted_dir(&md) => {}
                _ => return Err(untrusted()),
            }
        }
        Err(_) => return Err(untrusted()),
    }
    let path = dir.join(LAYOUT_FILE_NAME);
    // An existing file must be a trusted regular file; its content (corrupt,
    // oversized) is irrelevant - replacing it is the reset path.
    match fs::symlink_metadata(&path) {
        Ok(md) if trusted_file(&md) => {}
        Ok(_) => return Err(untrusted()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(_) => return Err(untrusted()),
    }
    let tmp_name = format!("{LAYOUT_FILE_NAME}.tmp-{}-{}", std::process::id(), nanos());
    let tmp = dir.join(&tmp_name);
    let result = (|| {
        let mut f = open_new(&tmp).map_err(|_| io_err("create temporary layout file"))?;
        f.write_all(bytes)
            .map_err(|_| io_err("write temporary layout file"))?;
        f.sync_all().map_err(|_| io_err("sync temporary layout file"))?;
        drop(f);
        fs::rename(&tmp, &path).map_err(|_| io_err("replace layout"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
        return result;
    }
    #[cfg(unix)]
    {
        if let Ok(d) = File::open(dir) {
            let _ = d.sync_all();
        }
    }
    Ok(())
}

fn untrusted() -> ConfigError {
    ConfigError::NotWritable {
        message: "layout file or directory is a link, not a regular file or directory, or writable by others"
            .to_owned(),
    }
}

/// Static operation name; the reported path is the bare file name, never the
/// directory (the user's home path).
fn io_err(what: &'static str) -> ConfigError {
    ConfigError::Io {
        path: LAYOUT_FILE_NAME.to_owned(),
        what: what.to_owned(),
    }
}

/// Lexical checks before any file-system access: absolute, local drive on
/// Windows (no UNC / device path), no credential-directory component.
fn check_dir_path(path: &Path) -> Result<(), ConfigError> {
    let local = !cfg!(windows) || is_local_drive_path(path);
    if !path.is_absolute() || !local || has_credential_component(path) {
        return Err(ConfigError::NotWritable {
            message: "layout directory must be an absolute local path outside credential directories"
                .to_owned(),
        });
    }
    Ok(())
}

/// Drive-letter prefix (`C:\…` or `\\?\C:\…`) only. Lexical.
fn is_local_drive_path(path: &Path) -> bool {
    matches!(
        path.components().next(),
        Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    )
}

/// A component names a credential directory (Windows: trailing dots / spaces ignored).
fn has_credential_component(path: &Path) -> bool {
    path.components().any(|c| match c {
        Component::Normal(n) => {
            let n = n.to_string_lossy().to_ascii_lowercase();
            let n = if cfg!(windows) {
                n.trim_end_matches(['.', ' '])
            } else {
                n.as_str()
            };
            CREDENTIAL_DIRS.contains(&n)
        }
        _ => false,
    })
}

fn trusted_dir(md: &Metadata) -> bool {
    md.is_dir() && !is_link_like(md) && !other_writable(md)
}

fn trusted_file(md: &Metadata) -> bool {
    md.is_file() && !is_link_like(md) && !other_writable(md)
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

/// Unix: writable by "other" (group-writable is trusted, as for settings).
fn other_writable(md: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        md.permissions().mode() & 0o002 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = md;
        false
    }
}

fn nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

/// Create the directory (recursively), owner-only on Unix.
fn make_dir(path: &Path) -> std::io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        b.mode(0o700);
    }
    b.create(path)
}

/// Read handle that never follows a final link on Windows
/// (`FILE_FLAG_OPEN_REPARSE_POINT`); plain open elsewhere.
fn open_read(path: &Path) -> std::io::Result<File> {
    let mut o = OpenOptions::new();
    o.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        o.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    o.open(path)
}

/// Unix: same device + inode; elsewhere the link-like check on the handle is
/// the swap detector, so this is `true`.
fn same_file(path_md: &Metadata, handle_md: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        path_md.dev() == handle_md.dev() && path_md.ino() == handle_md.ino()
    }
    #[cfg(not(unix))]
    {
        let _ = (path_md, handle_md);
        true
    }
}

/// `create_new` write handle, 0600 at open on Unix (Windows: inherited ACL).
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
