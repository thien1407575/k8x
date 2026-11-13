//! Shell selection + pty command construction (CS-10a, design.md §3.2).
//!
//! STUB (`[red]` commit): placeholder bodies; signatures/constants frozen.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use k8x_core::K8xError;

/// Smallest accepted terminal width (columns).
pub const MIN_COLS: u16 = 2;
/// Largest accepted terminal width (columns).
pub const MAX_COLS: u16 = 1000;
/// Smallest accepted terminal height (rows).
pub const MIN_ROWS: u16 = 1;
/// Largest accepted terminal height (rows).
pub const MAX_ROWS: u16 = 500;

/// Validated pty size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PtySize {
    pub cols: u16,
    pub rows: u16,
}

impl PtySize {
    /// Out of range ⇒ [`K8xError::IpcValidation`] naming `cols`/`rows`.
    ///
    /// # Errors
    /// See above.
    pub fn new(_cols: u16, _rows: u16) -> Result<PtySize, K8xError> {
        Err(K8xError::IpcValidation(
            "terminal not implemented (CS-10a stub)".to_owned(),
        ))
    }
}

/// Rust-only spawn description — NEVER built from IPC input.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellCommand {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub cwd: Option<PathBuf>,
}

/// Platform default shell (Windows `powershell.exe -NoLogo`; Unix `$SHELL`
/// if absolute, else `/bin/sh`), cwd = home. Env is read, never written.
pub fn default_shell() -> ShellCommand {
    ShellCommand {
        program: PathBuf::new(),
        args: Vec::new(),
        cwd: None,
    }
}

/// True for WSL launchers (pin cannot apply — design.md §3.2).
pub fn is_wsl_program(_program: &Path) -> bool {
    false
}

/// portable-pty command with `KUBECONFIG` (+ `TERM`, `COLORTERM`) set ONLY
/// on the builder — never `std::env::set_var` (MUST 6).
pub fn build_command(cmd: &ShellCommand, _kubeconfig_env: &OsStr) -> portable_pty::CommandBuilder {
    portable_pty::CommandBuilder::new(&cmd.program)
}
