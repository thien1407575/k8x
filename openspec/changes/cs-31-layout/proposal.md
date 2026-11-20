# CS-31 — Layout: pop-out / re-dock, split main area, `layout.json`

## Why
ADR-010 and `windowing-panels.md` promise a workbench the user can arrange: move a tab into its own window (W3), split the main area to look at two things at once, and have the arrangement come back after a restart. Today:
- CS-18a gave us the zoned tab shell (main / bottom / right, pin, Move to…) but **nothing is persisted**: `ui/src/lib/shell/layout.ts` only has `snapshotLayout`/`restoreLayout` pure helpers and `App.tsx` never calls them. The file I/O was explicitly left to a later change.
- CS-23 gave us window per cluster (`main` / `cw-<n>`, `WindowManager`), but a tab cannot leave its window.
- Main area is one tab strip; there is no way to compare two views side by side.

## What changes
- **`layout.json`** (per-user, next to `settings.json`), keyed by **cluster context** (`layouts["<context>"]`, reserved `layouts["fleet"]`), never by window id (ADR-010, 02-conventions). Stores zone visibility, the main split, and **pinned** tabs only. Main pins persist across restarts; **right-zone (Inspector) pins do not** (DECISIONS #48, CS-26 R-26-6). Hand-editable; on any problem the app keeps working with the last good / default layout and says so.
- **Pop-out / re-dock:** a data tab (not a live session) moves into a compact floating window of the same cluster (`cw-<n>`, same capability set — no new window label, no Zone A capability change) and back, via command / tab menu. No drag across OS windows (ADR-010 §4.2).
- **Split main area:** the main zone can hold two tab groups (horizontal or vertical divider, ratio persisted). Max two groups, no nesting.
- **Two-way sync:** UI → Rust → file (debounced 500 ms, single writer per key) and file → UI on window start and on an explicit *Reload layout* command. No file watcher in this change.
- Commands (C2, all `agentAllowed:false`, menu + palette only, no default keybinding): `workbench.popOut`, `workbench.redock`, `workbench.splitRight`, `workbench.splitDown`, `workbench.unsplit`, `workbench.reloadLayout`, `workbench.resetLayout`.

## Out of scope
Drag-and-drop of tabs (within or across windows); the `left` zone; pop-out of live sessions (`logs`, `terminal`) until the W7 Sessions panel + `SessionManager` ship; restoring pop-out windows after restart; fleet windows (key `fleet` is reserved only); layout templates per cluster; a `layout.json` file watcher; multi-webview; native tab tear-off; any agent/MCP path to layout commands; new dependencies.

## Impact / zones
| Part | Zone | Who |
|---|---|---|
| `layout.json` byte store in `k8x-config` | **A** (own change `cs-31a-layout-store`) | Opus writes, security-reviewer (Fable 5.2) approves |
| Layout model + untrusted-load validator + seeds (`k8x-core/src/layout.rs`) | B | cheap model, red tests committed |
| IPC glue, window pop-out flow, `bindings.ts` regeneration (`k8x-app/src`) | B | cheap model; security-reviewer on the whole-change diff |
| Shell reducer, split view, commands, debounce wiring (`ui/`) | C | UI lane, after the mockup gate |

The change as a whole is reviewed as **Zone B** (security-reviewer at G1 on `design.md` and at G2 on the diff). No Tauri capability, `tauri.conf.json`, `build.rs` or window label scheme changes: custom app commands need no capability entry in this repo and pop-outs reuse the existing `cw-*` capability pattern.
