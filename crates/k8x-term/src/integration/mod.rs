//! Shell integration for detected commands (CS-30 slice 30-2, Zone B, design D8).
//!
//! The scripts are compiled-in constants; the only substituted value is the
//! validated nonce, and it travels ONLY inside the private script file — never
//! argv, never env, for every shell (G1 M5). Local shells only; never pod exec,
//! never the user's rc files, never `KUBECONFIG`.
//!
//! Every mark is emitted literally (Q16: greppable, auditable — no generic
//! printf helper), every mark ends with `;n=<nonce>`, the exit status is
//! captured before any mark, the user's prompt/rc files are chained, and every
//! script file deletes itself (M5): bash/zsh delete the nonce file right after
//! the nonce assignment, BEFORE the user's rc runs (CS-H3 H3-5); the other
//! files delete themselves after sourcing.
//!
//! zsh login shells also read our `.zprofile` (CS-H3 H3-7), which chains the
//! user's `.zprofile`. Caveat (G1 C3): a user `.zprofile` that sets ZDOTDIR
//! turns integration off for that session — zsh then reads the user's
//! `.zshrc`, not ours; this fails safe (plain terminal, no marks).

use std::ffi::{OsStr, OsString};
use std::fmt;
use std::path::{Path, PathBuf};

pub mod dir;
pub mod nonce;
pub mod pump;

use dir::ScriptDir;

/// The only substituted value in the script constants (G1 M5).
const NONCE_PLACEHOLDER: &str = "__K8X_NONCE__";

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
    if crate::shell::is_wsl_program(program) {
        return None;
    }
    let name = program.file_name()?.to_str()?.to_ascii_lowercase();
    let stem = name.strip_suffix(".exe").unwrap_or(&name);
    match stem {
        "pwsh" | "powershell" => Some(ShellKind::PowerShell),
        "bash" => Some(ShellKind::Bash),
        "zsh" => Some(ShellKind::Zsh),
        "fish" => Some(ShellKind::Fish),
        _ => None,
    }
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
    /// Integration is not available on this host/setup (kept from the frozen
    /// stub surface; the open path degrades silently instead of erroring).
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

/// What the spawn must add. `args` = user args plus k8x args (for bash the
/// `--rcfile` pair precedes user args because bash requires long options first);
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
    // Nonce first: an invalid nonce writes nothing (G1 M2/M3).
    if !crate::osc::valid_nonce(nonce) {
        return Err(IntegrationError::InvalidNonce);
    }
    if args_conflict(kind, user_args) {
        return Err(IntegrationError::UserArgsConflict);
    }
    let mut args: Vec<OsString> = user_args.to_vec();
    let mut env: Vec<(OsString, OsString)> = Vec::new();
    let (files, script_path) = match kind {
        ShellKind::Bash => {
            let text = BASH_SCRIPT.replace(NONCE_PLACEHOLDER, nonce);
            let path = dir
                .write_file("integration.sh", &text)
                .map_err(|_| IntegrationError::Io)?;
            // bash requires GNU long options before short options: `bash -i
            // --rcfile x` is rejected, `bash --rcfile x -i` is accepted.
            let mut injected_args = vec![OsString::from("--rcfile"), path.clone().into_os_string()];
            injected_args.extend(user_args.iter().cloned());
            args = injected_args;
            (vec![path.clone()], path)
        }
        ShellKind::PowerShell => {
            let text = PWSH_SCRIPT.replace(NONCE_PLACEHOLDER, nonce);
            let path = dir
                .write_file("integration.ps1", &text)
                .map_err(|_| IntegrationError::Io)?;
            // M5 wins over D8 (Q12): argv carries a short pointer that
            // dot-sources the private file — never the script, never the nonce.
            let quoted = pwsh_single_quote(&path.to_string_lossy());
            let pointer = format!(". '{quoted}'");
            if pointer.len() >= 1024 {
                return Err(IntegrationError::Io);
            }
            args.push(OsString::from("-NoExit"));
            args.push(OsString::from("-Command"));
            args.push(OsString::from(pointer));
            (vec![path.clone()], path)
        }
        ShellKind::Fish => {
            let text = FISH_SCRIPT.replace(NONCE_PLACEHOLDER, nonce);
            let path = dir
                .write_file("integration.fish", &text)
                .map_err(|_| IntegrationError::Io)?;
            let quoted = fish_single_quote(&path.to_string_lossy());
            args.push(OsString::from("--init-command"));
            args.push(OsString::from(format!("source '{quoted}'")));
            (vec![path.clone()], path)
        }
        ShellKind::Zsh => {
            // `.zshenv` must NOT restore ZDOTDIR (zsh would never read our
            // `.zshrc`); `.zshrc` restores it before chaining user code (Q13).
            let env_path = dir
                .write_file(".zshenv", ZSHENV_SCRIPT)
                .map_err(|_| IntegrationError::Io)?;
            // Login shells read `.zprofile` before `.zshrc` (CS-H3 H3-7);
            // non-login shells never read it. No nonce in this file.
            let profile_path = dir
                .write_file(".zprofile", ZPROFILE_SCRIPT)
                .map_err(|_| IntegrationError::Io)?;
            let rc_text = ZSHRC_SCRIPT.replace(NONCE_PLACEHOLDER, nonce);
            let rc_path = dir
                .write_file(".zshrc", &rc_text)
                .map_err(|_| IntegrationError::Io)?;
            env.push((OsString::from("ZDOTDIR"), dir.path().as_os_str().to_os_string()));
            if let Some(zdot) = user_zdotdir {
                env.push((OsString::from("K8X_ZSH_USER_ZDOTDIR"), zdot.to_os_string()));
            }
            (vec![env_path, profile_path, rc_path.clone()], rc_path)
        }
    };
    Ok(Injection {
        args,
        env,
        files,
        script_path,
    })
}

/// Any user arg that clashes with the injection disables integration (silent,
/// fail closed). A non-UTF-8 arg always clashes.
fn args_conflict(kind: ShellKind, user_args: &[OsString]) -> bool {
    user_args.iter().any(|arg| match arg.to_str() {
        None => true,
        Some(arg) => match kind {
            ShellKind::Bash => bash_conflict(arg),
            ShellKind::PowerShell => pwsh_conflict(arg),
            ShellKind::Fish => fish_conflict(arg),
            ShellKind::Zsh => zsh_conflict(arg),
        },
    })
}

/// The chars of a single-dash cluster (`-il` → `il`); `None` for `--…`, `-`,
/// and non-flag args.
fn single_dash_cluster(arg: &str) -> Option<&str> {
    let rest = arg.strip_prefix('-')?;
    if rest.is_empty() || rest.starts_with('-') {
        return None;
    }
    Some(rest)
}

/// bash: `-c` (command mode), `-l`/`--login` (login reads other files),
/// `--rcfile`/`--init-file` (ours would be overridden), `--norc`/`--posix`
/// (rc suppressed, G1 C1), bare `-` (stdin), `--` (script mode), and any arg
/// not starting with `-`/`+` (a script operand runs non-interactively —
/// fail closed, CS-H3 H3-4 / OQ-5).
fn bash_conflict(arg: &str) -> bool {
    if !arg.starts_with('-') && !arg.starts_with('+') {
        return true;
    }
    if matches!(
        arg,
        "-" | "--" | "--login" | "--rcfile" | "--init-file" | "--norc" | "--posix"
    ) || arg.starts_with("--rcfile=")
        || arg.starts_with("--init-file=")
    {
        return true;
    }
    single_dash_cluster(arg).is_some_and(|chars| chars.contains('c') || chars.contains('l'))
}

/// pwsh: any prefix of `-Command` / `-File` / `-EncodedCommand` (PowerShell
/// accepts unique prefixes), a bare arg (treated as `-File`), or `-` (stdin).
fn pwsh_conflict(arg: &str) -> bool {
    if !arg.starts_with('-') && !arg.starts_with('/') {
        return true;
    }
    let stripped = arg.trim_start_matches(['-', '/']);
    if stripped.is_empty() {
        return true;
    }
    let lower = stripped.to_ascii_lowercase();
    ["command", "file", "encodedcommand"]
        .iter()
        .any(|name| name.starts_with(&lower))
}

/// fish: `-c`/`--command` (command mode) and `-C`/`--init-command` (ours
/// would be overridden), also inside a single-dash cluster (`-ic`, `-fc`)
/// (CS-H3 H3-3).
fn fish_conflict(arg: &str) -> bool {
    if arg.starts_with("--command") || arg.starts_with("--init-command") {
        return true;
    }
    single_dash_cluster(arg).is_some_and(|chars| chars.contains('c') || chars.contains('C'))
}

/// zsh: `-c` (command mode) — `.zshrc` is never read there; `-f`/`--no-rcs`
/// (rc suppressed, also inside a single-dash cluster, G1 C1), bare `-`
/// (stdin), and any arg not starting with `-`/`+` (a script operand —
/// fail closed, CS-H3 H3-4 / OQ-5).
fn zsh_conflict(arg: &str) -> bool {
    if !arg.starts_with('-') && !arg.starts_with('+') {
        return true;
    }
    if matches!(arg, "-" | "--no-rcs" | "--norcs") {
        return true;
    }
    single_dash_cluster(arg).is_some_and(|chars| chars.contains('c') || chars.contains('f'))
}

/// Escape a path for PowerShell single quotes. PowerShell treats U+2018,
/// U+2019, U+201A and U+201B like `'` inside a single-quoted string, so each
/// of the five quote characters is doubled (CS-H3 H3-2).
fn pwsh_single_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        out.push(c);
        if matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}') {
            out.push(c);
        }
    }
    out
}

/// Escape a path for fish single quotes. Inside `'…'` fish only recognises
/// `\'` and `\\`; a backslash before any other character is literal (fish
/// manual, "Quotes"). Doubling EVERY backslash would mangle Windows paths
/// (`C:\…`), so only backslashes that precede `\` or `'` are doubled.
fn fish_single_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\'' => out.push_str("\\'"),
            '\\' => {
                if matches!(chars.peek(), Some('\\') | Some('\'')) {
                    out.push('\\');
                }
                out.push('\\');
            }
            _ => out.push(c),
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Compiled-in scripts. The nonce placeholder appears EXACTLY ONCE per script;
// every mark is literal and ends with `;n=`; the status is captured before any
// mark; the user's prompt/rc is chained; every file deletes itself (M5).
// ---------------------------------------------------------------------------

/// bash: sourced via `--rcfile` (replaces `~/.bashrc`, which is chained first).
const BASH_SCRIPT: &str = r##"# k8x shell integration (session-private, self-deleting). The nonce
# travels only in this file — never in argv or the environment.
__k8x_nonce='__K8X_NONCE__'
# The nonce is in a shell variable now: delete the file BEFORE the user's rc
# runs (CS-H3 H3-5) — user code must never be able to read it.
rm -f -- "${BASH_SOURCE[0]}"
# --rcfile replaces ~/.bashrc: chain the user's file first.
if [ -f "$HOME/.bashrc" ]; then
  . "$HOME/.bashrc"
fi
# Escape one command line for the 633;E payload: \ → \\, ; → \x3b,
# non-printable bytes → \xNN (byte-wise under LC_ALL=C), capped at 2048.
__k8x_escape() {
  local LC_ALL=C
  local s=${1:0:2048} out= ch i
  for ((i = 0; i < ${#s}; i++)); do
    ch=${s:i:1}
    case $ch in
      \\) out+='\\' ;;
      ';') out+='\x3b' ;;
      [[:print:]]) out+=$ch ;;
      *) printf -v ch '%s%02x' '\x' "'$ch"; out+=$ch ;;
    esac
  done
  printf '%s' "$out"
}
__k8x_preexec() {
  [ "$BASH_COMMAND" = '__k8x_prompt' ] && return
  printf '\e]633;E;%s;n=%s\a' "$(__k8x_escape "$BASH_COMMAND")" "$__k8x_nonce"
  printf '\e]133;C;n=%s\a' "$__k8x_nonce"
}
__k8x_prompt() {
  local __k8x_status=$?
  printf '\e]133;D;%s;n=%s\a' "$__k8x_status" "$__k8x_nonce"
  printf '\e]133;A;n=%s\a' "$__k8x_nonce"
  eval "$__k8x_saved_prompt"
}
__k8x_saved_prompt=${PROMPT_COMMAND:-}
PROMPT_COMMAND='__k8x_prompt'
PS1="$PS1"'\[\e]133;B;n='"$__k8x_nonce"'\a\]'
trap '__k8x_preexec' DEBUG
"##;

/// PowerShell: dot-sourced via `-NoExit -Command ". '<file>'"` (Q12 pointer).
const PWSH_SCRIPT: &str = r##"# k8x shell integration (session-private, self-deleting). The nonce
# travels only in this file — never in argv or the environment.
$__k8x_nonce = '__K8X_NONCE__'
$__k8x_orig_prompt = $function:prompt
function global:prompt {
  $__k8x_ok = $?
  $__k8x_code = 1
  if ($__k8x_ok) { $__k8x_code = 0 }
  if ($null -ne $LASTEXITCODE) { $__k8x_code = $LASTEXITCODE }
  [Console]::Write([char]27 + ']133;D;' + $__k8x_code + ';n=' + $__k8x_nonce + [char]7)
  [Console]::Write([char]27 + ']133;A;n=' + $__k8x_nonce + [char]7)
  $__k8x_text = ''
  if ($null -ne $__k8x_orig_prompt) { $__k8x_text = & $__k8x_orig_prompt }
  return ([string]$__k8x_text + [char]27 + ']133;B;n=' + $__k8x_nonce + [char]7)
}
# Escape one command line for the 633;E payload: \ → \\, ; → \x3b,
# control chars → \xNN, capped at 2048.
function __k8x_escape {
  param([string]$Text)
  if ($null -eq $Text) { return '' }
  if ($Text.Length -gt 2048) { $Text = $Text.Substring(0, 2048) }
  $Text = $Text.Replace('\', '\\').Replace(';', '\x3b')
  $__k8x_sb = New-Object System.Text.StringBuilder
  foreach ($__k8x_ch in $Text.ToCharArray()) {
    $__k8x_n = [int]$__k8x_ch
    if ($__k8x_n -lt 32 -or $__k8x_n -eq 127) {
      [void]$__k8x_sb.Append(('\x{0:x2}' -f $__k8x_n))
    } else {
      [void]$__k8x_sb.Append($__k8x_ch)
    }
  }
  return $__k8x_sb.ToString()
}
# Preexec hook (E + C before the command): wrap PSConsoleHostReadLine, which
# returns once per ACCEPTED line. Never hook history insertion: PSReadLine
# replays the whole history file through its history handler when it loads,
# which would emit one mark pair per old entry (CS-H6). Without PSReadLine
# the prompt marks still flow; detection degrades silently.
# try/catch: a throwing statement (e.g. $ErrorActionPreference='Stop' in the
# user profile) must never skip the self-delete below.
try {
  if (-not (Test-Path -LiteralPath 'Function:\PSConsoleHostReadLine')) {
    Import-Module PSReadLine -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath 'Function:\PSConsoleHostReadLine') {
    $__k8x_orig_readline = $function:PSConsoleHostReadLine
    function global:PSConsoleHostReadLine {
      $__k8x_line = & $__k8x_orig_readline
      if ($null -ne $__k8x_line -and ([string]$__k8x_line).Trim().Length -gt 0) {
        [Console]::Write([char]27 + ']633;E;' + (__k8x_escape $__k8x_line) + ';n=' + $__k8x_nonce + [char]7)
        [Console]::Write([char]27 + ']133;C;n=' + $__k8x_nonce + [char]7)
      }
      return $__k8x_line
    }
  }
} catch { }
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
"##;

/// fish: sourced via `--init-command "source '<file>'"`.
const FISH_SCRIPT: &str = r##"# k8x shell integration (session-private, self-deleting). The nonce
# travels only in this file — never in argv or the environment.
set -g __k8x_nonce '__K8X_NONCE__'
# Escape one command line for the 633;E payload: \ → \\, ; → \x3b,
# control chars → \xNN, capped at 2048. The trailing `x` sentinel keeps a
# newline character alive through command substitution.
function __k8x_escape
  set -l s (string sub -l 2048 -- $argv[1])
  set -l out ''
  set -l n (string length -- $s)
  set -l i 1
  while test $i -le $n
    set -l chx (string sub -s $i -l 1 -- $s; printf x)
    if test "$chx" = '\x'
      set out "$out\\\\"
    else if test "$chx" = ';x'
      set out "$out\\x3b"
    else
      set -l code (printf '%d' "'$chx")
      if test $code -lt 32; or test $code -eq 127
        set out "$out"(printf '\\x%02x' $code)
      else
        set out "$out"(string sub -l -1 -- $chx)
      end
    end
    set i (math $i + 1)
  end
  printf '%s' "$out"
end
function __k8x_preexec --on-event fish_preexec
  printf '\e]633;E;%s;n=%s\a' (__k8x_escape "$argv") "$__k8x_nonce"
  printf '\e]133;C;n=%s\a' "$__k8x_nonce"
end
if functions -q fish_prompt
  functions -c fish_prompt __k8x_orig_prompt
end
function fish_prompt
  set -l __k8x_status $status
  printf '\e]133;D;%s;n=%s\a' "$__k8x_status" "$__k8x_nonce"
  printf '\e]133;A;n=%s\a' "$__k8x_nonce"
  if functions -q __k8x_orig_prompt
    __k8x_orig_prompt
  end
  printf '\e]133;B;n=%s\a' "$__k8x_nonce"
end
rm -f -- (status filename)
"##;

/// zsh `.zshenv`: chain the user's `.zshenv` and self-delete. ZDOTDIR keeps
/// pointing at the private dir so zsh reads our `.zshrc` next — restoration
/// happens THERE, never here (Q13). Carries no nonce.
const ZSHENV_SCRIPT: &str = r##"# k8x shell integration (session-private, self-deleting).
# Chain the user's .zshenv; ZDOTDIR keeps pointing at the private dir so
# zsh reads our .zshrc next (restoration happens there).
if [ "${+K8X_ZSH_USER_ZDOTDIR}" = "1" ]; then
  __k8x_user_zdotdir=$K8X_ZSH_USER_ZDOTDIR
else
  __k8x_user_zdotdir=$HOME
fi
if [ -f "$__k8x_user_zdotdir/.zshenv" ]; then
  . "$__k8x_user_zdotdir/.zshenv"
fi
unset __k8x_user_zdotdir
rm -f -- "${(%):-%x}"
"##;

/// zsh `.zshrc`: restore ZDOTDIR, chain the user's `.zshrc`, install hooks.
const ZSHRC_SCRIPT: &str = r##"__k8x_nonce='__K8X_NONCE__'
# The nonce is in a shell variable now: delete the file BEFORE the user's rc
# runs (CS-H3 H3-5) — user code must never be able to read it.
rm -f -- "${(%):-%x}"
# Restore the user's ZDOTDIR before any user code runs.
if [ "${+K8X_ZSH_USER_ZDOTDIR}" = "1" ]; then
  ZDOTDIR=$K8X_ZSH_USER_ZDOTDIR
  unset K8X_ZSH_USER_ZDOTDIR
else
  unset ZDOTDIR
fi
if [ -f "${ZDOTDIR:-$HOME}/.zshrc" ]; then
  . "${ZDOTDIR:-$HOME}/.zshrc"
fi
# Escape one command line for the 633;E payload: \ → \\, ; → \x3b,
# control chars → \xNN, capped at 2048.
__k8x_escape() {
  local s=${1[1,2048]} out= ch
  s=${s//\\/\\\\}
  s=${s//;/\\x3b}
  for ch in ${(s::)s}; do
    if [[ $ch == [[:cntrl:]] ]]; then
      printf -v ch '%s%02x' '\x' "'$ch"
      out+=$ch
    else
      out+=$ch
    fi
  done
  printf '%s' "$out"
}
__k8x_preexec() {
  printf '\e]633;E;%s;n=%s\a' "$(__k8x_escape "$1")" "$__k8x_nonce"
  printf '\e]133;C;n=%s\a' "$__k8x_nonce"
}
__k8x_precmd() {
  local __k8x_status=$?
  printf '\e]133;D;%s;n=%s\a' "$__k8x_status" "$__k8x_nonce"
  printf '\e]133;A;n=%s\a' "$__k8x_nonce"
}
preexec_functions=(__k8x_preexec $preexec_functions)
precmd_functions=(__k8x_precmd $precmd_functions)
PS1="%{$(printf '\e]133;B;n=%s\a' "$__k8x_nonce")%}$PS1"
"##;

/// zsh `.zprofile` (login shells only, CS-H3 H3-7): chain the user's
/// `.zprofile` through the same carrier test as `.zshenv`, and delete
/// ourselves BEFORE the chain (G1 C3). ZDOTDIR keeps pointing at the private
/// dir — our `.zshrc` restores it later; never touched here. Carries no
/// nonce. Caveat: a user `.zprofile` that sets ZDOTDIR turns integration off
/// for that session (zsh reads the user's `.zshrc`, not ours) — fails safe.
const ZPROFILE_SCRIPT: &str = r##"# k8x shell integration (session-private, self-deleting).
# Delete ourselves BEFORE chaining the user's .zprofile (G1 C3): user code
# must never see our private dir. ZDOTDIR keeps pointing at the private dir
# so zsh reads our .zshrc next (restoration happens there).
rm -f -- "${(%):-%x}"
# Chain the user's .zprofile (login shells only).
if [ "${+K8X_ZSH_USER_ZDOTDIR}" = "1" ]; then
  __k8x_user_zdotdir=$K8X_ZSH_USER_ZDOTDIR
else
  __k8x_user_zdotdir=$HOME
fi
if [ -f "$__k8x_user_zdotdir/.zprofile" ]; then
  . "$__k8x_user_zdotdir/.zprofile"
fi
unset __k8x_user_zdotdir
"##;
