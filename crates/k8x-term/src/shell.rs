//! Shell selection + pty command construction (CS-10a, design.md §3.2).
//!
//! The spawn description is built ONLY in Rust — the webview never supplies a
//! program, argv, env, cwd, cluster or kubeconfig path (MUST 2). Environment is
//! set on the [`portable_pty::CommandBuilder`] alone; the process env is read,
//! never written (no `std::env::set_var` — MUST 6).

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
    pub fn new(cols: u16, rows: u16) -> Result<PtySize, K8xError> {
        if !(MIN_COLS..=MAX_COLS).contains(&cols) {
            return Err(K8xError::IpcValidation(format!(
                "cols must be between {MIN_COLS} and {MAX_COLS}"
            )));
        }
        if !(MIN_ROWS..=MAX_ROWS).contains(&rows) {
            return Err(K8xError::IpcValidation(format!(
                "rows must be between {MIN_ROWS} and {MAX_ROWS}"
            )));
        }
        Ok(PtySize { cols, rows })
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
///
/// # Errors
/// On Windows, when `SystemRoot` is missing/unusable (fail closed — the shell
/// is never resolved by bare name).
pub fn default_shell() -> Result<ShellCommand, K8xError> {
    let cwd = std::env::home_dir();
    if cfg!(windows) {
        let system_root = std::env::var_os("SystemRoot");
        Ok(ShellCommand {
            program: windows_powershell_path(system_root.as_deref())?,
            args: vec![OsString::from("-NoLogo")],
            cwd,
        })
    } else {
        let program = std::env::var_os("SHELL")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| PathBuf::from("/bin/sh"));
        Ok(ShellCommand {
            program,
            args: Vec::new(),
            cwd,
        })
    }
}

/// True for WSL launchers (pin cannot apply — design.md §3.2).
///
/// Matches (case-insensitive file name): `wsl`, `wsl.exe`, `wslhost.exe`,
/// `ubuntu*.exe`, `debian.exe`, `kali.exe`, `opensuse*.exe`, and `bash.exe`
/// located in a `System32`/`Sysnative` directory. WSL processes do not inherit
/// the Windows `KUBECONFIG`, so the pin cannot apply (MUST 8 → NotApplied).
pub fn is_wsl_program(program: &Path) -> bool {
    let Some(name) = program
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_ascii_lowercase)
    else {
        return false;
    };
    if matches!(
        name.as_str(),
        "wsl" | "wsl.exe" | "wslhost.exe" | "debian.exe" | "kali.exe"
    ) {
        return true;
    }
    if (name.starts_with("ubuntu") || name.starts_with("opensuse")) && name.ends_with(".exe") {
        return true;
    }
    if name == "bash.exe"
        && let Some(dir) = program
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .map(str::to_ascii_lowercase)
    {
        return dir == "system32" || dir == "sysnative";
    }
    false
}

/// portable-pty command with `KUBECONFIG` (+ `TERM`, `COLORTERM`) set ONLY
/// on the builder — never `std::env::set_var` (MUST 6).
pub fn build_command(cmd: &ShellCommand, kubeconfig_env: &OsStr) -> portable_pty::CommandBuilder {
    let mut builder = base_command(cmd);
    builder.env("KUBECONFIG", kubeconfig_env);
    builder
}

/// Program/args/cwd + terminal env, WITHOUT touching `KUBECONFIG`. Shared by
/// [`build_command`] and the WSL path (which must not change `KUBECONFIG`).
pub(crate) fn base_command(cmd: &ShellCommand) -> portable_pty::CommandBuilder {
    let mut builder = portable_pty::CommandBuilder::new(&cmd.program);
    builder.args(&cmd.args);
    if let Some(cwd) = &cmd.cwd {
        builder.cwd(cwd);
    }
    builder.env("TERM", "xterm-256color");
    builder.env("COLORTERM", "truecolor");
    builder
}

/// Absolute path of Windows PowerShell under `SystemRoot`
/// (`<root>\System32\WindowsPowerShell\v1.0\powershell.exe`).
///
/// Never a bare program name: a relative `powershell.exe` is resolved through
/// the search path / current directory, which a hostile environment could
/// redirect. A missing, empty or relative root fails closed.
///
/// # Errors
/// [`K8xError`] when `system_root` is `None`, empty or not absolute.
pub fn windows_powershell_path(system_root: Option<&OsStr>) -> Result<PathBuf, K8xError> {
    let root = system_root
        .filter(|root| !root.is_empty())
        .map(PathBuf::from)
        .filter(|root| root.is_absolute())
        .ok_or_else(|| {
            K8xError::config(
                "<terminal>",
                "cannot locate Windows PowerShell (SystemRoot is not set)",
            )
        })?;
    Ok(root
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe"))
}
