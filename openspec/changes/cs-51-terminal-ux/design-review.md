# cs-51-terminal-ux — G1 design review (Opus, 2026-11-26)

Reviewed (docs @ 92ff560 + G1 fixes 58cd0f3, mockup @ 8208e5d, reds @ 3e96e00): proposal.md, design.md (frozen §2-§7), tasks.md, ui-ux.md, feature.md, specs/terminal-ux/spec.md, mockup.html and the four [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (no Zone A/B file, no `bindings.ts`, no new IPC or dependency).

## Sync
`git merge --no-edit ai/cc/p1-integration` clean (CS-42/45/46/55 in). Merged work touching this scope:
- `TabStrip.tsx` gained `frameOwnsClose` (CS-46): the per-tab pin/close buttons are hidden in the right zone. The 51-3 `tab-nodesk` span must sit inside the tab button, outside that `frameOwnsClose` branch.
- `DockHeader.tsx` gained `hidePin` (CS-46). The dock keep-open pin still uses `context`; out of scope here (OQ-3).
- `Icon.tsx` redrew `logs`/`density` (CS-45). 51-1 appends `pin`/`no-desktop` to `ICON_NAMES` and `DRAWINGS` on the merged file.
- TerminalView, tabTitle, the terminal lib and `index.css`'s terminal block were not changed by the merge. No scope is delivered already.

## Facts spot-checked in code (cs-51 @ HEAD)
- `tabTitleParts` in `lib/shell/tabTitle.ts`; `activityTitle` in `lib/shell/activity.ts` (`terminal: "Terminal"`): D3 holds and keeps `App.terminal.test.tsx:122` green.
- `TerminalView.tsx`: props `safeCluster`/`safeContext`/`onOpenClusters` (:97-101), `safeRefusalMessage` (:197), `parseExecTarget` (:255), `terminal-safe-notice` exit flow (:715), `terminal-about` (:777): OK.
- `TERMINAL_NEEDS_DESKTOP` (`lib/terminal/ipc.ts`), `POD_EXEC_NEEDS_DESKTOP` (`lib/terminal/podExec.ts`), `PIN_*` (`lib/terminal/pin.ts`), `isMockMode` (`lib/api.ts`), `NEUTRAL_COLOR_VAR`, `execDisplayTargets` (App): OK.
- `refusalCopy.ts` `cleanName` is **private** and that file is not an Allowed file. Fixed in design §3/§9: `unavailableCopy.ts` has its own `cleanContextName`.

## Red-test verification (executed at G1)
`pnpm exec vitest run` on the four files: **4 files failed, 26 tests failed, 9 passed** (the 9 are the declared guards). All failures are assertion or `waitFor` failures on missing behaviour (e.g. `'Terminal'` vs `'checkout'`, `ICON_NAMES` lacks `pin`, `terminal-about` still present). No import or fixture error. pnpm printed `ERR_PNPM_IGNORED_BUILDS` before the run; this is noise and does not affect vitest.

## Assessment
- #55 holds: a safe window never calls the open IPC (red test pins it), and the typed backend refusal still maps to the same card. The backend stays authoritative. The running-then-safe flow (CS-37 notice) is unchanged; it has no component test today, so 51-2 task 2.5(c) is required, not optional.
- The unavailable card replaces the banner, the host (kept mounted with `hidden`, D1) and the disclosure, on `--color-bg`. This fixes the white area and the black strip without touching the session lifecycle. Generic failures keep `terminal-error` + Reopen (guard test).
- Labels: a pure `tabTitleParts` case. Untrusted names are rendered as text (hostile-name tests are present).
- Pin chip: words + icon, `aria-haspopup`/`aria-expanded`, Escape returns focus, lost state = icon + text + warn tone. The chip and the CTA "Open safe cluster settings" are text controls. Both are justified under #57: the chip is a labelled status control, the CTA is an empty-state action.
- Missing Integrity-ack found: `tabTitle.test.ts:77` pins `name === "Terminal"` and breaks in 51-1. Added as **I-3** (design §8, tasks).

## Rulings
- OQ-1 shell name: leave it out (no Zone B change for a label). OQ-2 one label rule in every state: spec rule. OQ-3 dock/tab keep-open glyph: follow-up (CS-49 candidate). OQ-4 skip the open IPC on a safe window: keep. OQ-5 manual check in light and dark before merge: required.
- Integrity-acks I-1, I-2, I-3: Opus edits the named `it` blocks in the slice PR (I-3 with 51-1; I-1 and I-2 with 51-2). Implementers report them and never edit them.

## Binding conditions
1. 51-2 adds no header buttons beyond the pin chip. The mockup's Restart/Close header icons are illustrative only. The popover close button is icon-only with `aria-label` + tooltip, a 24 px target and a focus ring.
2. 51-3 renders `tab-nodesk` independent of `frameOwnsClose` (CS-46), with the reason in the tooltip and in an sr-only span.
3. Context names on the card and in the popover are text nodes, cleaned by `cleanContextName`. `refusalCopy.ts` is not edited.
4. The safe gate only skips the IPC. No backend, policy or Zone A/B change.

VERDICT: APPROVED
Reviewed-Commit: 58cd0f3c85585ab94c70fefced6d228f52ec2fa8

## Addendum 2026-11-26 (Opus ops tick) — Integrity-ack I-4

design.md §8 gained I-4 only (`Icon.cs38.test.tsx:69` exact 13+25 icon list relaxed to membership, landed in 03e7119 with I-3). No change to labels, states, layout or test ids; approval carries over.

VERDICT: APPROVED
Reviewed-Commit: 03e7119
