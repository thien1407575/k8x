//! Shell integration for detected commands (CS-30 slice 30-2, Zone B, design D8).
//!
//! FROZEN STUBS (planner pass): signatures are final, bodies are placeholders.
//! The scripts are compiled-in constants; the only substituted value is the
//! validated nonce, and it travels ONLY inside the private script file — never
//! argv, never env, for every shell (G1 M5). Local shells only; never pod exec,
//! never the user's rc files, never `KUBECONFIG`.

use std::ffi::{OsStr, OsString};
use std::fmt;
use std::path::{Path, PathBuf};

pub mod dir;
pub mod nonce;
pub mod pump;

use dir::ScriptDir;

/// Shells that get integration. Everything else (sh, dash, cmd, nu, WSL
/// launchers, unknown) gets none.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellKind {
    PowerShell,
    Bash,
    Zsh,
    Fish,
}

/// Kind of `program` by file name (case-insensitive, `.exe` stripped), or
/// `None` for WSL launchers (see `shell::is_wsl_program`) and unsupported
/// shells.
#[must_use]
pub fn shell_kind(program: &Path) -> Option<ShellKind> {
    let _ = program;
    None // placeholder
}

/// Integration refused or failed. Static text only (no nonce, no path).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IntegrationError {
    /// The user's own args clash (`-c`, `-Command`, `-File`, `--rcfile`, …).
    UserArgsConflict,
    /// Nonce is not `[A-Za-z0-9]{16,64}`.
    InvalidNonce,
    /// Script file could not be written.
    Io,
    /// Not available (placeholder in the stubs).
    Unavailable,
}

impl fmt::Display for IntegrationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::UserArgsConflict => "shell arguments conflict with shell integration",
            Self::InvalidNonce => "invalid integration nonce",
            Self::Io => "cannot write the shell integration script",
            Self::Unavailable => "shell integration is unavailable",
        })
    }
}

impl std::error::Error for IntegrationError {}

/// What the spawn must add. `args` = user args (unchanged, first) + k8x args;
/// `env` = non-secret pointers only (zsh: `ZDOTDIR`); never `KUBECONFIG`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Injection {
    pub args: Vec<OsString>,
    pub env: Vec<(OsString, OsString)>,
    /// Every file written (all inside the private session dir).
    pub files: Vec<PathBuf>,
    /// The file that carries the nonce and is referenced from `args`/`env`.
    pub script_path: PathBuf,
}

/// Write the compiled-in script(s) for `kind` into `dir` (nonce substituted)
/// and return the spawn additions.
///
/// `user_zdotdir` = the user's own `ZDOTDIR` (zsh only); when `Some`, it is
/// handed to the script through one extra env entry so the script can restore it.
///
/// # Errors
/// [`IntegrationError`]; never contains the nonce.
pub fn build_injection(
    kind: ShellKind,
    user_args: &[OsString],
    user_zdotdir: Option<&OsStr>,
    dir: &ScriptDir,
    nonce: &str,
) -> Result<Injection, IntegrationError> {
    let _ = (kind, user_args, user_zdotdir, dir, nonce);
    Err(IntegrationError::Unavailable) // placeholder
}
