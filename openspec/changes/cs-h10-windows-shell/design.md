# cs-h10-windows-shell — Design

## D1 Setting (Zone A, `crates/k8x-config/src/settings.rs`)
- `enum WindowsShell { Powershell, Cmd, GitBash }`, `#[serde(rename_all = "camelCase")]` → wire/file values
  `powershell`, `cmd`, `gitBash`. Default `Powershell` (= today's behaviour).
- `SettingKey::TerminalWindowsShell` = `"terminal.windowsShell"`, appended LAST in `SettingKey::ALL` (size 9), so
  the existing order (UI rows, `modified`, reset-all) of the first 8 keys is unchanged.
- Field `terminal_windows_shell` in `Settings` / `SettingsPatch` / `SettingsPatchWire`; every per-key list
  (`keys`, `entries`, `is_applied_in`, `parse_inner` arm, duplicate-key `known` list, `states_preserved`) gains
  the key. Invalid file value → default + `invalidValue` warning (existing rule). Values are never logged.

## D2 Resolver (Zone B, `crates/k8x-term/src/shell.rs`)
- `enum WindowsShellKind { PowerShell, Cmd, GitBash }` (k8x-term does not depend on k8x-config; the app maps).
- `fn windows_shell(kind, env: &WindowsShellEnv, cwd, exists: impl Fn(&Path) -> bool) -> Result<ShellCommand>`,
  pure (env and file probe injected) so it is unit-testable on every OS:
  - PowerShell: exactly `default_shell()`'s Windows command (`windows_powershell_path(SystemRoot)`, `-NoLogo`).
  - cmd: `<SystemRoot>\System32\cmd.exe`, no args. Missing/relative SystemRoot fails closed.
  - Git Bash: first existing of `<ProgramFiles>\Git\bin\bash.exe`, `<ProgramFiles(x86)>\Git\bin\bash.exe`,
    `<LOCALAPPDATA>\Programs\Git\bin\bash.exe`; args `["-i"]` (no `--login`: it would conflict with the bash
    shell-integration `--rcfile` injection). Each root must be lexically absolute on a LOCAL drive
    (`Prefix::Disk`/`VerbatimDisk`, never UNC/device) with no `..`, checked BEFORE `exists`. Never PATH lookup,
    never `git-bash.exe` (mintty, not a pty child).
  - Errors are static text without paths (paths can contain the user name).
- `fn windows_shell_from_process(kind)` reads the process env (read-only, MUST 6) and calls the above.
- `default_shell()` is unchanged (Unix and existing callers).

## D3 App wiring (Zone B, `crates/k8x-app`)
- `settings.rs`: `pub(crate) async fn windows_shell_setting(&SettingsState) -> WindowsShell` loads the snapshot in
  `spawn_blocking` (N2); a join error or missing directory → default.
- `terminal.rs` `terminal_open`: on Windows the shell comes from the setting; elsewhere `default_shell()`.
  A resolve error (e.g. Git Bash not installed) is returned as the existing `IpcError` and shown by the
  TerminalView error banner. The setting applies to NEW terminals only.

## D4 UI (Zone C)
- `settings.ts` mirrors the key (keys, defaults, label "Terminal shell", values + option labels).
- `SettingsPanel` gets an optional `showWindowsShell` prop (default false); App passes a Windows probe. The row
  sits BEFORE "On cluster switch" so that select stays the last focusable control (frozen panel contract).
  Hint: "Applies to new terminals. cmd has no command links." Hidden rows do not affect reset-all (`[]` = all).

## D5 Security review (Fable, 2026-11-23) — PASS, accepted advisories
- `SystemRoot` is only checked with `is_absolute()` (UNC allowed) for cmd, same as the pre-existing PowerShell
  path; exploiting it needs control of the process environment. Accepted; follow-up: route `SystemRoot` through
  `local_drive_root` for both shells.
- `%LOCALAPPDATA%\Programs\Git\bin\bash.exe` (per-user Git install) is user-writable; it is tried only after both
  Program Files candidates. Same-privilege risk, accepted. No further user-writable roots may be added.
- The local-drive check blocks remote/device/relative roots; it is not a defence against a hostile environment.
