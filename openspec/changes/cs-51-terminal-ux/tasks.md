# CS-51 — Tasks: terminal panel UX

Spec: `proposal.md` (Decided D1–D6), `design.md` (frozen: §2 labels, §3 unavailable, §4 chip/popover, §5 tab strip, §6 icons, §7 test ids), `specs/terminal-ux/spec.md`, `ui-ux.md`, `feature.md`, `mockup.html`. Branch per slice from `ai/cc/cs-51-terminal-ux`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack (design §8), reported, not edited.

Rules for every slice:
- Only the files listed for the slice. `docs/vi/TASKS.md`, Zone A, `ui/package.json`, `pnpm-lock.yaml` and `ui/src/lib/bindings.ts` are never touched.
- Tokens from `ui/src/index.css` `@theme` only; type scale only; action buttons icon-only with `aria-label` + tooltip, hit target >= 24px, visible focus ring (#57). Text buttons only for the empty-state CTA.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 51-1 Tab labels + icons `pin` / `no-desktop` | C | ui | Sonnet | red tests | Claude |
| 51-2 TerminalView: unavailable card, header, pin chip + popover | C | ui | Sonnet | 51-1 (icons) | Claude |
| 51-3 TabStrip: no-desktop icon in the browser demo | C | ui | Sonnet | 51-1 (icon) | Claude |

## 51-1 — Labels + icons

Allowed files:
- `ui/src/lib/shell/tabTitle.ts` (terminal case, design §2)
- `ui/src/components/icons/Icon.tsx` (`pin`, `no-desktop`, design §6)

Tasks:
- [x] 1.1 `tabTitleParts` terminal case per the table in design §2; `activityTitle` untouched.
- [x] 1.2 Add the two icons (names appended to `ICON_NAMES`, one JSX drawing each).

Checks: `just ui-check` (`tabTitle.cs51`, `Icon.cs51` red → green; `Icon.cs38.test.tsx`, `TabStrip.kind.test.tsx` and the rest of `tabTitle.test.ts` stay green; `tabTitle.test.ts:77` is the reported ack I-3), `just guard`.

## 51-2 — TerminalView

Allowed files:
- `ui/src/components/terminal/TerminalView.tsx`
- `ui/src/lib/terminal/unavailableCopy.ts` (NEW, pure copy; design §3)
- `ui/src/index.css` (`.terminal-unavailable`, `.terminal-view` background; terminal block only)
- `ui/src/components/terminal/TerminalView.unavailable.test.tsx` (NEW, implementer-owned, see below)

Tasks:
- [ ] 2.1 `unavailableCopy.ts`: constants + `unavailableCopy(reason)` (copy frozen in design §3).
- [ ] 2.2 Derive `Unavailable` (browser | safe); skip the open IPC for a safe window; keep the host mounted with `hidden`.
- [ ] 2.3 Card markup + CSS; no banner/exit/header/chip while unavailable.
- [ ] 2.4 `terminal-header` + pin chip (applied/lost) + popover (Escape, outside click, focus return); remove `terminal-about`.
- [ ] 2.5 Implementer-owned test: (a) light + dark theme attribute does not change the card structure; (b) reopening after a generic failure still works; (c) a window that turns safe while a shell runs still shows `terminal-safe-notice` (no regression); (d) outside click closes the popover.

Checks: `just ui-check` (`TerminalView.cs51` red → green; every other `TerminalView.*.test.tsx` green except the reported acks I-1, I-2), `just guard`.

DoD: acceptance green; the only failing existing tests are I-1 and I-2, reported with file:line.

## 51-3 — Tab strip

Allowed files:
- `ui/src/components/shell/TabStrip.tsx` (the `tab-nodesk` span only)

Tasks:
- [ ] 3.1 Render `tab-nodesk` for a `terminal` tab while `isMockMode()`; nothing for other kinds or on the desktop app.

Checks: `just ui-check` (`TabStrip.terminal.cs51` red → green; all other `TabStrip*.test.tsx` green), `just guard`.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/shell/tabTitle.cs51.test.ts` | 51-1 | terminal tabs read `Terminal` / bare `2`; exec shows `term` |
| `ui/src/components/icons/Icon.cs51.test.tsx` | 51-1 | `pin` / `no-desktop` are not in `ICON_NAMES` |
| `ui/src/components/terminal/TerminalView.cs51.test.tsx` | 51-2 | no unavailable card, no header, no pin chip/popover; safe window still calls open |
| `ui/src/components/shell/TabStrip.terminal.cs51.test.tsx` | 51-3 | no `tab-nodesk`; labels as above |

Guards inside those files (pass today, must stay green): generic open failure stays `terminal-error`, an available terminal shows no card and a visible host, `activityTitle` unchanged, non-terminal tab labels unchanged, `lock` icon exists, safe-window tab lock.

## Integrity-ack (Opus decides at G1; implementers report, never edit)

I-1 `TerminalView.test.tsx:293-298` (browser demo error banner) · I-2 `TerminalView.test.tsx:251-261` (About disclosure) · I-3 `tabTitle.test.ts:74-83` (terminal name `Terminal`, slice 51-1). · I-4 `Icon.cs38.test.tsx:69` (exact 13+25 icon list, slice 51-1). Detail in design §8.

## Verification (all slices)
- `just ui-check` · `just guard` · `just check` before each PR.
- Manual: demo build (`VITE_K8X_DEMO=1`) shows the card with no white area / black strip in dark and light; a safe context shows the blocked card; the pin chip opens its popover. Evidence is deferred (#32).

## Definition of Done
- [ ] Acceptance tests green; `just ui-check` / `just guard` green except reported acks
- [ ] No new dependency, no new IPC, no new unsafe
- [ ] PR from template: AI disclosure + Zone C + checklist; evidence deferred, `mockup.html` is the G1 design evidence
- [ ] Integrity-acks resolved by Opus: I-3 and I-4 in the 51-1 PR, I-1 and I-2 in the 51-2 PR

## Open questions (each with a recommendation)

1. **Shell name (`pwsh`, `bash`) in the label/header.** The mockup shows it but the wire does not carry it (design D4). Add it to `TerminalHandle` (Zone B + `bindings.ts`) or leave it out? **Recommend leave it out for now;** the namespace already tells terminals apart, and a Zone B change is not worth a label.
2. **Tab label while unavailable.** The mockup keeps `Terminal` with an icon; this spec keeps the derived label (`term` / namespace) plus the icon, so one rule covers every state. **Recommend the spec's rule** (simpler, no state in the activity).
3. **Dock/tab keep-open pin still uses the `context` (◆) icon.** The chip makes the context pin unambiguous, but the dock pin button next to it keeps a different meaning with the old glyph. **Recommend a follow-up** (swap the keep-open icon, e.g. in CS-49) rather than widening CS-51.
4. **Skip the open IPC for a safe window.** The backend refusal stays authoritative; the UI just avoids a doomed call and a flash. **Recommend keep.**
5. **Light-theme check.** The `--prod`/`--err` tokens in the card are the existing light-aware ones; no new colour. **Recommend** the manual check above in both themes before merge.
