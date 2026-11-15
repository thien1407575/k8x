# cs-p1-hardening — UI/UX

Scope is deliberately minimal (design.md header): only C2 (no visible change) and C3 (exact message text). B1-B4, C1
and C4 have no UI change and are described in `feature.md`. No IPC command or payload is added or changed.

## 1. Placement
- C2: the existing mutation confirm dialog (`ui/src/components/mutation/MutationDialog.tsx`), rendered from `ui/src/App.tsx`.
  Reached as today (Scale/Restart action on a resource). No new entry point.
- C3: the existing FilterBar error line (`ui/src/components/FilterBar.tsx`, `data-testid="filter-error"`, `role="alert"`,
  `id="filter-error"`, referenced by the input's `aria-describedby`). Reached by typing/pasting in the filter bar.

## 2. Mockup
C2 — unchanged. Dialog open, same cluster (identical to today):
```
+-- MutationDialog (portal) ------------------+
| Scale deployment/api to 3 replicas          |
| [ Cancel ]                    [ Confirm ]   |
+---------------------------------------------+
```
C2 — after disconnect or cluster switch: the dialog is not rendered (previously removed one render later by the effect).
```
(no dialog; the shell shows the new/disconnected cluster state)
```
C3 — FilterBar error state (only the text changes):
```
+-- FilterBar ---------------------------------------+
| [ -l app=a^[b                                    ] |  <- input, aria-invalid, aria-describedby=filter-error
| filter contains control or bidirectional characters|  <- filter-error (role="alert")
+----------------------------------------------------+
```
(`^[` stands for the ESC code unit; it is never echoed in the message.)

## 3. Components
| Component (file) | Data source | Responsibility |
|---|---|---|
| `MutationDialog` (`components/mutation/MutationDialog.tsx`) | `mutationFlow` state in `App.tsx` | unchanged; now mounted only if `pinned?.id === mutationFlow.clusterId` |
| `FilterBar` (`components/FilterBar.tsx`) | `parseFilter` result error (`ui/src/lib/filter/parse.ts`) | unchanged; displays `CONTROL_CHARS_MESSAGE` |

## 4. States
- C2: no loading/empty/populated change. Disconnected / context switched: dialog absent immediately (this is the change).
  Same-cluster state identical to today.
- C3 error text (exact): `filter contains control or bidirectional characters`. Route codec text (deep links, not shown in
  FilterBar): `route contains control or bidirectional characters`. Next step for the user: remove the invisible characters
  and re-enter the filter (existing clear via Esc, unchanged; no new action added).
- All other FilterBar errors, loading and long-data behaviour: unchanged.

## 5. Interaction
Unchanged: no new keybinding, command ID, focus target or selection behaviour. FilterBar Esc still clears text + error.

## 6. Accessibility
Unchanged roles: error line stays `role="alert"` (announced to screen readers) and linked through `aria-describedby`.
The text is plain words, no colour-only signal added.

## 7. Untrusted content rendering
The C3 message is a fixed literal; the offending character is never echoed (test: `parse.control.test.ts` "points at the
first offending code unit and never echoes it"). No cluster text is added anywhere by this change.

## 8. Test & evidence mapping
- C3: `ui/src/lib/filter/parse.control.test.ts` > "typed filters say `filter`, the route codec keeps `route` (C3)" (red now);
  `ui/src/lib/filter/route.control.test.ts` (green guard).
- C2: `ui/src/App.mutation.guard.test.tsx` (new); existing `ui/src/App.mutation.test.tsx` stays green.
- Evidence: text only (DECISIONS #32): EVD-cs-p1-hardening-1 (`just ui-check` output). No screenshots required before the
  first demo.

## 9. Out of scope / open questions
Self-check against `[doc]` items of `docs/agent/ui-quality-checklist.md`:
- 1 (long strings), 6 (loading/empty), 7 (motion), 8 (type scale), 9 (selectable text), 11 (icons): not applicable — no new
  visual element.
- 2, 3, 5: no new affordance or style; existing components reused unchanged.
- 4 (modal): C2 keeps the existing modal; no new modal.
- 10 (errors say what/why/next step, mapped to `IpcError.kind`): the C3 message says what broke only; it is a client-side
  parse error with no `IpcError.kind`, and the next step is implicit. **Deviation, open question:** accept the frozen text
  (design D-C3 pins it exactly) or replan to add a hint? Not changed here.
Other: the one-render gap in C2 may not be observable with RTL; the test may then be only a regression guard (design D-C2).
