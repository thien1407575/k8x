# cs-h6 — Design

## 1. Hook choice
`PSConsoleHostReadLine` is the function the PowerShell console host calls to read one input line; PSReadLine
defines it. Wrapping it (the pattern VS Code's shell integration uses) gives exactly one call per accepted
line and never runs during history load. The wrapper:

1. calls the captured original (`& $__k8x_orig_readline`),
2. if the line is non-blank, writes `ESC]633;E;<escaped>;n=<nonce>BEL` then `ESC]133;C;n=<nonce>BEL`
   (same escaping and nonce as before, so `DetectionPump` and its tests are unchanged),
3. returns the line unchanged.

## 2. Load order (PowerShell 5.1, `-NoExit -Command ". '<file>'"`)
If `Function:\PSConsoleHostReadLine` does not exist yet, the script runs `Import-Module PSReadLine -ErrorAction
SilentlyContinue` first. If the function is still missing (no PSReadLine, e.g. a redirected host), no wrapper
is installed: prompt marks (A/B/D) still flow and command detection degrades silently, as before.
Verified by hand on 5.1: wrapper active at the first prompt (see tasks.md).

## 3. Security
- No history content leaves the shell: marks are produced only for lines the user submits in this session.
- Nonce handling unchanged (file-only, never argv/env); script still self-deletes.
- PSReadLine options are no longer modified (pinned by `pwsh_history_flood.rs`).
