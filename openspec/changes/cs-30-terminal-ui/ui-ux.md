# cs-30-terminal-ui — UI/UX

> Draft for the maintainer design gate (batched, DECISIONS #46). Visual reference: `mockup.html` in this directory. Grounded in `docs/vi/design/ui-shell.md` (§5.1 palette `:`, §6 keybindings: `workbench.openCliBar` = `:` with `!inputFocus && !terminalFocus && !editorFocus`, §9 untrusted rendering) and `terminal-ui-mapping.md` §3/§4. No new IPC command; the only new wire items are the two `TerminalEvent` variants of design §3.3.

## 1. Placement
- **Chip + links:** inside the existing terminal tab (`TerminalView`, ui-shell terminal activity) — a decoration at the right edge of the command row; link underline on names in `get` output.
- **CLI bar:** a one-line overlay docked at the bottom of the window (above the statusbar), opened with `:` (command `workbench.openCliBar`), closed with Esc. It is a second surface of the palette's `:` mode, not a new place to type kubectl.

## 2. Mockup
```
┌ terminal tab "checkout-prod" ─────────────────────────────────────────────┐
│ ❯ kubectl get pods -n checkout                    [↗ Open in Workloads]  │  ← TerminalChip (decoration, right-anchored)
│ NAME            READY  STATUS   RESTARTS  AGE                              │
│ api-7d9f-x2k    1/1    Running  0         3d      ← "api-7d9f-x2k" = TerminalLink (underline on hover, Ctrl+click)
│ web-5c4b-q8m    1/1    Running  2         3d                                │
│ ❯ _                                                                        │
└────────────────────────────────────────────────────────────────────────────┘
┌ CliBar ────────────────────────────────────────────────────────────────────┐
│ : dp▌                                         Deployments · deploy · dp    │  ← input + one hint (resolved kind)
└────────────────────────────────────────────────────────────────────────────┘
```

## 3. Components
| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `TerminalChip` (`ui/src/components/terminal/ChipDecoration.tsx`, mounted by `TerminalView`) | `TerminalChip` from `chipFor` (`Detected` event + last `pin`) | right-anchored xterm decoration; text-only label; click/Enter/Space → navigate |
| link provider (`ui/src/lib/terminal/linkify.ts` + registration in `TerminalView`) | rows from the xterm buffer, live-cache name set | underline + tooltip, Ctrl/Cmd+click → Inspector |
| `CliBar` (`ui/src/components/shell/CliBar.tsx`) | `parseJump`, `expandAlias`, kind index (CS-13a), recent history (in memory, 20) | input, one resolved-kind hint, Enter → navigate, Esc → close, ↑/↓ history |
| `aliases.ts` | static table | k9s alias → canonical plural |

## 4. States
- **Chip:** *default* — `↗ Open in Workloads|Inspector|Logs` (the arrow is decorative; the text is the label). *Hover/focus* — raised background + tooltip `Navigates only — nothing is run`. *Pin lost / not applied / alt screen / unsupported / forged* — **no chip** (no placeholder, no disabled chip). *Non-zero exit* — the chip stays; no colour-only status.
- **Link:** *candidate* — nothing visible; *hover* — underline + pointer + tooltip `Open <kind>/<name> in Inspector (Ctrl+click)` (`Cmd+click` on macOS). Plain click = normal text selection. Links vanish after a resize (accepted, design S1).
- **CliBar:** *empty* — prompt `:` with hint `kind · ns · ctx — e.g. :dp, :po -n kube-system`; *typing* — one-line hint with the resolved kind (`Deployments`) or `No such resource type` (text + icon, never colour-only); *error* — CS-16 messages inline, input kept; *discovery not loaded* — hint `Resource types are still loading…`, Enter disabled for kind tokens; *done* — bar closes, focus returns to where it was (never to the terminal unless it had focus before).
- **Long data:** chips ≤ 200 per terminal (oldest disposed with their marker); links ≤ 500 per command, ≤ 2 000 rows scanned; CliBar input ≤ 256 chars (`MAX_JUMP_LEN`).

## 5. Interaction
- Chip: reachable by keyboard through the terminal command **`terminal.focusLastChip`** (default `Ctrl+Shift+O`; **no `Ctrl+Alt`**; Shift-bearing, so it is in the skip-shell list) → focuses the last visible chip; Enter/Space activates; Esc returns focus to the terminal. Mouse: click.
- Link: mouse only (xterm link provider; Ctrl/Cmd+click, as VS Code). Keyboard equivalent: the chip, or the normal Workloads view.
- CliBar: `:` opens (only when `!inputFocus && !terminalFocus && !editorFocus`; inside the terminal `:` goes to the shell, per the ui-shell passthrough rule). Enter submits, Esc cancels, ↑/↓ recall (session memory only, not persisted), Tab accepts the hint. Command ids: `workbench.openCliBar` (agentAllowed **false**, mutating false), `terminal.focusLastChip` (agentAllowed **false**).
- Navigation target = this window's bound cluster; the chip never switches context or the namespace pin (it sets the view's namespace filter like any filter chip).

## 6. Accessibility
- Chip is a real `<button>` with `aria-label="Open in Workloads: get pods -n checkout"`; visible focus ring; contrast ≥ 4.5:1 in light and dark; the verb is conveyed by text, not colour or icon alone.
- Link provider exposes tooltip text; the equivalent action stays available through the chip and the table.
- CliBar: `role="dialog"` named "Command bar", input `aria-label="Command"`, hint in `aria-live="polite"`; focus trapped while open; Esc closes.

## 7. Untrusted content rendering
Chip label, tooltip and hint text are React text nodes built from validated intent fields / cache names (no HTML, no `dangerouslySetInnerHTML`, control characters stripped). The raw command line is never displayed by the chip. Secret *values* never appear: Secrets commands get a chip (names-only navigation) but no links and no output scanning.

## 8. Test & evidence mapping
30-3 UI tests (written after this gate): `detect.test.ts` (`chipFor` per pin state, ns resolution, verbs → targets, secrets), `linkify.test.ts` (header detection, `-A` layout, cache gating, Secrets off, caps), `aliases.test.ts` (invariant pins: `dp`→deployments, `sec`→secrets, `crb`→clusterrolebindings; unknown unchanged; case-insensitive), `CliBar.test.tsx` (open/close, `:dp`, errors, history, focus restore, no PTY write), `TerminalView.chip.test.tsx` (chip only when pin applied, alt screen suppressed, disposal cap, click navigates, `write` never called). Evidence: EVD-cs-30-1…4 (design §7).

## 9. Out of scope / open questions
Hover cards with status/owner, "Copy as k8x-intent", mirror/sensitive/Ask AI/Detected timeline, a settings UI, `ai "…"`/`open` verbs. Open: Q6 (keybinding for the chip), Q7 (apply aliases to the palette `:` mode too), Q8 (CliBar placement vs palette overlay) — see `tasks.md`. No known deviations from the `ui-quality-checklist` `[doc]` items; the mockup shows light + dark.
