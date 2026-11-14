# cs-10a-local-shell — UI/UX

Follows `docs/vi/design/ui-shell.md` §2/§3 (zones), §6.2-§6.4 (when-clauses, keybindings, focus), §8 (theme), §9 (untrusted content), §10 (a11y), §13.3 (confirm-stop fallback), §27 (this change), and `docs/vi/design/ipc-contract.md` §26. No IPC command or payload field is invented: the UI uses only `terminal_open/write/resize/ack/close` and `TerminalEvent`/`PinStatus` from `bindings.ts` (design.md §3.3, §4). B-ids refer to `feature.md` §3. Statements marked **(proposal)** are the designer's suggestions where the frozen contract is silent; acceptance tests do not pin them. The pin is **best-effort**; no copy or wireframe below says "isolated", "sandboxed" or "guaranteed".

## 1. Placement

- Surface: **bottom zone** (ui-shell §2), a new tab of activity kind `terminal` (a session kind, so it is never "stale"). Each terminal is one tab in the bottom tab strip.
- How the user gets there:
  - command palette `> Toggle Terminal` (`workbench.toggleTerminal`, enabled when a cluster is connected). It opens the FIRST terminal (tab `Terminal`) pinned to the window's `clusterId` + namespace (`*` ⇒ the context's own namespace). It never opens a second shell: with a terminal already open it shows the panel and focuses the most recently active terminal, or hides the panel when focus is already inside a terminal (B100).
  - button `+ Terminal` in the bottom zone (`data-testid="terminal-new"`, `aria-label="New terminal"`) opens another shell as `Terminal · 2`, `Terminal · 3`, … (lowest unused number among terminal tabs with the same pin) (B101).
  - escape hatch from the terminal to the main area: `Ctrl/Cmd+Shift+M` (`workbench.focusMain`, `when: terminalFocus`) (B96, B104).
- The empty bottom zone is not rendered (CS-18a), so the first terminal always comes from the palette.
- Default keybinding for `workbench.toggleTerminal`: **none** in 10a (needs chord support; B95). `workbench.togglePanel` (`mod+j`) and `mod+shift+y` keep working and never stop a shell (B102).
- New command IDs: `workbench.toggleTerminal`, `workbench.focusMain`. New binding: `mod+shift+m` → `workbench.focusMain`.

## 2. Mockup

Icons are `[icon:name]`: inline `<svg data-icon="name" aria-hidden="true">` from the CS-ui-q1 `Icon` component (`warning`, `info`), coloured by `currentColor` from a token class; never a glyph. The ASCII `+` in `+ Terminal` and the `·` in `Terminal · 2` are text characters, not icons (checklist 11). Colour names are token names (`text-warn`, `text-info`, `bg-panel`, …), not values. Text in boxes is illustrative unless it appears in a test (banner copy, `About terminal pinning`, `Shell exited (code N)`, `Reopen`, `+ Terminal`, `Terminal`, `Terminal · 2`).

### 2.1 Terminal panel, pin applied, dark theme (`<html data-theme="k8x-dark">`)

```
+--------------------------------------------------------------------------+
| ... main zone (pods table) ...                                           |
+==========================================================================+
| zone-bottom: TabStrip                                                    |
| [Terminal  x] [Terminal · 2  x]                         [+ Terminal]     |
|   ^ active tab (accent only on selection)                 terminal-new   |
+--------------------------------------------------------------------------+
| TerminalView  <section class="terminal-view" data-testid="terminal-view">|
|  (no pin banner while applied)                                           |
|  > About terminal pinning            <details data-testid="terminal-about">|
| +----------------------------------------------------------------------+ |
| | terminal-host (xterm.js, DOM renderer, theme from --color-* tokens)  | |
| | PS C:\> kubectl config current-context                               | |
| | prod-eu-west                                                         | |
| | PS C:\> _                                                            | |
| +----------------------------------------------------------------------+ |
+--------------------------------------------------------------------------+
| statusbar                                                                |
+--------------------------------------------------------------------------+
```

- xterm background/foreground/cursor/selection and the 16 ANSI colours come from CSS tokens read with `getComputedStyle` (no hex in components); the font is the existing mono token; no WebGL addon. The panel is a bottom zone like Logs; there is no new chrome besides `+ Terminal`, the banners and the `<details>`.
- Order inside `TerminalView` (design.md §4.2): pin banner, error banner, exit banner, `About terminal pinning`, xterm host.

### 2.2 Same panel, light theme (`<html data-theme="k8x-light">`)

```
+--------------------------------------------------------------------------+
| [Terminal  x] [Terminal · 2  x]                         [+ Terminal]     |
+--------------------------------------------------------------------------+
| > About terminal pinning                                                 |
| +----------------------------------------------------------------------+ |
| | terminal-host: light background token, dark foreground token,        | |
| | ANSI palette re-read from the light tokens when the theme changes    | |
| | PS C:\> kubectl config current-context                               | |
| | prod-eu-west                                                         | |
| +----------------------------------------------------------------------+ |
+--------------------------------------------------------------------------+
```

- Only token values change; `TerminalView` has no per-theme branch. Banner text and focus ring contrast follow the CS-ui-q1 token contrast tests (text tokens >= 4.5:1 on the surfaces and warn/info tints; focus ring >= 3:1). Real xterm rendering in both themes is EVD-cs-10a-1 (deferred). **(proposal)** if the theme flips while a terminal is open, rebuild the xterm `theme` from the tokens (not pinned by a test).

### 2.3 Pin banners (one wireframe per kind; text is frozen by `pin.test.ts`)

```
Pin lost - overlay removed        (tone warning; proposal: text-warn on a warn tint, [icon:warning])
+--------------------------------------------------------------------------+
| [icon:warning] Pin lost                       role="status"              |
| The pinned kubeconfig overlay was removed — kubectl now uses your        |
| default context.                              data-testid="terminal-pin-banner" |
+--------------------------------------------------------------------------+

Pin lost - overlay unreadable     (warning)
| [icon:warning] Pin lost                                                  |
| The pinned kubeconfig overlay was changed and can no longer be read.     |

Pin lost - current-context unset  (warning)
| [icon:warning] Pin lost                                                  |
| current-context was unset in this terminal — kubectl falls back to your  |
| kubeconfig.                                                              |

Context changed in terminal       (tone info; proposal: text-info on an info tint, [icon:info])
| [icon:info] Context changed in terminal                                  |
| This terminal now uses prod-eu (namespace payments). The window context  |
| is unchanged.                         (namespace null => "namespace from your kubeconfig") |

Pin not applied - WSL shell       (warning)   NOT REACHABLE IN 10a
| [icon:warning] Pin not applied                                           |
| WSL shells do not inherit KUBECONFIG — this terminal uses WSL's own      |
| kubeconfig.                                                              |
```

- `applied` / unknown ⇒ no banner (the banner disappears when a later `pin` event says `applied`) (B72, B85).
- The WSL banner is documented for the frozen contract but is **not reachable in 10a**: `default_shell()` never returns a WSL launcher and a `wsl` typed inside PowerShell is undetectable (feature.md §9).
- Title and icon carry the meaning, not colour alone (checklist D3): `[icon:warning]` + `Pin lost`, `[icon:info]` + `Context changed in terminal`.
- The `<context>` in `Context changed in terminal` is read-back data rendered as a React text node (B75, B85).
- A banner does not stop the shell: the terminal keeps working, `kubectl` simply uses what the shell's `KUBECONFIG` now resolves to.

### 2.4 `About terminal pinning` (always present, collapsed by default)

```
| v About terminal pinning                       <details data-testid="terminal-about"> |
|   PIN_BEST_EFFORT_NOTE  (contains "best-effort")                         |
|   kubectl config commands that still edit your kubeconfig file:          |
|     - kubectl config set-context ... (on a context defined in your file) |
|     - kubectl config set-credentials ... (on a user defined in your file)|
|     - kubectl config rename-context ...                                  |
|     - kubectl config unset current-context  (drops the pin)              |
|   PIN_TOOLS_NOTE: kubectl verified; helm and k9s expected; other clients |
|     untested; kubectx fails closed with several kubeconfig files;        |
|     credentials typed with set-credentials stay in the overlay until the |
|     session ends and may be captured by backups.                         |
```

- Content = `PIN_BEST_EFFORT_NOTE`, every `PIN_USER_FILE_COMMANDS` item and `PIN_TOOLS_NOTE` (B76-B78, B86); exact wording is the implementer's, constrained by those tests. The list is of **commands**; the verified behaviour table is in feature.md §3 ("Which `kubectl config` commands still modify the user's files"): `use-context` and `set-credentials <new user>` write the overlay, `set-context`/`set-credentials` on entries from the user's file and `rename-context` write the user's file, `unset current-context` writes nothing new but drops the pin. **(proposal)** word the `unset current-context` item as "drops the pin" (the list is shared with the file-editing commands for test reasons).
- The disclosure is a native `<details>`/`<summary>`: keyboard operable (Enter/Space), no modal.

### 2.5 Shell exited

```
+--------------------------------------------------------------------------+
| Shell exited (code 2)                                  [Reopen]          |
|                                       data-testid="terminal-reopen"      |
| > About terminal pinning                                                 |
| +----------------------------------------------------------------------+ |
| | terminal-host: last output stays visible (read-only)                 | |
| +----------------------------------------------------------------------+ |
+--------------------------------------------------------------------------+
```

- `code null` ⇒ `Shell exited` (no number). `Reopen` starts a NEW shell in the same tab (new overlay). `onSession(activity.id, null)` clears the "live session" mark, so closing the tab no longer asks for confirmation (B87).

### 2.6 Open failure / mock mode

```
+--------------------------------------------------------------------------+
| [icon:warning] The terminal needs the k8x desktop app.                   |
|                                       data-testid="terminal-error"       |
| (or the IpcError message as text, e.g. "context <x> is not in your kubeconfig") |
| > About terminal pinning                                                 |
| (xterm host empty; no session)                                           |
+--------------------------------------------------------------------------+
```

- Mock mode (browser/dev without Tauri) shows `TERMINAL_NEEDS_DESKTOP`; a typed `IpcError` shows its message as text (B90). **(proposal)** also offer `Reopen`-like retry by closing and reopening the tab; the frozen contract defines no retry button for errors.

### 2.7 Multiple terminals and zone behaviour

```
Bottom zone, two terminals, second active:
[Terminal  x] [Terminal · 2  x]   [+ Terminal]
              ^ active

 - Both TerminalViews stay mounted. The inactive one is inside a wrapper with the `hidden` attribute (visible=false).
 - Switching tabs, opening a Logs tab, or toggling the panel (mod+j / mod+shift+y / Toggle Terminal)
   does NOT close a shell. The zone with >= 1 terminal tab stays in the DOM with `hidden`.
 - Context badge on a tab pinned to a context that differs from the window (session kind => never stale).
 - Moving a terminal tab to another zone remounts it => the shell restarts (Q8).
 - Close x on a live terminal => confirm-stop-session (see 4/5).
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/terminal/TerminalView.tsx` | `{ activity, visible, onSession }`; `openTerminal` (`terminal_open`), `write/resize/ack/close`; Channel events `output` / `pin` / `exit` | Owns one session: mount ⇒ open, unmount ⇒ close + `term.dispose()`; xterm (`@xterm/xterm` 6.0.0 + `@xterm/addon-fit` 0.11.0, DOM renderer); renders pin banner, error banner, exit banner + `Reopen`, `About terminal pinning`, host |
| `ui/src/lib/terminal/ipc.ts` | `terminal_open/write/resize/ack/close`, `Channel<TerminalEvent>` | The only caller of `terminal_*` (DECISIONS #14 adapter, documented exception to `lib/api.ts`, Q9); mock mode rejects with `TERMINAL_NEEDS_DESKTOP`; request carries `contextName`, `namespace`, `cols`, `rows` only |
| `ui/src/lib/terminal/session.ts` | `TerminalEvent` | Pure reducer: `seq` de-dup, write-verbatim, credit ack at >= 64 KiB, exit handling, events after exit ignored |
| `ui/src/lib/terminal/pin.ts` | `PinStatus` | Pure copy: `pinBanner`, `PIN_BEST_EFFORT_NOTE`, `PIN_USER_FILE_COMMANDS`, `PIN_TOOLS_NOTE` |
| `ui/src/lib/terminal/focus.ts` | event target | `terminalFocusOf(target)`: inside `.terminal-view` ⇒ true |
| `ui/src/App.tsx` | registry handlers, shell store (`setSession`) | Wires `workbench.toggleTerminal` / `workbench.focusMain`; `terminalFocus` in `whenContextOf` (forces `inputFocus = tableFocus = false`); `+ Terminal` button + `Terminal · N` targets; renders `TerminalView` for every terminal tab (keep-mounted rule); terminal tabs never go through the logs `sessions.dispose` |
| `ui/src/index.css` | tokens | `.terminal-view` classes only; no hex outside tokens |
| existing inline `alertdialog` in `App.tsx` (`confirm-stop-session`, `confirm-cancel`, `confirm-stop`) | `closeRequiresConfirm` | Reused for closing a live terminal tab; no new dialog. Today its copy is logs-specific (`Stop log stream`, `Stop streaming logs?`), so App must give terminal activities terminal copy (proposal below) |
| existing `Icon` (CS-ui-q1) | `warning`, `info` | Banner icons; no new icon, no glyph |

## 4. States

- **opening:** empty xterm host while `terminal_open` is in flight (no spinner, no skeleton; the shell prompt appears within a second). **(proposal)** no text before the first output.
- **live, pin applied:** shell, no banner, `About` collapsed.
- **pin lost / switched / not applied:** banners in 2.3; the shell stays usable.
- **exited:** banner `Shell exited (code N)` + `Reopen` (2.5).
- **open error:** `terminal-error` text (2.6); no retry control besides closing/reopening the tab **(proposal)**.
- **empty (no terminal tab):** no bottom zone (CS-18a); the next action is `> Toggle Terminal` in the palette. **(proposal)** none else.
- **disconnected / context switched in the window:** the terminal's pin is the context captured when it opened; the window's context picker changing later does not touch an open terminal (no cross-state; DECISIONS #29/#34), and the tab keeps its context badge when it differs from the window. `Toggle Terminal` is disabled while no cluster is connected.
- **permission denied:** not applicable (a local shell; kubectl's own RBAC output appears inside xterm). Backend refusals (`invalid`, `config`, `notFound`) are shown as text in `terminal-error` or dropped for write/resize.
- **long data / output flood:** xterm owns scrollback (**proposal**: default xterm scrollback, not pinned by tests); the backend credit window (256 KiB) and the UI ack threshold (64 KiB) keep the webview responsive; `data` is written verbatim, nothing is truncated by k8x.
- **long values in banners (checklist 1):** a switched `<context>` may be up to 253 characters. **(proposal)** the banner detail wraps (`break-words`, `min-width: 0`) instead of truncating, because the full value is the information; it is plain selectable text. No tooltip/copy control is added (no new affordance). Not pinned by a test.
- **hidden (panel toggled off or tab inactive):** `visible=false` ⇒ no close, no dispose; on show ⇒ fit + `terminal_resize` (B88).
- **zone move:** shell restarts (Q8).

## 5. Interaction

- **Mouse:** click tab to activate; `x` on a tab closes it; `+ Terminal` opens another; click into xterm focuses it (text selection and copy inside xterm are xterm's); `<summary>` toggles the About disclosure; `Reopen` restarts an exited shell.
- **Keyboard (all actions reachable):** palette `> Toggle Terminal`; tab strip keyboard behaviour as for other tabs; `+ Terminal` and `Reopen` are buttons (Tab/Enter/Space); `<summary>` is focusable (Enter/Space); `Ctrl/Cmd+Shift+M` (`workbench.focusMain`) leaves the terminal to the main zone. Keystrokes inside the terminal go to the shell.
- **terminalFocus:** when focus is inside `.terminal-view`, `terminalFocus` is true and App forces `inputFocus = tableFocus = false`. Chords with `!terminalFocus` (`mod+p`, `mod+shift+k`, `mod+shift+n`, `?`) and the table letter keys (`/`, `r`, `l`, `d`, `enter`, `escape`) go to the shell and are neither handled nor prevented; `mod+shift+p`, `mod+j`, `mod+shift+y` and `mod+shift+m` still fire (B98, B104). **UX note (informational, not blocking):** `Ctrl+J` is `mod+j` (`workbench.togglePanel`) and still fires inside the terminal, so Ctrl+J (LF in readline) toggles the panel instead of reaching the shell; ui-shell §6.3 keeps `when: ""` bindings global.
- **Focus order:** zone tab strip → `+ Terminal` → pin banner (not focusable) → `About` summary → xterm host (focus target on open and on tab activation). After `Reopen`, focus returns to the xterm host. After `Stop and close`, focus goes to the main zone. **(proposal)** focus target details are not pinned by tests.
- **Selection model / context menu:** none added; xterm handles its own selection.
- **Confirm (checklist 4):** `confirm-stop-session` is a modal (`role="alertdialog"`, `aria-modal`, fixed overlay inside `App.tsx`, Escape = Cancel as in the CS-15 implementation). Justification: it is the existing ui-shell §13.3 confirm for stopping a live session (reused, not new); a modal is the last resort but closing a tab that kills a running shell is destructive and the shell holds work in progress. Buttons: `Cancel` (`confirm-cancel`) and `Stop and close` (`confirm-stop`); focus target: the dialog / its `Cancel` button **(proposal; the CS-15 dialog does not move focus explicitly)**. **Copy gap:** the existing dialog text is logs-specific (`Stop log stream`, `Stop streaming logs?`, pod name from `podOfTarget`); the tests pin only the test ids and `Close Terminal`, so App must show terminal copy for `terminal` activities. **(proposal)** `aria-label` `Stop terminal`, heading `Stop this terminal?`, body `Closing this tab stops the shell in Terminal.` (tab title), button text unchanged. Closing an exited terminal needs no confirm (B87, B103).
- **Control states (checklist 5):**

| Control | default | hover | focus-visible | active | disabled |
|---|---|---|---|---|---|
| `+ Terminal` (`terminal-new`) | neutral button tokens, text `+ Terminal` | hover token fill | CS-ui-q1 global 2 px accent outline | pressed token fill | when no cluster is connected the bottom zone has no terminal context; the button only exists while the bottom zone is shown, so it is not rendered disabled **(proposal)**; if the session cap (8 per window) is hit, `terminal_open` fails and `terminal-error` explains it (reason shown as text) |
| `Reopen` (`terminal-reopen`) | neutral button | hover token fill | global outline | pressed fill | disabled while a reopen is in flight **(proposal)**; no other disabled state |
| tab `x` | existing TabStrip control | existing | existing | existing | existing |
| `<summary>` | native disclosure marker + text | hover token | global outline | n/a | n/a |
| `Stop and close` / `Cancel` | existing confirm dialog | existing | existing | existing | existing |

- **Motion (checklist 7):** no new motion. No animated banner; the disclosure uses the native toggle without animation.

## 6. Accessibility

- Pin banner: `role="status"` (polite live region), so a lost pin is announced without stealing focus (B85). Banner carries `[icon:warning]`/`[icon:info]` (`aria-hidden`) + a text title, never colour alone.
- `terminal-about` is a native `<details>`; `<summary>` text `About terminal pinning`.
- `+ Terminal` has `aria-label="New terminal"`; tab close buttons keep their existing `aria-label` (`Close Terminal`, used by the App test).
- xterm: its helper textarea receives focus; screen-reader support is whatever xterm 6 provides (**proposal**: enable xterm's accessibility mode only if it does not break the DOM-renderer tests; not pinned).
- Contrast: banner text on the warn/info tints is covered by CS-ui-q1 token tests in both themes; xterm theme colours come from the same tokens. Focus ring >= 3:1 on all surfaces. Real rendering and 200% zoom / minimum window size (`min-width: 0` on flex children, xterm refit on resize) are EVD items.
- Keyboard-only pass: every action in §5 is reachable; the xterm host does not trap focus because `Ctrl/Cmd+Shift+M` leaves it.
- High contrast: status is icon + text + (colour); not colour alone.

## 7. Untrusted content rendering

- **Terminal output** is rendered only inside xterm via `term.write(data)`: escape sequences are interpreted by xterm, never inserted as HTML; no `dangerouslySetInnerHTML`; the reducer writes `data` verbatim (B66, B83). Output is never logged. Output may contain cluster-sourced or remote text; xterm is the only sink.
- **Banner and error text** are React text nodes: the switched `<context>` (read-back data that passed the name rule) and an IpcError message render as text; a context named `<b>pwn</b>` produces no `<b>` element (B75, B85, B90).
- **Masking:** k8x does not mask terminal output (it is the user's own shell with the user's credentials); `kubectl config view --raw` prints merged credentials exactly as without k8x (feature.md §3). Secret-output redaction (`k8x-term/src/sensitive/*`) is out of scope and is a later Zone A change. The overlay contains no credentials; credentials the user types with `set-credentials` land in the overlay and are listed in the About copy.
- **Selection/copy (checklist 1, 9):** banner and error text is selectable (chrome-only `user-select: none`, CS-ui-q1); xterm selection/copy is xterm's.

## 8. Test & evidence mapping

UI acceptance tests (names `file › it`; B-ids from `feature.md`):

| State / behaviour | Test | B |
|---|---|---|
| mock mode, request shape, events, close, errors | `ipc.test.ts` — 8 tests (`rejects with TERMINAL_NEEDS_DESKTOP…`, `sends ONLY contextName/namespace/cols/rows and one Channel`, `delivers events that arrive before the invoke resolves, in order`, `normalizes a missing exit code to null`, `write / resize / ack / close call the commands with the session id`, `close is idempotent and stops event delivery`, `ack failures are swallowed`, `a typed IpcError from terminal_open is rethrown verbatim…`) | B57-B64 |
| reducer, credit, seq, exit | `session.test.ts` — 7 tests | B65-B71 |
| banner copy, about copy | `pin.test.ts` — 7 tests | B72-B78 |
| terminal focus | `focus.test.ts` — 2 tests | B79, B80 |
| open, namespace null, output/ack, keystrokes | `TerminalView.test.tsx` › `opens one shell pinned…`, `all-namespaces activity…`, `writes output to xterm verbatim…`, `forwards keystrokes to the shell` | B81-B84 |
| pin banner (lost / switched / applied), About | `TerminalView.test.tsx` › `shows the pin banner as text…`, `always offers 'About terminal pinning'…` | B85, B86 |
| ack after xterm parse, OSC 8 off, post-unmount guard | `TerminalView.test.tsx` › `acks only after xterm has parsed the bytes…`, `OSC 8 links are never opened…`, `an output event after unmount writes nothing` | B110-B112 |
| exit + Reopen, hidden, unmount, open failure | `TerminalView.test.tsx` › `exit: clears the session…`, `hiding (visible=false) keeps the shell…`, `unmount closes the session and disposes xterm`, `open failure shows the error as text and starts nothing` | B87-B90 |
| command descriptors, agent refusal, args, enablement | `registry.terminal.test.ts` — 8 tests | B91-B98 |
| recorded old-test edits | `registry.test.ts`, `registry.goto.test.ts`, `keybindings.test.ts` | B99 |
| App: toggle, `+ Terminal`, keep-mounted, confirm close, shell chords, not offered | `App.terminal.test.tsx` — 6 tests | B100-B105 |
| not covered by a UI test (review / EVD) | WSL banner reachability, xterm theme from tokens in both themes, banner wrap of 253-char names, 200% zoom, focus targets after Reopen/close, xterm refit on resize | review + EVD-cs-10a-1 |

Evidence (DECISIONS #32 — GUI evidence deferred until the first demo; `docs/agent/04-evidence.md`):
- **EVD-cs-10a-1** (GUI) — status **`deferred (pre-demo)`**: screenshots of the bottom terminal in **k8x-dark and k8x-light** with `kubectl config current-context` = the pinned context; the three banner kinds that are reachable (`Pin lost` after deleting the overlay, `Context changed in terminal` after `kubectl config use-context`, and the exit banner); `About terminal pinning` expanded; two terminals (`Terminal`, `Terminal · 2`); 200% zoom; keyboard-only pass including `Ctrl+Shift+M`.
- **EVD-cs-10a-2** — real logs of the automatic gates: `just check`, `just ui-check`, `BASE_REF=99c19c9 just guard`, and the kind e2e `just it "-E 'test(e2e_kind_pin)'"` (R2 › `e2e_kind_pin_current_context_minify_use_context_and_removal`, B48).

Automatic gate logs (EVD-2) are the merge evidence now; GUI screenshots are produced at the first demo.

## 9. Out of scope / open questions

Out of scope (feature.md §8): pod exec (`cs-10b-pod-exec`), alacritty grid / OSC 133 / sensitive redaction, session persistence and sessions panel / detach, shell choice setting, default key for `workbench.toggleTerminal`, WSL shell selection, any claim of isolation.

**Blocking: none.** All design.md §8 questions Q1-Q9 are RESOLVED with their defaults (accepted by Claude; feature.md §9): owner check by probe-file uid; Windows ACL by inherited profile ACL + `icacls` test; no `` g ` `` chord; default Windows shell `powershell.exe`; direct child only; macOS `~/Library/Caches`; close tab = stop session after confirm; **moving a terminal tab restarts its shell (Q8)**; terminal IPC adapter in `ui/src/lib/terminal/ipc.ts` as a DECISIONS #14 exception (Q9). The five qwen spec-review MINORs are fixed in design.md/proposal.md (`a3c1dfa`).

Self-check against the `[doc]` items of `docs/agent/ui-quality-checklist.md` (deviations; each non-blocking):
- **D1 (item 1, long strings):** only new cluster-sourced strings are the switched context name (<= 253 chars) and IpcError messages. **Deviation (proposal):** banner detail wraps instead of truncating with a tooltip; plain selectable text; no copy control; not pinned by a test. Terminal output is xterm's (scrollback, selection). No Secret masking applies here (feature.md §7).
- **D2 (item 2, accent):** accent only for the selected tab, focus ring and selection; banners use warn/info tokens; inactive tabs neutral. Satisfied.
- **D3 (item 3, affordances):** reuses TabStrip, button, banner (warn/info tint + `Icon`) and `confirm-stop-session` patterns. New: the `+ Terminal` text button (justified: the only way to open a second shell; text + ASCII `+`, no new icon) and the `<details>` disclosure (justified: MUST 10 copy must always be reachable without a modal). No new chip/badge style.
- **D4 (item 4, modal):** no new modal; `confirm-stop-session` is reused (§5), existing inline `alertdialog` (not a portal component), Escape cancels. **Deviation (proposal):** its copy is logs-specific today and must be made terminal-aware (feature.md §9, A2); focus target is not pinned.
- **D5 (item 5, control states):** listed in §5 for `+ Terminal`, `Reopen`, `<summary>`; **deviation (proposal):** `+ Terminal` has no rendered disabled state (it only exists while the bottom zone is shown; cap/failure surfaces through `terminal-error`); `Reopen` disabled-while-in-flight is a proposal.
- **D6 (item 6, loading / empty):** loading = empty xterm host, no spinner; empty = no bottom zone, next action is the palette `> Toggle Terminal` (named in §4). No skeleton is meaningful for a shell. Satisfied with the stated proposals.
- **D7 (item 7, motion):** no new motion; reduced motion not affected. Satisfied.
- **D8 (item 8, type scale and numerics):** banners use the token type scale; mono only inside xterm/`kubectl` commands and context names; no numeric columns. Satisfied.
- **D9 (item 9, copyable text):** banner/error/About text selectable; xterm selection is xterm's. Satisfied.
- **D10 (item 10, buttons and errors):** `+ Terminal`, `Reopen`, `Stop and close` name their actions; `terminal-error` shows what broke (the IpcError message) mapped from `invalid`/`config`; next step for the user is to close and reopen the tab (**proposal**; no explicit retry copy is frozen); no login/redirect.
- **D11 (item 11, glyph icons):** banner icons are the `Icon` component (`warning`, `info`), `aria-hidden`, with a text title; the ASCII `+` and `·` are text; no emoji (the planned `lock` gutter icon is not rendered in 10a). Satisfied.
- **D12 (items 12-15, `[code/EVD]`):** contrast on tokens is covered by CS-ui-q1; real xterm rendering in both themes, 200% zoom and minimum window size, themed scrollbar/selection/caret in xterm, keyboard-only pass and high-contrast checks are Claude's code-review / EVD items (EVD-cs-10a-1, deferred). Disposition: accept.

Not specified by the frozen contract (proposals only): xterm font size and scrollback, spacing and exact layout of the banners and exit bar, whether the `About` content uses a list or paragraphs, exact copy of `PIN_BEST_EFFORT_NOTE` / `PIN_TOOLS_NOTE` beyond the pinned keywords, focus targets after Reopen/close, the retry affordance after an open error, and the context badge styling.
