# cs-10b-pod-exec — UI/UX

Follows `docs/vi/design/ui-shell.md` §2/§3 (zones, activities), §6.2–§6.4 (when-clauses, keybindings, focus), §8 (theme), §9 (untrusted content), §10 (a11y), §13.3 (confirm-stop), §16 (row keys + Inspector pod), §27 (CS-10a terminal) and `docs/vi/design/ipc-contract.md` §26. No IPC command or payload field is invented: the UI uses only `resource_pod_containers` (existing, via `api.podContainers`) and the five `pod_exec_*` commands / `PodExecEvent` / `ExecExit` of design.md §3.3 and §4 (`openPodExec`, `toTerminalEvent`, `execExitMessage`, `execContainers`). B-ids refer to `feature.md` §3. Statements marked **(proposal)** are the designer's suggestions where the frozen contract is silent; acceptance tests do not pin them. Icons are `[icon:name]` = inline `<svg data-icon="name" aria-hidden="true">` from the CS-ui-q1 `Icon` component (`warning` already exists; no new icon). Colour names are token names, not values. Nothing below claims the shell is "safe" or "isolated": exec is a write into the container (DECISIONS #37).

## 1. Placement

- Surface: **bottom zone** (ui-shell §2/§27), one tab per pod shell, next to the CS-10a terminal tabs and Logs tabs. A pod shell is a session (never "stale").
- Entry points (B41):
  - table: key `s` on the selected pod row → command `resource.shell` (`when: tableFocus`, `handledBy: "view"`). PodsTable already maps `s` → `"shell"`, so the `Shell (s) is not available yet` hint disappears once App passes `rowActions.shell`.
  - Inspector pod header: button `Shell` (`data-testid="inspector-shell"`, `aria-label="Open shell in pod <name>"`) in `ui/src/components/inspector/InspectorView.tsx`, next to the existing header actions.
  - command palette: `> Shell` (`resource.shell`, category `Resource`, enabled when `clusterConnected`, args `{namespace, name}`).
- Default keybinding: `s` (table only). No global chord. `workbench.focusMain` (`Ctrl/Cmd+Shift+M`, CS-10a) leaves the terminal as for local shells.
- The container/shell picker is a small **popover anchored to the trigger** (selected row or Inspector button; from the palette it anchors to the table), rendered through a portal. It is NOT a modal (checklist 4).
- New command ID: `resource.shell` only. New binding: `s` → `resource.shell`.

## 2. Mockup

### 2.1 Picker, pod with several main containers (dark theme `<html data-theme="k8x-dark">`)

```
+--------------------------------------------------------------------------+
| zone-main: PodsTable                                                     |
|  NAME          READY  STATUS    ...                                      |
|  web-0         2/2    Running   ...   <- selected row (accent = selection)|
|    +-------------------------------------+                               |
|    | PodExecPicker   role="dialog"       |  data-testid="pod-exec-picker"|
|    | Shell in web-0                      |  (aria-label, name as text)   |
|    | Container                           |                               |
|    |  (o) app        <- default          |  radio group, mono names      |
|    |  ( ) sidecar                        |                               |
|    | Shell                               |                               |
|    |  (o) /bin/sh    (default)           |                               |
|    |  ( ) /bin/bash                      |                               |
|    |        [Cancel]   [Open shell]      |  Open shell = primary (accent)|
|    +-------------------------------------+                               |
+--------------------------------------------------------------------------+
```

- `(o)` / `( )` are native `<input type="radio">`, not glyph icons. Default container = `execContainers().defaultName`; default shell = `DEFAULT_EXEC_SHELL` (`sh`). Init and ephemeral containers are not listed (B40, DECISIONS #37). **(proposal)** static hint under the shell group: `bash is not installed in every image; if it is missing you can reopen with /bin/sh.`
- Pod with ONE main container: design §4.2 shows the picker only when there is more than one main container, so the shell opens directly with `/bin/sh` and bash cannot be chosen — see §9 Q-UX2.

### 2.2 Live pod shell, dark theme

```
+--------------------------------------------------------------------------+
| zone-main ...                                                            |
+==========================================================================+
| zone-bottom: TabStrip                                                    |
| [Logs web-0 x] [Terminal x] [web-0 · app  x]                [+ Terminal] |
|                               ^ active tab (title = pod · container)     |
+--------------------------------------------------------------------------+
| TerminalView (exec)  <section class="terminal-view" data-testid="terminal-view">
|  (no pin banner, no "About terminal pinning": no overlay for pod exec)   |
| +----------------------------------------------------------------------+ |
| | terminal-host (xterm.js, DOM renderer, theme from --color-* tokens)  | |
| | / # stty size                                                        | |
| | 30 120                                                               | |
| | / # _                                                                | |
| +----------------------------------------------------------------------+ |
+--------------------------------------------------------------------------+
```

- Same xterm host, tokens, font and rules as CS-10a (§2.1 there): colours from tokens via `getComputedStyle`, no hex in components, DOM renderer, OSC 8/52 off, ack only after xterm parsed the bytes (B43).

### 2.3 Live pod shell, light theme (`k8x-light`)

```
| [web-0 · app  x]                                            [+ Terminal] |
| +----------------------------------------------------------------------+ |
| | light background token, dark foreground token, ANSI palette re-read  | |
| | from the light tokens on theme change (same rule as CS-10a)          | |
| | / # id                                                               | |
| | uid=0(root) gid=0(root)                                              | |
| +----------------------------------------------------------------------+ |
```

- Only token values change; no per-theme branch in the component. Real rendering in both themes is EVD-cs-10b-pod-exec-3 (deferred).

### 2.4 Opening

```
| [web-0 · app  x]   (tab exists as soon as the picker is confirmed)       |
| +----------------------------------------------------------------------+ |
| | terminal-host: empty while `pod_exec_open` is in flight (<= 30 s)    | |
| +----------------------------------------------------------------------+ |
```

- No spinner/skeleton (the content shape is the xterm host, as CS-10a). **(proposal)** if there is no first output after 1 s, show a one-line `role="status"` text `Connecting to web-0 (app)…` above the host, removed on the first `output` event. Not pinned by a test.

### 2.5 Exit banners (one per `ExecExit` kind; order inside the view: error banner, exit banner, xterm host)

```
exited, code 3                              data-testid="terminal-exit-banner"
+--------------------------------------------------------------------------+
| Shell exited (code 3)                    [Reopen]  data-testid="terminal-reopen"
| terminal-host: last output stays visible (read-only)                     |
+--------------------------------------------------------------------------+

shellNotFound (shell = bash)                 role="status"
+--------------------------------------------------------------------------+
| [icon:warning] Shell not found                                           |
| /bin/bash was not found in this container. Open with /bin/sh instead?    |
|                          [Open with /bin/sh]   [Reopen]                  |
+--------------------------------------------------------------------------+

shellNotFound (shell = sh)
| [icon:warning] Shell not found                                           |
| /bin/sh was not found in this container.                       [Reopen]  |

connectionLost
| [icon:warning] Connection lost                                           |
| The connection to the pod was lost.                            [Reopen]  |

failed (reason token "InternalError"; reason null => "unknown error")
| [icon:warning] Shell ended with an error                                 |
| The shell ended with an error: InternalError.                  [Reopen]  |
```

- The message line is what `execExitMessage(exit, shell)` returns (B39). For `exited` it returns `null`, and the banner shows only `Shell exited (code N)` (or `Shell exited` when the code is `null`) as in CS-10a. `Reopen` starts a NEW session in the same tab with the same container and shell; `Open with /bin/sh` does the same with `shell: "sh"` (B18, B45). After the exit event the tab's "live session" mark is cleared (`onSession(id, null)`), so closing it needs no confirm (B44).
- Title text + `[icon:warning]` carry the meaning, never colour alone (checklist D3). `connectionLost` is also the expected outcome of `close_cluster` on a cluster disconnect/replace (feature.md §4).

### 2.6 Open failure (no session started)

```
Forbidden                                  data-testid="terminal-error", role="alert"
+--------------------------------------------------------------------------+
| [icon:warning] Cannot open a shell in web-0 (app)                        |
| <IpcError message>                                                       |
| <hint> e.g. needs `pods/exec` in namespace shop; check with              |
|        kubectl auth can-i create pods/exec -n shop                       |
|                                                       [Reopen]           |
+--------------------------------------------------------------------------+

NotFound (pod gone, or cluster not connected) / Unknown (timeout, transport) /
IpcValidation (bad name, cap 8/window or 16/process): same frame, message + hint = IpcError text

Mock mode (browser without Tauri)
| [icon:warning] Pod shell needs the k8x desktop app.                      |
```

- The heading is static text; the body is the typed `IpcError` message/hint rendered as a React text node, verbatim (B36). The UI does not interpret kinds beyond showing the text. `Reopen` re-runs `openPodExec` with the same arguments. For the cap error the next step is to close another shell tab (the backend text names the cap).

### 2.7 Close a live pod shell (existing alertdialog, terminal copy)

```
+------------------------------------------------+  data-testid="confirm-stop-session"
| Stop this terminal?                            |  role="alertdialog" aria-modal
| Closing this tab ends the shell in web-0 (app).|  (proposal copy; target as text)
|            [Cancel]  [Stop and close]          |  confirm-cancel / confirm-stop
+------------------------------------------------+
```

- Reuses the CS-10a/CS-15 dialog (ui-shell §13.3) with the same test ids; the body names the remote target because closing ends the user's remote work. Exited tabs close without it (B44).

### 2.8 Empty / not available

```
No main container (all init/ephemeral)  - inline notice at the popover anchor, role="status":
| This pod has no container you can open a shell in.                       |

Not connected:  palette entry `Shell` is disabled (when clusterConnected); the pod table is
not shown, so `s` does nothing.
Pod not Running: no pre-check (no IPC tells the UI the phase beyond the table); the API
server answers and the open-failure frame (2.6) shows the typed error.
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/terminal/PodExecPicker.tsx` (new) | `{ namespace, pod, containers: PodContainers, onConfirm({container, shell}), onCancel }`; `execContainers`, `DEFAULT_EXEC_SHELL`; containers from `api.podContainers` (`resource_pod_containers`) | Popover: container radio group (main only), shell radio group (`sh` default, `bash`), Cancel / Open shell; focus + keyboard; no IPC of its own |
| `ui/src/components/terminal/TerminalView.tsx` | existing `{ activity, visible, onSession }`; for exec: `openPodExec`, `write/resize/ack/close`, events via `toTerminalEvent` → `reduceTerminalEvent`, `execExitMessage` | Same xterm/credit/seq logic as CS-10a; exec variant opens via `openPodExec`, shows no pin banner / About, shows exit + error banners, `Reopen`, `Open with /bin/sh`. **How the activity carries the pod target is unfrozen — §9 Q-UX1** |
| `ui/src/lib/terminal/podExec.ts` | `pod_exec_open/write/resize/ack/close`, `Channel<PodExecEvent>` | The only caller of `pod_exec_*` (frozen, design §4.1); mock mode rejects with `POD_EXEC_NEEDS_DESKTOP`; request = 7 keys only |
| `ui/src/lib/commands/registry.ts`, `keybindings.ts` | — | `resource.shell` descriptor (mutating, `agentAllowed:false`) and `s` binding (frozen, design §4.2) |
| `ui/src/components/inspector/InspectorView.tsx` | `onShell?: () => void` (proposal prop name) | Header button `Shell` (B41) |
| `ui/src/App.tsx` | registry handler `resource.shell`, `rowActions.shell`, shell store (`setSession`) | Resolves containers, shows the picker or opens directly, creates the bottom-zone tab (keep-mounted rule of CS-10a), reuses `confirm-stop-session` with terminal copy for exec tabs |
| `ui/src/index.css` | tokens | `.terminal-view` classes reused; picker layout classes only if needed; no hex outside tokens |
| existing `Icon` (CS-ui-q1) | `warning` | Banner icon; no new icon |

## 4. States

- **resolving containers:** between `s` and the picker/open, `resource_pod_containers` is one call; no UI until it returns **(proposal)**; on error its `IpcError` is shown as in 2.6 (heading `Cannot open a shell in <pod>`).
- **opening:** 2.4.
- **live:** 2.2 / 2.3. No pin banner, no About.
- **exited / shellNotFound / failed / connectionLost:** 2.5; last output stays visible and selectable (read-only).
- **open error per kind:** 2.6 — Forbidden, NotFound (pod or not connected), Unknown (timeout/transport), IpcValidation/cap; mock-mode text.
- **empty (no main container):** 2.8; no IPC.
- **populated picker:** names in mono, spec order, default pre-selected. Container names ≤ 63 chars are shown in full (wrap, `min-width: 0`); the pod name (≤ 253) in the heading truncates in the middle with the full name in `title` and `aria-label` (checklist 1).
- **tab title:** `<pod> · <container>` **(proposal)** truncated with ellipsis, full text in tooltip; a second shell to the same target gets `· 2` (lowest unused number), as `Terminal · 2` in CS-10a.
- **disconnected / context switched / permission denied:** a window disconnect or reconnect-replace aborts its shells (`close_cluster`): the tab shows `Connection lost` + `Reopen`. Reopen after reconnect uses the new connection; while not connected the `NotFound` text is shown. The window's context picker does not touch open shells otherwise (DECISIONS #29/#34). Permission denied = 403 frame (2.6).
- **long data / output flood:** xterm owns scrollback; credit window 256 KiB (backend) + 64 KiB UI ack threshold keep the webview responsive; data written verbatim, nothing truncated by k8x (as CS-10a). Many shells: cap 8 per window / 16 per process → 2.6 validation frame.
- **hidden (panel toggled / tab inactive):** `visible=false` keeps the session (no close, no dispose); on show → fit + `pod_exec_resize` (as CS-10a).
- **window reload / destroy:** shells are aborted by the backend (`close_window`); nothing to restore.

## 5. Interaction

- **Mouse:** select a row, then click Inspector `Shell`; picker: click radios, `Open shell`, `Cancel`; click a tab / its `x`; click into xterm to focus; `Reopen` / `Open with /bin/sh` buttons.
- **Keyboard (all actions reachable):** `s` on the selected row (`resource.shell`); palette `> Shell`; Inspector `Shell` is a button (Tab/Enter/Space). Picker: focus lands on the first checked container radio, arrow keys move within a group, Tab moves between groups and buttons, `Enter` = `Open shell`, `Esc` = `Cancel` (no IPC) and focus returns to the trigger **(proposal; focus details not pinned)**. After open, focus moves to the xterm host; after `Reopen`, focus returns to xterm. Keystrokes inside the terminal go to the remote shell; `Ctrl/Cmd+Shift+M` leaves it (CS-10a).
- **terminalFocus:** inside `.terminal-view` the CS-10a rule applies (`inputFocus = tableFocus = false`; table letters including `s` go to the shell and are not handled).
- **Selection model / context menu:** none added. The shell targets the pod selected in the existing CS-08a selection.
- **Confirm (checklist 4):** only the existing `confirm-stop-session` alertdialog for closing a live shell (destructive, reused, not new). The picker is a popover, not a modal; it renders via a portal; focus target = the first checked container radio. Exec itself has no extra prod confirmation (DECISIONS #37) — §9 Q-UX3.
- **Control states (checklist 5):**

| Control | default | hover | focus-visible | active | disabled |
|---|---|---|---|---|---|
| Inspector `Shell` (`inspector-shell`) | neutral button tokens, text `Shell` | hover token fill | CS-ui-q1 global 2 px accent outline | pressed token fill | not rendered while no cluster is connected (the Inspector needs a connected cluster); no other disabled state **(proposal)** |
| `Open shell` | primary button (the only accent button) | hover fill | global outline | pressed fill | disabled while no container is listed, with the 2.8 notice as the reason |
| `Cancel` | neutral | hover | global outline | pressed | never |
| radios | native, token-coloured | hover token | global outline | n/a | none (non-selectable containers are not listed) |
| `Reopen` / `Open with /bin/sh` | neutral buttons | hover | global outline | pressed | disabled while a reopen is in flight **(proposal)** |
| `+ Terminal`, tab `x`, confirm buttons | existing | existing | existing | existing | existing |

- **Motion (checklist 7):** no new motion; popover appears/disappears without animation **(proposal)**.

## 6. Accessibility

- Picker: `role="dialog"` (non-modal) with `aria-label="Shell in <pod>"`; radios in `role="radiogroup"` with `aria-labelledby` = the `Container` / `Shell` labels; the hint is `aria-describedby`.
- Banners: exit / shell-not-found / lost use `role="status"` (polite); open failure uses `role="alert"`. Each has `[icon:warning]` (`aria-hidden`) + a text title; never colour alone.
- Tab: title as text; `aria-label` = full `<pod> · <container>` when truncated. Inspector button `aria-label="Open shell in pod <name>"`.
- xterm: its helper textarea gets focus; screen-reader support is whatever xterm 6 provides (as CS-10a; not pinned).
- Focus visible on every control (global outline ≥ 3:1); banner text on tints follows the CS-ui-q1 token contrast tests in both themes; 200 % zoom / minimum window size (`min-width: 0`, refit on resize) are EVD items.
- Keyboard-only pass: `s` → picker → Open shell → type → `Ctrl/Cmd+Shift+M` → close with confirm, no mouse (EVD-3).

## 7. Untrusted content rendering

- **Terminal output** only via `term.write(data)` inside xterm: escape sequences are interpreted by xterm, never inserted as HTML; no `dangerouslySetInnerHTML`; data written verbatim, never logged (B43). OSC 8 links are never opened; OSC 52 off (CS-10a).
- **Cluster-sourced strings** — pod, container, namespace, `IpcError` message/hint, reason token — are React text nodes only; a pod named `<b>x</b>` produces no element. Long values: truncate with a full-value tooltip where one line is needed (tab title, picker heading), wrap in banners (checklist 1).
- **Masking:** k8x does not mask the remote shell's output (it is the user's own session; `cat` of a mounted Secret prints it exactly as `kubectl exec` would). Secret values elsewhere in the UI keep their masking rules; nothing here reveals them. Output redaction is out of scope (as CS-10a).
- **Selection/copy (checklist 9):** banner/error text is selectable (chrome-only `user-select: none`); xterm selection/copy is xterm's. IPC error text carries no tokens/URLs by design (design §3.1).

## 8. Test & evidence mapping

Frozen UI tests (`file › it`; B from feature.md):

| State / behaviour | Test | B |
|---|---|---|
| mock mode, request keys, early events, close, typed IpcError | `podExec.test.ts` — `rejects with POD_EXEC_NEEDS_DESKTOP and never calls IPC`, `sends exactly the 7 request keys, one Channel, and delivers early events in order`, `write / resize / ack / close use the session id; close is idempotent and cuts delivery`, `a typed IpcError (e.g. RBAC 403) is rethrown verbatim and nothing is delivered` | B33–B36 |
| default shell, reducer mapping, exit messages, container list | `podExec.test.ts` — `default shell is /bin/sh`, `toTerminalEvent maps onto the CS-10a reducer contract`, `execExitMessage explains non-normal endings`, `execContainers lists main containers only and picks the default` | B37–B40 |
| descriptor, agent refusal, only mutating command | `registry.test.ts` — `resource.shell: Resource, pod args, agent-forbidden, no CLI form (CS-10b)`, `the only mutating command is resource.shell (CS-10b planner edit, design §4.2)`, evolved `only switchContext and toggleTerminal are closed to agents …` | B24, B25 |
| `s` binding | `keybindings.test.ts` — `binds exactly the frozen chords` (evolved) | B26 |
| xterm rules reused (ack after parse, OSC 8 off, post-unmount guard) | CS-10a `TerminalView.test.tsx` (unchanged) | B43 |

Implementer-written tests (allowed by tasks.md: `PodExecPicker.test.tsx` and App wiring; names are suggestions): picker lists main containers only and preselects the default; shell defaults to `/bin/sh`; Enter confirms `{container, shell}`; Esc cancels with no open (B41, B42). App: `s` on a pod row opens the picker or opens directly for one container; Inspector `Shell` calls the same handler; exited tab closes without confirm, live tab asks (B41, B44).

Not covered by a UI test (review + EVD-3): exit/error banner rendering and `Open with /bin/sh` (B45, B46), tab title and truncation, light/dark appearance, 200 % zoom, focus targets, keyboard-only pass.

Evidence (DECISIONS #32 — GUI evidence deferred until the first demo; `docs/agent/04-evidence.md`):
- **EVD-cs-10b-pod-exec-1** — `just it "-E 'test(e2e_kind_exec)'"` log (mandatory).
- **EVD-cs-10b-pod-exec-2** — `just check`, `just ui-check`, `just guard` logs (mandatory).
- **EVD-cs-10b-pod-exec-3** (GUI) — **`deferred (pre-demo)`**: video ≤ 90 s in k8x-dark and k8x-light: row `s` → picker → shell → `stty size` after resize → `exit 3` banner; bash-missing banner with `Open with /bin/sh`; RBAC 403 frame; keyboard-only pass; 200 % zoom.

## 9. Out of scope / open questions

Out of scope (feature.md §8): ephemeral/debug and init containers, arbitrary command, shell fallback chain, prod confirmation, agent exec, port-forward, file copy, auto-reconnect, persisted shell setting, any pin/overlay UI.

**Self-check against the `[doc]` items of `docs/agent/ui-quality-checklist.md` — deviations and gaps:**

- 1 (long strings): handled (tab title and picker heading truncated with tooltip + `aria-label`; banners wrap). No copy control added; no deviation.
- 2 (accent): only `Open shell`, selection and focus. OK.
- 3 (reuse): reuses TabStrip, `Icon`, alertdialog, xterm host, native radios. **New pattern:** the anchored popover picker — see Q-UX2.
- 4 (modal last resort): picker is a non-modal popover; only the existing confirm for closing a live shell is modal. Focus target and portal named. OK.
- 5 (control states): table in §5. **Gap:** disabled/not-rendered rule for Inspector `Shell` is a proposal.
- 6 (loading/empty): no skeleton by design (the xterm host is the content shape); status line after 1 s is a proposal; the empty notice names the next action only weakly — Q-UX4.
- 7 (motion): none new. OK.
- 8 (type scale): tokens only; mono for pod/container names and shell paths. OK.
- 9 (selectable): banner/error text selectable. OK.
- 10 (errors): each frame says what broke (heading), why (backend message) and next step (hint / `Reopen`), by `IpcError` kind. **Gap:** the next step relies on the backend hint; kinds without a hint (`Unknown`) show only the static backend text + `Reopen`.
- 11 (icons): only `[icon:warning]` (existing inline SVG), `aria-hidden`, with text. Radios are native inputs, not glyphs. OK.

**Open questions:**

- **Q-UX1 (blocking 10b-2 code; planner decision):** how an exec tab is represented and how `TerminalView` receives the pod target. CS-10a `TerminalViewProps` = `{activity, visible, onSession}` with a context/namespace pin; design §4 / tasks.md say only "accept a pod-exec session via `toTerminalEvent`, no pin banner". Needed: the activity shape (reuse `kind: "terminal"` with an exec target vs a new kind), where `{namespace, pod, container, shell}` live, how `Reopen` / `Open with /bin/sh` change `shell`, and whether `closeRequiresConfirm` / `activityTitle` get an exec branch. The `TerminalView` row in §3 is provisional.
- **Q-UX2:** bash for a one-container pod. Design shows the picker only when > 1 main container, yet offers a shell choice; a one-container pod would never offer bash. Options: (a) always show the popover (one extra Enter); (b) Shift+`s` or the palette entry shows it; (c) leave as is. Not chosen here (feature.md B41/B42 follow design literally).
- **Q-UX3:** no confirmation and no "prod" marker for exec (DECISIONS #37, design Q3): the only mutating command has no friction beyond the popover; revisit with context colours/UXR. Recorded, not a deviation.
- **Q-UX4:** exact wording of banner headings, picker hint and empty notice is a proposal; only `execExitMessage` fragments and `POD_EXEC_NEEDS_DESKTOP` are pinned.
- **Q-UX5:** tab title format `<pod> · <container>` and numbering are proposals (design §4.2 only says "tab title"); pod names can be 253 chars.
- **Q-UX6:** Inspector button wiring (prop on `InspectorView` vs registry) is a proposal; this document names `InspectorView.tsx` as tasks.md requires.
- **Q-UX7:** no IPC lets the UI know a pod's phase before opening, so no pre-check is added; the API error is shown. Confirm that is intended.
