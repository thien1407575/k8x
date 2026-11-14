# cs-11-port-forward — UI/UX

Follows `docs/vi/design/ui-shell.md` §2 (zones, statusbar), §6.2–§6.4 (when-clauses, keybindings, focus), §8 (theme), §9 (untrusted content), §10 (a11y), §16 (row keys + Inspector pod), §26 (CS-UI-Q1 icons). The IPC surface is only what `design.md` §3.3/§4.1 freezes: `port_forward_start` / `port_forward_stop` / `port_forward_list`, `PortForwardInfo`, `PortForwardEvent::Ended`, the helpers `startPortForward`, `listPortForwards`, `parseLocalPort`, `parseRemotePort`, `declaredPorts`, `localAddress`, `endedMessage`, `activeForwardsLabel`, and the existing `describePod` payload (declared ports). No IPC command or field is invented. B-ids refer to `feature.md` §3. Statements marked **(proposal)** are the designer's suggestions where the frozen contract is silent; acceptance tests do not pin them. Only two test ids are frozen: `port-forward-dialog`, `port-forward-badge`; every other `data-testid` below is a proposal. Icons are `[icon:name]` = inline `<svg data-icon="name" aria-hidden="true">` from the existing `Icon` component (this change uses only these existing names: `warning`, `error`, `close`, `check`, `info`, `status-dot`, `pending`, `refresh`). Colour names are token names.

Spec-owner rulings applied: **Q1** native kube-rs on the window's connection (nothing in the UI mentions `kubectl --context`); **Q2** caps as design.md, no production confirmation; **popovers inline (no portal) unless clipped** (this ruling was given in the designer task brief; it is not recorded in design.md or DECISIONS.md and conflicts with checklist 4 — see Q-UX4, spec owner to confirm or switch to a portal); **SVG icons only** (DECISIONS #36).

## 1. Placement

- **Dialog** (`port-forward-dialog`): a small non-modal panel rendered **inline** in the main zone, anchored under the selected pod row (from the palette: top of the table). Not a portal: if the table's overflow clips it, the implementer may switch to a portal and must say so in the PR (Q-UX4). It is not a blocking modal (checklist 4).
- **Statusbar badge** (`port-forward-badge`): in the existing `<footer>` of `App.tsx`, after the connection segment (with the `|` separator) and before `k8x <version>`; rendered only when n ≥ 1 (keeps `App.icons` statusbar assertions intact).
- **Forwards list** (`port-forward-list`, proposal): an inline panel opened by the badge, anchored above the statusbar's left side (same inline rule). Also reachable from the dialog footer link `Active forwards (n)` when n ≥ 1 **(proposal)**.
- Entry points (feature §2): row `Shift+F` (`resource.portForward`, `when: tableFocus`, `handledBy: "view"`); palette `> Port Forward` (category `Resource`, enabled when `clusterConnected`, args `{namespace, name}`). **No Inspector header button** (Q-UX1): the row key and palette cover the action and a button would touch `ui/src/components/inspector/*` for no test. Default keybinding: `Shift+F` (table only; no global chord, so it never fires in inputs/terminals).
- New command ID: `resource.portForward` (22 ids total after it is added; exact insertion position — see feature.md C5). New binding: `shift+f`. No new setting.

## 2. Mockup

### 2.1 Dialog, pod with declared ports (dark theme `<html data-theme="k8x-dark">`)

```
+--------------------------------------------------------------------------+
| zone-main: PodsTable                                                     |
|  NAME          READY  STATUS    ...                                      |
|  web-0         2/2    Running   ...   <- selected row                    |
|    +----------------------------------------------------------+          |
|    | PortForwardDialog  role="dialog" (non-modal)             |          |
|    |   data-testid="port-forward-dialog"                      |          |
|    | Port forward  web-0          (pod name = text, mono)     |          |
|    | Remote port (in the pod)                                 |          |
|    |  (o) 8080  app · http            <- declared TCP ports,   |          |
|    |  ( ) 9090  app · metrics            main containers only  |          |
|    |  ( ) other: [_______]            <- free entry 1-65535    |          |
|    | Local port  [_______]  empty = any free port             |          |
|    | Listens on 127.0.0.1 only (this computer).               |          |
|    |   Active forwards (1)            [Cancel]   [Start]      |          |
|    +----------------------------------------------------------+          |
+--------------------------------------------------------------------------+
| STATUSBAR  [icon:status-dot] prod-eu-west connected | k8x 0.1.0           |
+--------------------------------------------------------------------------+
```

- `(o)`/`( )` are native `<input type="radio">`. Label = `<port>` in mono + `<container> · <port name>` (name omitted when null). Default selection: the first declared port; if none, "other" is selected and focused. `Start` is the only accent control. Ports come from `declaredPorts(containers)` (B31); container/port names are cluster text, rendered as text only.
- Local port placeholder `any free port`; parsed by `parseLocalPort` (B30); remote by `parseRemotePort`.
- The fixed line states the loopback-only fact (design D3). It never says "safe": any local process can connect (R1).

### 2.2 Dialog, no declared ports

```
|    | Port forward  web-0                                      |
|    | Remote port (in the pod)                                 |
|    |  This pod declares no TCP ports. You can still forward   |
|    |  any port the container listens on.   (role="status")    |
|    |  Remote port  [_______]                                  |
|    | Local port    [_______]  empty = any free port           |
|    |                                  [Cancel]   [Start]      |
```

### 2.3 Validation (client side, before IPC) and starting

```
invalid local port "80"                    data-testid="port-forward-field-error" (proposal)
|    | Local port  [80_____]                                    |
|    |  [icon:warning] <parseLocalPort message, names 1024>     |
|    |                  [Cancel]   [Start] (disabled: fix the port)           |

starting (preflight <= 15 s)
|    | [icon:pending] Starting…        (role="status")          |
|    |                  [Cancel] (enabled)   [Start] (disabled) |
```

- Start is disabled while a field is invalid or a start is in flight; the visible message is the reason (D6). There is no cancel IPC for a pending start, so `Cancel` while starting hides the dialog and a late success still registers (Q-UX2).

### 2.4 Start error (typed `IpcError`, dialog stays open)

```
Forbidden                                   data-testid="port-forward-error", role="alert"
|    | [icon:warning] Cannot forward to web-0                   |
|    | <IpcError message>                                       |
|    | <hint> e.g. needs `pods/portforward` in namespace shop;  |
|    |        check with kubectl auth can-i create              |
|    |        pods/portforward -n shop                          |
|    |                                  [Cancel]   [Retry]      |

NotFound (pod gone / cluster not connected) · K8s Unknown "PodNotRunning" · Unknown (timeout, transport) ·
IpcValidation (port in use, cap 8/window or 16/process): same frame, message + hint = IpcError text.

Mock mode (browser without Tauri) — Start pressed
|    | [icon:warning] Port forwarding needs the k8x desktop app.|
```

- The heading is a static string chosen by `IpcError` kind (the frame labels above: `Cannot forward to <pod>` for Forbidden/NotFound/Unknown, `Check the port` for IpcValidation — proposal); the body is the typed `IpcError` message/hint as a React text node, verbatim (B28). The UI never rewrites or branches on the message/hint text. `Retry` re-runs the same request. Port in use → the user edits the local port (focus returns to it, proposal); cap → stop another forward (list link in the dialog footer).

### 2.5 Forwards list

```
+----------------------------------------------------------------------+
| PortForwardList  role="region" aria-label="Port forwards"            |
| web-0:8080 -> 127.0.0.1:49152          [Copy address]   [Stop]       |
|   2 active · 14 total · 0 rejected · 1 errors   sent 1.2 KB  recv 48 KB |
| api-1:5432 -> 127.0.0.1:5432           [Copy address]   [Stop]       |
|   0 active · 0 total · 0 rejected · 0 errors    sent 0 B     recv 0 B   |
| ended  db-0:5432 -> 127.0.0.1:6000                        [Dismiss]  |
|   [icon:warning] <endedMessage(reason)>          (role="status")     |
+----------------------------------------------------------------------+

empty (last forward ended or stopped while the list is open)
| No active port forwards. Press Shift+F on a pod to start one.        |

copy feedback (proposal)
| web-0:8080 -> 127.0.0.1:49152          [icon:check] Copied   [Stop]  |
| copy failed:  [icon:error] Copy failed                               |
```

- Row text: `<pod>:<remotePort> -> 127.0.0.1:<localPort>` (`->` ASCII text, not a glyph icon), address from `localAddress(info)`; mono for pod/ports/numbers, counters tabular. Counters are `activeConnections`, `totalConnections`, `rejectedConnections`, `connectionErrors`, `bytesToPod`, `bytesFromPod` of `PortForwardInfo`; byte formatting reuses the k8x compact size format (proposal).
- `Copy address` copies exactly `127.0.0.1:<port>`; on success the label becomes `Copied` for ~1.5 s with a polite live-region announcement.
- Ended row text = `endedMessage(reason)` (B32). Proposed copy (pinned only by substring): `podNotFound` → `The pod no longer exists, so this forward was closed.`; `forbidden` → `Access was denied: you need permission on pods/portforward in this namespace.`; `clusterDisconnected` → `The cluster disconnected, so this forward was closed. Start it again after reconnecting.` (must match the frozen `/disconnect/i`); `listenerFailed` → `The local listener on 127.0.0.1 failed, so this forward was closed.` Ended rows stay until `Dismiss`; they do not count in the badge.

### 2.6 Statusbar badge

```
STATUSBAR  [icon:status-dot] prod-eu-west connected | [icon:status-dot] Forwards 2 | k8x 0.1.0
                                                      ^ <button data-testid="port-forward-badge"
                                                        aria-label="2 active port forwards" aria-expanded>
n = 0: not rendered        n = 1: text "Forwards 1", aria-label "1 active port forward"
```

- Visible text = `Forwards` + count (tabular digits); `aria-label` = `activeForwardsLabel(n)` (B37). The `status-dot` uses the `ok` token (a state colour); the word and count carry the meaning. No dedicated icon exists and `Icon.tsx` is outside the 11-2 allowed files (Q-UX3).

### 2.7 Light theme

Same layout; only token values change (`k8x-light`), no per-theme branch or hex in components. Real rendering of dialog, list and badge in both themes is EVD-cs-11-port-forward-3 (deferred pre-demo).

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/portForward/PortForwardDialog.tsx` (new) | `{ namespace, pod, containers, onStart(args), onCancel, activeCount, onOpenList }`; `declaredPorts`, `parseLocalPort`, `parseRemotePort`; containers from the existing `describePod` (mock data in mock mode) | Inline non-modal panel `port-forward-dialog`: declared-port radios + free entry, local port, validation, starting/error frames, Cancel/Start; shows the pod name; no IPC of its own |
| `ui/src/components/portForward/PortForwardBadge.tsx` (new) | `{ count, onClick }`; `activeForwardsLabel` | Statusbar button `port-forward-badge`; renders nothing at 0 |
| `ui/src/components/portForward/PortForwardList.tsx` (new) | `{ forwards: PortForwardInfo[], ended, onStop, onDismiss }`; `localAddress`, `endedMessage` | Rows with counters, `Copy address`, `Stop`, ended rows + `Dismiss`, empty line |
| `ui/src/lib/portForward/portForward.ts` | `port_forward_start/stop/list`, `Channel<PortForwardEvent>` | The only caller of `port_forward_*` (frozen, design §4.1) |
| `ui/src/lib/commands/registry.ts`, `keybindings.ts` | — | `resource.portForward` descriptor and `shift+f` binding (frozen, design §4.2) |
| `ui/src/App.tsx` | registry handler `resource.portForward`, `rowActions.portForward`, forwards store (handles, infos, ended), `listPortForwards` | Opens the dialog, owns handles, calls `startPortForward(args, onEnded)`, refreshes after start/stop/ended/connect/disconnect, polls `listPortForwards` ≤ 1/s only while the list is open, renders the badge in the footer |
| `ui/src/index.css` | tokens | Only if layout needs new tokens (none expected; no hex outside tokens) |
| existing `Icon` | `warning`, `error`, `check`, `pending`, `status-dot` | No new icon (Q-UX3) |

## 4. States

- **resolving declared ports:** the dialog opens immediately from whatever `describePod` data is loaded; while it loads the radio area shows a one-line skeleton bar of the radio height (proposal), never a centered spinner. If it fails, the dialog behaves as 2.2 (free entry) with no extra error.

```
resolving declared ports (skeleton variant of 2.1)
|    | Port forward  web-0                                      |
|    | Remote port (in the pod)                                 |
|    |  [▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒]  <- skeleton bar, radio height       |
|    | Local port  [_______]  empty = any free port             |
|    | Listens on 127.0.0.1 only (this computer).               |
|    |                                  [Cancel]   [Start] (disabled) |
```
- **empty (no declared ports):** 2.2. **empty list:** 2.5, names the next action.
- **populated dialog:** 2.1; ports in spec order; container (≤ 63) and port names wrap with `min-width: 0`; the pod name (≤ 253) in the heading truncates in the middle with the full name in `title` and `aria-label` (checklist 1).
- **invalid input / starting / error per IpcError kind:** 2.3 / 2.4 — Forbidden, NotFound, Unknown (incl. `PodNotRunning`, timeout), IpcValidation (incl. port in use, caps), mock-mode text; retry = `Retry`.
- **active:** badge + list rows (2.5/2.6); counters refreshed ≤ 1/s only while the list is open; badge count from the store (B39).
- **ended:** reason row (2.5); badge decremented; list refreshed.
- **disconnected / context switched / permission denied:** a cluster disconnect or reconnect-replace ends the window's forwards with `clusterDisconnected` (B23): rows move to "ended" with the 2.5 text and the badge disappears at n = 0. The window's context picker does not touch forwards otherwise (DECISIONS #29/#34). Permission denied at start = 403 frame (2.4); revoked later = a `forbidden` ended row. Not connected: palette entry disabled by `clusterConnected`; the table is not shown, so `Shift+F` does nothing.
- **long data:** ≤ 8 forwards per window (backend cap) → no virtualization; the list scrolls inside a max-height. Long pod names truncate with the full value in `title`.
- **window reload/destroy:** the backend closes everything silently; the UI store restarts empty (B22).

## 5. Interaction

- **Mouse:** select a row, then press `Shift+F` or use the palette; in the dialog click radios, fields, `Start`, `Cancel`; click the badge to open/close the list; `Copy address`, `Stop`, `Dismiss`.
- **Keyboard (all actions reachable):** `Shift+F` on the selected row; palette `> Port Forward`. Dialog: focus lands on the first checked remote-port radio (or the `other` field when none); arrows move within the radio group; Tab order radios → other field → local port → `Active forwards` link → Cancel → Start; `Enter` = Start (when valid), `Esc` = Cancel (no IPC) with focus back on the table row (proposal; focus details not pinned). Badge is a button (Tab/Enter/Space); `Esc` closes the list and returns focus to the badge. List rows: `Copy address`, `Stop`, `Dismiss` are buttons in DOM order.
- **Selection model / context menu:** none added; the dialog targets the pod selected through the existing CS-08a selection.
- **Confirm (checklist 4):** none for Start (Q2: no production confirmation). `Stop` has no confirm either: it closes a local listener the user created (proposal; Q-UX5).
- **Control states (checklist 5):**

| Control | default | hover | focus-visible | active | disabled |
|---|---|---|---|---|---|
| `Start` | the only accent button | hover fill | global 2 px accent outline | pressed fill | invalid field or starting; the visible message is the reason |
| `Retry` | neutral button | hover | global outline | pressed | while starting |
| `Cancel` | neutral | hover | global outline | pressed | never |
| radios / text fields | native, token-coloured | hover token | global outline | n/a | none |
| badge | neutral chip button | hover fill | global outline | pressed fill | never (not rendered at 0) |
| `Copy address` | neutral | hover | global outline | pressed | never |
| `Stop` | neutral (not accent, not red) | hover | global outline | pressed | while its stop is in flight |
| `Dismiss`, `Active forwards (n)` | neutral | hover | global outline | pressed | never |

- **Motion (checklist 7):** none; panels appear without animation; the `Copied` label change is the state feedback and stays visible under reduced motion.

## 6. Accessibility

- Dialog: `role="dialog"` (non-modal), `aria-label="Port forward <pod>"`; radios in a `role="radiogroup"` labelled `Remote port (in the pod)`; field errors via `aria-describedby`; start error `role="alert"`; `Starting…` and the no-ports note `role="status"`.
- Badge: `<button>` with `aria-label = activeForwardsLabel(n)` and `aria-expanded`; list `role="region"` `aria-label="Port forwards"`; ended rows `role="status"`; copy result in a polite live region (checklist 15).
- Every status = icon + text (`[icon:warning]`, `[icon:pending]`, `[icon:check]`, `[icon:status-dot]` + the word `Forwards`), never colour alone; icons `aria-hidden`.
- Focus visible on every control (global outline ≥ 3:1); contrast in both themes follows the CS-UI-Q1 token contract; 200 % zoom / minimum window size are EVD items.
- Keyboard-only pass: `Shift+F` → pick port → `Enter` → badge → list → `Copy address` → `Stop`, no pointer (EVD-3).

## 7. Untrusted content rendering

- Pod, container and port names, `IpcError` message/hint and reason tokens are React text nodes only — no `dangerouslySetInnerHTML`, no SVG from strings; a pod named `<b>x</b>` produces no element.
- The only clipboard value is `127.0.0.1:<localPort>` built by `localAddress(info)` from a `u16` — never cluster text, never a host from input.
- Long values truncate with the full value in `title` (pod heading, list row); error text wraps (checklist 1).
- No Secret/masked values appear here; forwarded bytes are never displayed or logged — only counts.
- Selection/copy (checklist 9): error and ended text is selectable; `user-select: none` only on chrome; IPC error text carries no tokens/URLs by design.

## 8. Test & evidence mapping

| Surface | Automated (frozen) | Evidence / unpinned |
|---|---|---|
| Dialog opens on `Shift+F`, pod name, no hint, no tab, nothing forwarded | `App.inspector.test.tsx` › `Shift+F opens the port-forward dialog for the selected pod` (B33) | — |
| `y` hint stays | `App.inspector.test.tsx` › `y shows a not-available hint and opens nothing` (B34) | — |
| Command, keybinding, cheat sheet | `registry.test.ts`, `registry.goto.test.ts`, `keybindings.test.ts`, `cheatsheet.test.ts` (B35, B36) | — |
| Mock text, request keys, stop, typed errors, list | `portForward.test.ts` (B25–B29) | — |
| Port parsing, declared ports, address/messages/badge label | `portForward.test.ts` (B30–B32) | — |
| Frames 2.1–2.4 (validation, starting, error kinds) | none pinned | implementer tests `components/portForward/*.test.tsx`; EVD-cs-11-port-forward-3 |
| Badge hidden at 0 / count / aria-label (B37) | indirect: unchanged `App.icons.test.tsx` | EVD-3 |
| List, copy address, stop, ended rows (B38, B39) | none pinned | EVD-3 |
| Light + dark screenshots, 200 % zoom, keyboard-only pass | — | EVD-cs-11-port-forward-3 (video ≤ 90 s, `deferred (pre-demo)`, DECISIONS #32) |
| Backend round trip, counters, pod deleted ⇒ `podNotFound` | kind e2e `e2e_kind_port_forward_*` | EVD-cs-11-port-forward-1 |

## 9. Out of scope / open questions

Out of scope: Inspector button; a dedicated "forward" icon; saved/persistent forwards; resume after reload; editing a running forward; opening the forwarded URL in a browser; UDP; confirm on Start; service/multi-pod targets.

Checklist self-check (`docs/agent/ui-quality-checklist.md`, `[doc]` items 1–11): 1 ✔ (heading truncation + title, wrapped errors, copy only the address); 2 ✔ (accent only `Start`, selection, focus, `ok` dot); 3 ✔ (reuses footer, `Icon`, neutral buttons; the chip-style badge button and inline panels are new surfaces — no existing statusbar badge pattern besides the mock chip); 4 **deviation** (Q-UX4); 5 ✔ (§5 table); 6 ✔ (one-line skeleton; empty states name the next action); 7 ✔ (no motion); 8 ✔ (token scale, mono for names/ports/numbers; counters are inline text, so "right-aligned numeric column" does not apply); 9 ✔; 10 ✔ (static heading + `IpcError` message/hint + `Retry`); 11 ✔ (SVG only; text-only buttons because no copy icon — Q-UX3).

Open questions:
- **Q-UX1:** Inspector header `Port Forward` button not added (would touch `inspector/*`, no test). If wanted, name the file in tasks.md.
- **Q-UX2:** no cancel IPC for a pending `port_forward_start`; `Cancel` while starting hides the dialog and a late success still registers (visible in the badge). Accept, or disable `Cancel` until the call returns (≤ 15 s)?
- **Q-UX3:** no "copy" or "port forward" icon exists and `Icon.tsx` is not an allowed 11-2 file: text-only buttons + `status-dot` are used. Add icons in a separate Zone C task, or allow `Icon.tsx` here?
- **Q-UX4:** checklist 4 (popovers via portal) vs ruling (inline unless clipped; ruling source not in design.md/DECISIONS.md) — spec owner to confirm or switch to a portal; the deviation is intentional meanwhile; the table's overflow may clip the inline panel.
- **Q-UX5:** `Stop` without confirmation and no production confirmation on Start (Q2) — confirm.
- **Q-UX6:** ended-message copy (§2.5) and the `parseLocalPort` message are proposals pinned only by substring (feature C4).
