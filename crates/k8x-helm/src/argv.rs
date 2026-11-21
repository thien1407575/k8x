//! Closed argv template, `helm` lookup, version probe (design §1.2, §1.3a —
//! the frozen per-op table; design-review A6). **Frozen stub (red).**

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use k8x_core::K8xError;

use crate::HelmOp;

/// Build the whole argv (everything after the program name).
///
/// Shape (design §1.3a, supersedes §1.2's ordering): subcommand tokens first,
/// then `--kube-context=<ctx>`, then `--namespace=<ns>` | `--all-namespaces`,
/// then the op's fixed flags (every `=`-joined), then `--`, then positionals
/// (release name, revision). `Version` = `["version", "--template={{.Version}}"]`
/// (no cluster flags). The context is validated (non-empty, ≤ 253 chars, no
/// control chars, no leading `-`) — kube context names are NOT DNS-1123
/// (`arn:aws:eks:…:cluster/x`, `user@ctx` are valid).
///
/// # Errors
/// `IpcValidation` naming `context` / `namespace` / `release` / `revision`
/// (revision 0 is invalid); never echoes the offending value.
pub fn build_argv(_op: &HelmOp, _context: &str) -> Result<Vec<OsString>, K8xError> {
    // STUB (red).
    Ok(Vec::new())
}

/// Absolute PATH entries only, `helm.exe` on Windows / `helm` elsewhere (never
/// `.bat` / `.cmd`), never the cwd. `is_file` is asked ONLY about those exact
/// candidate paths.
#[must_use]
pub fn locate_helm(_path_var: &OsStr, _is_file: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    // STUB (red).
    None
}

/// Major version of `v3.x[.y][+meta]` / `v4.x…` (surrounding whitespace
/// ignored); anything else (v2, v5, empty, garbage) ⇒ `None`.
#[must_use]
pub fn parse_version(_stdout: &str) -> Option<u8> {
    // STUB (red).
    None
}
