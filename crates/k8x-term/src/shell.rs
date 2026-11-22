//! Shell selection + pty command construction (CS-10a, design.md §3.2).
//!
//! The spawn description is built ONLY in Rust — the webview never supplies a
//! program, argv, env, cwd, cluster or kubeconfig path (MUST 2). Environment is
//! set on the [`portable_pty::CommandBuilder`] alone; the process env is read,
//! never written (no `std::env::set_var` — MUST 6).

use std::ffi::{OsStr, OsString};
use std::path::{Component, Path, PathBuf, Prefix};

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

/// Windows shell choice (CS-H10). The app maps the `terminal.windowsShell`
/// setting onto this; k8x-term does not depend on k8x-config.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowsShellKind {
    /// Windows PowerShell — same command as [`default_shell`] on Windows.
    PowerShell,
    /// `<SystemRoot>\System32\cmd.exe`, no args (no shell integration).
    Cmd,
    /// Git for Windows `bash.exe -i` from a fixed install location.
    GitBash,
}

/// The environment variables [`windows_shell`] reads, injected so the
/// resolver is pure and testable. Only ever READ from the process env.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WindowsShellEnv {
    pub system_root: Option<OsString>,
    pub program_files: Option<OsString>,
    pub program_files_x86: Option<OsString>,
    pub local_app_data: Option<OsString>,
}

impl WindowsShellEnv {
    /// Snapshot of the process env (read-only, MUST 6).
    #[must_use]
    pub fn from_process() -> Self {
        Self {
            system_root: std::env::var_os("SystemRoot"),
            program_files: std::env::var_os("ProgramFiles"),
            program_files_x86: std::env::var_os("ProgramFiles(x86)"),
            local_app_data: std::env::var_os("LOCALAPPDATA"),
        }
    }
}

/// Static error when no Git Bash is found (no path: it may hold the user name).
const GIT_BASH_MISSING: &str =
    "cannot locate Git Bash - install Git for Windows or pick another shell in Settings";

/// Resolve the Windows shell for `kind` (CS-H10 design D2). Pure: `env`,
/// `cwd` and the file probe `exists` are injected.
///
/// - PowerShell: identical to [`default_shell`]'s Windows command.
/// - cmd: `<SystemRoot>\System32\cmd.exe`, no args.
/// - Git Bash: the first existing `bash.exe` of `<ProgramFiles>\Git\bin`,
///   `<ProgramFiles(x86)>\Git\bin`, `<LOCALAPPDATA>\Programs\Git\bin`, with
///   `-i`. Each root must be an absolute LOCAL-drive path without `..`
///   (checked before `exists` — never UNC or device paths). Never a PATH
///   lookup, never a bare program name.
///
/// # Errors
/// Missing/unusable `SystemRoot` (PowerShell, cmd) or no Git Bash candidate.
/// Messages are static and never contain a path.
pub fn windows_shell(
    kind: WindowsShellKind,
    env: &WindowsShellEnv,
    cwd: Option<PathBuf>,
    exists: impl Fn(&Path) -> bool,
) -> Result<ShellCommand, K8xError> {
    match kind {
        WindowsShellKind::PowerShell => Ok(ShellCommand {
            program: windows_powershell_path(env.system_root.as_deref())?,
            args: vec![OsString::from("-NoLogo")],
            cwd,
        }),
        WindowsShellKind::Cmd => Ok(ShellCommand {
            program: windows_cmd_path(env.system_root.as_deref())?,
            args: Vec::new(),
            cwd,
        }),
        WindowsShellKind::GitBash => {
            let program = git_bash_candidates(env)
                .into_iter()
                .find(|p| exists(p))
                .ok_or_else(|| K8xError::config("<terminal>", GIT_BASH_MISSING))?;
            Ok(ShellCommand {
                program,
                args: vec![OsString::from("-i")],
                cwd,
            })
        }
    }
}

/// [`windows_shell`] with the process env, cwd = home and a real file probe.
///
/// # Errors
/// As [`windows_shell`].
pub fn windows_shell_from_process(kind: WindowsShellKind) -> Result<ShellCommand, K8xError> {
    windows_shell(
        kind,
        &WindowsShellEnv::from_process(),
        std::env::home_dir(),
        Path::is_file,
    )
}

/// `<root>\System32\cmd.exe`; same fail-closed root rule as
/// [`windows_powershell_path`].
fn windows_cmd_path(system_root: Option<&OsStr>) -> Result<PathBuf, K8xError> {
    let root = system_root
        .filter(|root| !root.is_empty())
        .map(PathBuf::from)
        .filter(|root| root.is_absolute())
        .ok_or_else(|| K8xError::config("<terminal>", "cannot locate cmd.exe (SystemRoot is not set)"))?;
    Ok(root.join("System32").join("cmd.exe"))
}

/// Git Bash candidates in priority order; roots failing [`local_drive_root`]
/// are skipped.
fn git_bash_candidates(env: &WindowsShellEnv) -> Vec<PathBuf> {
    const GIT_BIN: [&str; 3] = ["Git", "bin", "bash.exe"];
    const USER_GIT_BIN: [&str; 4] = ["Programs", "Git", "bin", "bash.exe"];
    [
        (env.program_files.as_deref(), &GIT_BIN[..]),
        (env.program_files_x86.as_deref(), &GIT_BIN[..]),
        (env.local_app_data.as_deref(), &USER_GIT_BIN[..]),
    ]
    .into_iter()
    .filter_map(|(root, tail)| {
        let root = local_drive_root(root?)?;
        Some(tail.iter().fold(root, |p, part| p.join(part)))
    })
    .collect()
}

/// `root` when it is `X:\...` or `\\?\X:\...` (local drive, rooted) with no
/// `..` component; anything else (relative, UNC, device, empty) → `None`.
fn local_drive_root(root: &OsStr) -> Option<PathBuf> {
    let path = PathBuf::from(root);
    let mut components = path.components();
    match components.next() {
        Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) => {}
        _ => return None,
    }
    if components.next() != Some(Component::RootDir) {
        return None;
    }
    if components.any(|c| matches!(c, Component::ParentDir)) {
        return None;
    }
    Some(path)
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
