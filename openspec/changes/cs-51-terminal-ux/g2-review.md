# CS-51 G2 whole-change review (slices 51-1..51-3, Zone C UI)

**Verdict: APPROVED** (Opus ops tick, 2026-11-26)

## BLOCKING
None. The two red existing tests at G2 were the G1-ratified acks I-1/I-2 (Opus edits at 51-2); applied in this G2 commit. `just ui-check` 424 files / 4432 tests green; `BASE_REF=1e24907 just guard` zone-guard 0 A/B, test-integrity OK.

## Conformance checked (G1 binding conditions)
1. Header: only the pin chip (no Restart/Close). Popover close is icon-only, `aria-label`+`title`, `size-6` (24 px), `focus-visible:ring-2`. Esc closes and returns focus to the chip; outside mousedown closes.
2. `tab-nodesk` is rendered in the tab button next to the sr-only title, independent of `frameOwnsClose`; reason in `title` and an sr-only span; only for terminal tabs in mock mode.
3. Context/namespace/pod names on the card, header and popover are text nodes through `cleanContextName` (control chars stripped, 120-char cap). `refusalCopy.ts` untouched.
4. Safe gate only skips the open IPC (`skipOpen` -> `opening = null`); a typed `safeCluster` refusal from the backend still drives the card. No backend, policy, bindings or Zone A/B change; no new deps.
- Labels (`tabTitle.ts`): terminal name = namespace / `ns (k)` / exec `pod/container`, per spec; regexes only on app-built strings.

## Integrity acks
I-1, I-2 (G2, this commit), I-3, I-4 (03e7119). All re-pinned by cs51 tests; intent preserved.

## NON-BLOCKING (-> CS-H2)
- LOW `TerminalView.tsx`: `refusedContext` persists after the window stops being safe; only the gated path auto-reopens. User must Reopen (no Reopen button on the card). Consider reopening on `!safeBlocked && refusedContext`.
- LOW pin chip says `Pinned: <ns>` while `state.pin === null` (still opening); consider a neutral label until the pin is applied.
- NIT popover is `role="dialog"` without a focus trap (Tab leaves it); acceptable for a non-modal popover, consider `aria-modal=false` explicitly.
- NIT OQ-5 manual light/dark check: deferred with EVD until the first demo (DECISIONS #32).
