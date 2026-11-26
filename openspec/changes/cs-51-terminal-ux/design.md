# cs-51-terminal-ux — Design

- Zone: C
- Implementer: claude/sonnet (`implementer`), UI lane, serial
- New dependencies: NONE (no new IPC, no `bindings.ts` change)

## 1. Context

`TerminalView` (CS-10a/10b/30/H8/37) hosts one xterm per terminal activity. Failure and safe-cluster states are banners stacked above an always-visible xterm host, so a failed open shows a banner over an empty host (white/blank area, blue caret, black strip). Spec: `proposal.md`, `specs/terminal-ux/spec.md`, `ui-ux.md`, `mockup.html`.

## 2. Tab labels (`ui/src/lib/shell/tabTitle.ts`, pure)

`tabTitleParts(activity)` gains a `terminal` case (before `default`). `activityTitle` is untouched.

| Target | `kindShort` | `name` |
|---|---|---|
| `""` (local shell) | `term` | namespace label |
| digits `N` (local duplicate, App numbering) | `term` | `<namespace label> (N)` |
| exec key `exec/<ns>/<pod>/<container>/<shell>` | `exec` | `<pod>/<container>` |
| display copy `<pod> · <container>` | `exec` | `<pod>/<container>` |
| display copy `<pod> · <container> · k` | `exec` | `<pod>/<container> (k)` |

Namespace label = `all namespaces` for `*`, else the namespace verbatim. Colour stays `NEUTRAL_COLOR_VAR`. Anything unparseable falls back to the existing behaviour. App keeps passing display copies for exec tabs (`execDisplayTargets`), so no App change.

Parsing uses `parseExecTarget` for the key; the display copy is recognised by the literal ` · ` separator (`split(" · ")`, 2 or 3 parts, last part digits when 3). All values are returned as plain strings; React renders text.

## 3. Unavailable state (`TerminalView.tsx`, `index.css`)

New derived value, no new reducer phase:

```ts
type Unavailable = { reason: "browser" } | { reason: "safe"; context: string } | null;
```

- `safe`: `safeCluster === true` (prop) with a non-null `safeContext`, **or** the open rejected with a typed `safeCluster` error (`safeRefusalMessage` already recognises it; also keep `contextName` from the error for the card). `refusalCopy.ts`'s `cleanName` is private and that file is not an Allowed file: `unavailableCopy.ts` carries its own equivalent `cleanContextName` (strip control characters, trim, 120-char cap).
- `browser`: the open rejected with an error whose message equals `TERMINAL_NEEDS_DESKTOP` or `POD_EXEC_NEEDS_DESKTOP`.
- Gate: when `safeCluster && safeContext !== null` and the session is not already open (phase not `running`/`exited`), the effect **skips the open call** (no IPC). A window that turns safe while a shell runs keeps today's `terminal-safe-notice` flow (CS-37), unchanged.

Rendering when `unavailable !== null`:
- Render `<div data-testid="terminal-unavailable" data-reason role="status" class="terminal-unavailable">` containing icon (`no-desktop` / `lock`), title (`terminal-unavailable-title`), body copy, and for `safe` a primary text action (`terminal-unavailable-action`, allowed: empty-state CTA) when `onOpenClusters` is given.
- Do not render: `terminal-error`, pin banner, exit banner, `terminal-header`, pin chip. (No About disclosure exists any more, §4.)
- The xterm host `div` stays mounted with the `hidden` attribute (D1) so the effect/dispose paths are untouched.
- `.terminal-unavailable` CSS (index.css, tokens only): `flex:1; min-height:0; display:grid; place-items:center; background:var(--color-bg)`. The `.terminal-view` root also gets `background: var(--color-bg)` so no strip of another colour can show.

Copy (frozen by the test): browser — title `Terminal needs the k8x desktop app`, body `This browser demo cannot start a shell on your machine. Nothing was started.`, hint `You can still browse resources, read logs and view YAML here.`; safe — title `Terminal is blocked on this cluster`, body `Shells and terminals can run any command, so k8x does not open them on a safe cluster. Nothing was started.`, hint `Browsing, logs and YAML view still work. To allow a terminal, remove this cluster from the safe list in settings.`, action `Open safe cluster settings`. Copy goes in a new pure module `ui/src/lib/terminal/unavailableCopy.ts` (constants + `unavailableCopy(reason)`); the cluster name is rendered as a separate text node.

## 4. Header + pin chip

When `unavailable === null` and the activity is a **local** shell (`execTarget === null`), render `terminal-header` above the host: label `Local shell · namespace <ns|all namespaces>` (must contain `namespace <ns>`), spacer, pin chip. For a pod shell the header shows `exec · <pod>/<container>` and **no chip** (D5).

Pin chip (`terminal-pin-chip`, a `<button>`): icon `pin` + words. `data-state="applied"` → `Pinned:` `<namespace|all namespaces>`, `aria-label="Pinned to namespace <ns> — details"`; `data-state="lost"` (pin status `lost` or `notApplied`) → `Pin lost`, `aria-label="Pin lost — details"`, warn token colours (icon + text carry the meaning, not colour alone). `aria-haspopup="dialog"`, `aria-expanded`. Before the first pin status arrives it is `applied`.

Popover (`terminal-pin-popover`, `role="dialog"`, `aria-label="About the context pin"`): context (`activity.clusterId`), namespace, status (Applied / Lost), `PIN_BEST_EFFORT_NOTE`, a `<details>` listing `PIN_USER_FILE_COMMANDS`, `PIN_TOOLS_NOTE`. Closes on Escape (focus returns to the chip), on outside mousedown, and via a close icon button (`aria-label="Close"`, tooltip `Close`, 24 px hit target, focus ring; #57). The header gets no other new buttons in this change (the mockup's Restart/Close header icons are illustrative only). `terminal-about` is removed. The pin banner (`terminal-pin-banner`) is unchanged and keeps the detail; the `switched` context is untrusted text rendered as a text node.

## 5. Tab strip (`TabStrip.tsx`)

For a `terminal` tab while `isMockMode()` is true: render `<span data-testid="tab-nodesk">` with `<Icon name="no-desktop">` and an sr-only `Needs the k8x desktop app` (the tab's tooltip carries it for sighted users). The `safeCluster` lock (`tab-safe-lock`) already exists. `isMockMode` comes from `../../lib/api`.

## 6. Icons (`Icon.tsx`)

Add `pin` (push-pin) and `no-desktop` (monitor with slash) to `ICON_NAMES` and `DRAWINGS`, 16×16, `currentColor`, stroke style `LINE`. Paths may be taken from `mockup.html` (`#i-pin`, `#i-nodesk`).

## 7. Frozen test ids

`terminal-unavailable` (`data-reason`), `terminal-unavailable-title`, `terminal-unavailable-action`, `terminal-header`, `terminal-pin-chip` (`data-state`), `terminal-pin-popover`, `tab-nodesk`. Unchanged: `terminal-view`, `terminal-host`, `terminal-error`, `terminal-pin-banner`, `terminal-reopen`, `terminal-exit-banner`, `terminal-safe-notice`.

## 8. Existing tests that need a planner decision (Integrity-ack)

Implementers report, never edit:

- **I-1** `TerminalView.test.tsx:293-298` pins `terminal-error` containing `TERMINAL_NEEDS_DESKTOP` for the browser demo → now `terminal-unavailable` (`TerminalView.cs51.test.tsx`). The second half (generic failure → `terminal-error`) stays valid.
- **I-2** `TerminalView.test.tsx:251-261` pins the `terminal-about` `<details>` → replaced by the popover (same copy asserted in `TerminalView.cs51.test.tsx`).

- **I-3** (added at G1) `tabTitle.test.ts:74-83` pins `tabTitleParts(terminal, target "").name === "Terminal"` → now the namespace (`checkout`), per `tabTitle.cs51.test.ts`. The `kindShort`, colour and settings halves stay valid. Lands with 51-1.

- **I-4** (added 2026-11-26, Opus ops ack after 51-1 BLOCKED) `Icon.cs38.test.tsx:69` pins exactly 13+25 icon names → 51-1 appends `pin`, `no-desktop` (27 after the 13). Resolution: Opus relaxes the tail check to "contains the 25 cs-38 names" (order of the 13 originals and uniqueness still pinned); `Icon.cs51.test.tsx` pins the new names. Lands with 51-1.

Resolution (ratified at G1): Opus edits those `it` blocks in the PR that lands the slice (51-1: I-3 changes the expected name to the fixture namespace; 51-2: delete I-1's first half and I-2), since the new files re-pin the same behaviour. Implementers still never edit them.

## 9. Security / privacy

No IPC change. Cluster/context names and read-back contexts are data: text nodes only, control characters stripped, 120-char cap (`cleanContextName` in `unavailableCopy.ts`, same rule as `refusalCopy`). The safe gate only avoids an IPC; the backend refusal (#55) stays authoritative. An agent cannot reach any of this (#34): no new command.

## 10. Evidence plan

Deferred until the first demo (DECISIONS #32); `mockup.html` is the G1 design evidence. At demo time: EVD-cs-51-terminal-ux-1 browser-demo card (dark + light), -2 safe-cluster card, -3 pin chip + popover + lost state.
