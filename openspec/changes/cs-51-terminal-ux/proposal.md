# CS-51 — Terminal panel UX (unavailable state, tab labels, unambiguous pin)

Source: `docs/vi/design/reviews/2026-11-26-phase4-visual-critique.md` §3 "Terminal (mock)"; maintainer approved Phase 4 on 2026-11-26. Mockup v1 does not cover the terminal, so this change carries its own `mockup.html` (committed earlier in this branch).

## Why

On the browser demo and on a safe cluster the terminal panel looks broken: a red error banner, a white area with a blue caret, and a black strip at the bottom. The tab reads `term` / `Terminal` for every shell, and the context pin is explained only by a collapsed "About terminal pinning" disclosure, while the `◆` glyph used elsewhere in the shell does not say what it pins.

## What (Zone C, UI only)

1. **Unavailable state.** One centred card replaces the banner, the xterm host and the About disclosure. Two causes, two copies: browser demo (no native shell) and safe cluster (#55). The panel body is always `--bg`. No retry (it cannot succeed). A safe window never calls the open IPC.
2. **Tab labels.** Small line `term` / `exec`; main line = namespace (local shell), `<pod>/<container>` (pod shell); duplicates `(N)`. A tab in the browser demo carries a no-desktop icon + reason.
3. **Pin.** A chip with a push-pin icon and words (`Pinned: checkout`, `Pin lost`) in a new terminal header; click opens a popover that replaces the "About terminal pinning" disclosure. Copy of the popover is the existing `PIN_*` copy, unchanged.

## Decided (Opus self-approved at G1, #52)

- **D1** The host is never unmounted: the xterm lifecycle (`open`, fit, dispose) stays in the existing effect; the unavailable state only sets `hidden` on the host. No session logic changes.
- **D2** Unavailable = `browser` (open rejected with `TERMINAL_NEEDS_DESKTOP` / `POD_EXEC_NEEDS_DESKTOP`) or `safe` (prop `safeCluster`, or a typed `safeCluster` refusal). Any other failure stays the existing `terminal-error` banner (a retry may help).
- **D3** `activityTitle` (single-line title, `title`/sr-only) is **not** changed; only `tabTitleParts` (the visual two lines) changes. This keeps the CS-10a/CS-26 pins on `Terminal · 2` and `Terminal · <pod> · app` valid.
- **D4** The shell program name (`pwsh`, `bash`) shown in the mockup is **not** on the wire (`TerminalHandle` = `sessionId` + `pin`; the request deliberately carries no program). The UI cannot show it without a Rust change, so label and header use the namespace only. See OQ-1.
- **D5** The pin chip appears only for local shells (a pod shell has no overlay, so no pin). The keep-open tab pin (`togglePinned`) and the dock pin are different concepts and keep their controls (OQ-3).
- **D6** Two new internal icons, `pin` and `no-desktop`, join `<Icon>` (#36, #57). `lock` is reused. No new colour, no new dependency, no new IPC.

## Out of scope

Shell name on the wire (Zone B), a pod-shell pin concept, the dock/tab keep-open pin glyph (`context` icon in `DockHeader`/`TabStrip`), terminal behaviour (PTY, links, chips), settings changes, retry for unavailable states.

## Impact

Zone C only: `ui/src/lib/shell/tabTitle.ts`, `ui/src/components/icons/Icon.tsx`, `ui/src/components/terminal/TerminalView.tsx`, `ui/src/components/shell/TabStrip.tsx`, `ui/src/index.css`. No `crates/`, no `bindings.ts`, no Zone A.
