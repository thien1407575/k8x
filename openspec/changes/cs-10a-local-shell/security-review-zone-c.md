# CS-10a — Security review, Zone C UI (TerminalView / pin copy)

## Round 1 — CHANGES REQUIRED

**M1 (MEDIUM) — credit acked before xterm parsed the bytes** (`ui/src/components/terminal/TerminalView.tsx:188-199`).
The handler acks as soon as an output event arrives, while `term.write` is asynchronous (xterm queues in its
WriteBuffer; the hard watermark of 50 MB throws "write data discarded"). The 256 KiB backend window therefore does not
bound webview memory. Ruling: "consumed" means parsed by xterm. `reduceTerminalEvent` stays unchanged; when
`r.write !== ""` call `term.write(r.write, () => { if (r.ack > 0) sendAck(r.ack) })` (xterm parses in order, so the ack
fires after all earlier bytes); when `r.write === ""` and `r.ack > 0` ack at once; wrap `term.write` in try/catch and
drop that ack on throw; keep the `pendingAckRef` path; never ack after disposal.

**L1 (LOW) — OSC 8 hyperlinks use xterm's default activator** (`TerminalView.tsx:166`, `new Terminal({...})`).
Without a `linkHandler`, xterm confirms and calls `window.open` for OSC 8 links in untrusted output. Ruling: pass
`linkHandler: { activate: () => {} }`; OSC 8 activation is disabled in 10a (recorded in design.md §6).

**L2 (LOW) — no `disposed` guard in the event handler** (`TerminalView.tsx:188`).
Events arriving after unmount (open in flight) write to a disposed xterm and call `setState` on an unmounted
component. Ruling: `if (disposed) return;` at the top of `handleEvent`.

**L3 (LOW) — misleading copy for a null namespace** (`ui/src/lib/terminal/pin.ts:70`, DECISIONS #35).
The switched banner says `(namespace default)` when the namespace is null, but kubectl then uses the context's own
kubeconfig namespace. Ruling: null => `(namespace from your kubeconfig)`; e.g. `This terminal now uses dev (namespace
from your kubeconfig). The window context is unchanged.`

### Verified OK

- PTY output reaches the screen only through xterm (`term.write`); no `innerHTML` / `dangerouslySetInnerHTML`.
- No `onTitleChange` handler (OSC 0/2 title not applied to the DOM or window).
- No OSC 52 (clipboard) handler registered.
- No `windowOptions` enabled (xterm window manipulation sequences stay off).
- Terminal input/output is not logged anywhere in the UI.
- `workbench.toggleTerminal` is `agentAllowed: false`.
- Shell cleanup on reload/destroy goes through `stop_window_terminals`.
- Dependencies pinned exactly: `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0.

## Round 2

**Verdict: APPROVE** (diff `c2d68a6..39f93c4`; RED `d09156c`, GREEN `39f93c4`).

- M1 resolved: credit is returned from the `term.write` callback; writes parse in order, so the 256 KiB backend
  window now also bounds xterm's pending buffer (max ≈ window + one chunk, far below the 50 MB watermark).
- L1 resolved: `linkHandler.activate` is a no-op; `allowNonHttpProtocols` stays off.
- L2 resolved: `disposed` guard first in `handleEvent` and `sendAck`; test covers a post-unmount event.
- L3 resolved: null namespace reads `from your kubeconfig`.
- Stall paths checked: a hidden terminal still parses (setTimeout slices); throttled timers only slow acks (intended
  backpressure); `pendingAckRef` is per mount and never touched after dispose; no double-count.

Follow-up (INFO, non-blocking): a throwing `term.write` drops its credit and the stream may stall silently; practically
unreachable after M1. Optionally surface an error banner later.
