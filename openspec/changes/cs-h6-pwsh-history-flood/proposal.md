# cs-h6-pwsh-history-flood — PowerShell integration replays shell history

## Why

Maintainer report on the 882858c installer: in the terminal, typing a command gives no response.
Root cause (reproduced headless on Windows PowerShell 5.1, the app default shell): the CS-30 PowerShell
integration script hooked `Set-PSReadLineOption -AddToHistoryHandler`. PSReadLine calls that handler for
**every entry of the history file while it loads**, so each terminal open emitted one `633;E` + `133;C`
mark pair per old history entry before the user typed anything. On the test machine (~7.5k history entries,
~670 of them `kubectl` lines) that is ~1.5 MB of OSC output, ~670 phantom `Detected` events and as many UI chip
registrations; the credit window and the UI were flooded and the user's input looked dead.

It is also a **security finding**: every open replayed the user's whole command history (which can hold
inline secrets) through the PTY into the detector and onto the UI event channel.

## What changes

| Id | Fix | Behaviour change |
|---|---|---|
| H6-1 | `PWSH_SCRIPT` (`crates/k8x-term/src/integration/mod.rs`): drop the history handler; wrap `PSConsoleHostReadLine` instead (returns once per accepted line). Import PSReadLine first if it is not loaded yet; install the wrapper only if the function exists; skip blank lines | E/C marks only for lines the user actually runs; no history replay; the user's own `AddToHistoryHandler` is no longer overwritten |

One slice, Zone B (`crates/k8x-term/*`). No wire/specta change, no UI change, no new dependency.

## Out of scope

- bash/zsh/fish scripts (they hook preexec, not history; unaffected).
- UI-side throttling of `Detected` events (not needed once the source is fixed).
