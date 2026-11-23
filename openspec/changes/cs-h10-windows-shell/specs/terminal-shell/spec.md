## ADDED Requirements

### Requirement: Windows shell setting
The settings store SHALL accept `terminal.windowsShell` with values `powershell` (default), `cmd` and `gitBash`;
any other value SHALL fall back to the default with an `invalidValue` warning.

#### Scenario: Default
- **WHEN** the settings file does not name `terminal.windowsShell`
- **THEN** the effective value is `powershell` and the key is not modified

### Requirement: Shell resolved in Rust from the setting
On Windows, `terminal_open` SHALL start the shell chosen by `terminal.windowsShell`, resolved only from absolute
local paths built in Rust (never PATH, never IPC input).

#### Scenario: PowerShell unchanged
- **WHEN** the setting is `powershell`
- **THEN** the command equals the previous default (`<SystemRoot>\System32\WindowsPowerShell\v1.0\powershell.exe -NoLogo`)

#### Scenario: Git Bash missing
- **WHEN** the setting is `gitBash` and no candidate `bash.exe` exists
- **THEN** `terminal_open` fails with a static message that contains no path

### Requirement: Settings row on Windows
The Settings panel SHALL show a "Terminal shell" select on Windows only, before "On cluster switch".

#### Scenario: Change applies to new terminals
- **WHEN** the user picks `cmd`
- **THEN** `config_set` is called with `{ terminalWindowsShell: "cmd" }`
