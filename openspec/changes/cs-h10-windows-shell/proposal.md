# cs-h10-windows-shell — Proposal

## Why
Maintainer request (2026-11-22): "cho phep chọn terminal giứa powershell,cmd và bash trên windows trong setting".
On Windows the integrated terminal always starts Windows PowerShell; there is no way to pick cmd or Git Bash.

## What changes
- New L1 setting `terminal.windowsShell` = `"powershell"` (default) | `"cmd"` | `"gitBash"` (Zone A, closed key set
  grows 8 → 9, appended last).
- Rust resolves the shell program from the setting (Zone B). The webview still never supplies a program, argv,
  env or cwd (MUST 2); `TerminalOpenRequest` is unchanged.
- Settings panel shows a "Terminal shell" row on Windows only, with the hint "Applies to new terminals".

## Impact
Zone A (`crates/k8x-config`), Zone B (`crates/k8x-term`, `crates/k8x-app`), Zone C (UI). No new dependency.
Non-Windows platforms ignore the key. cmd has no shell integration (no OSC 133 → no command links); PowerShell
and Git Bash keep it.
