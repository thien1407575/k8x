# cs-44-list-frame - G2 whole-change review (Sonnet, 2026-11-27)

Reviewed `git diff ddeb138...HEAD` (38 files, Zone C, UI only). Acks are recorded in `design-review.md` ("Integrity acks (G2)").

## Verdict
**APPROVED**

## Acks
| Id | File | Result |
|---|---|---|
| A-1 | ResourceTable.test.tsx:146 | ACCEPT (declared) |
| A-2, A-3 | podColumns.test.ts, podColumns.cs40.test.ts | ACCEPT (declared via 44-2 header-list rule; column id list gains `warning` after `restarts`) |
| A-4, A-5 | TabStrip.kind.test.tsx:58,60,62,64,113 | ACCEPT (declared); XSS assertion kept |
| A-6 | TabStrip.terminal.cs51.test.tsx:59 | ACCEPT (UNDECLARED in tasks.md, mandated by design §10; no other assertion changed) |

## Review of the diff
Checked:
- `podWarnings`: looks columns up by name; any of Type/Reason/Object/Message missing returns an empty map (no throw). Skips rows with no namespace, null cells, non-`Warning`, or Object not prefixed `pod/`. Aggregates `count` per `namespace/pod`; key matches `rowKey`. Text only.
- `usePodWarnings`: hooks unconditional (called at the top level of `App`, not in `renderPodsView`). `cancelled` flag + `clearInterval` on cleanup; errors give an empty map; no logging, storage, new IPC (reuses `listResourceTable`) or setting. Disabled returns the shared EMPTY map; no call while the column is hidden.
- `PodsTable`: Warning header/cell only when `warnings` given, after Restarts, hideable; one Actions `<th>`/`<td>` for Logs + menu; `BulkSlot` always mounted when `bulk` given, `bulk-bar` only when selected; dashes via `EMPTY_GLYPH`. Cell text and `title` only.
- `ListFrame`: `testIdPrefix` default keeps `list-*` ids; error actions never on 403; slots ordered title, count, meta, filter, controls. Pods header count = rows shown (`X of Y pods` when filtered), which closes CS-43's descoped task 3.5.
- `tabKindLabel`: unparseable gvr falls back to `Resources`, no throw; `tabTitleParts` unchanged; `TabStrip` change limited to the `tab-kind` line.
- No new dependency, no `any`, no `dangerouslySetInnerHTML`, no Zone A file.

No BLOCKER or HIGH finding. No production-code fix.

## Findings (not fixed)
- LOW: on cluster/scope change `usePodWarnings` keeps the previous map until the new response arrives, so a pod with the same `namespace/name` could briefly show a stale Warning. -> CS-H2
- LOW: an older in-flight interval response can land after a newer refresh (no sequence guard); harmless in practice (events are decoration, next tick corrects). -> CS-H2
- LOW: events fetch uses `limit: 500` and ignores `continueToken`; in a cluster with more than 500 Warning events some pods show no Warning. -> CS-H2
- LOW: Warning message is only a `title` tooltip (not keyboard-reachable); accepted at G1 (also in inspector Events). -> CS-H2
- NIT: `TabStrip.terminal.cs51.test.tsx` `it(...)` title still says `term`. -> CS-H2
- NIT: A-6 was not pre-declared in tasks.md. -> CS-H2

## Open MANUAL CHECK
- Task 2.0: confirm the real `v1/events` Table column names (`Type`, `Reason`, `Object`, `Message`) and `Object` = `pod/<name>` on the Kiri cluster. Not done (no cluster access in this lane). Not a G2 blocker: a mismatch degrades to an empty Warning column (`podWarnings` returns an empty map). Check before the first demo.

## Results
- `just ui-check`: 445 test files passed, 4598 tests passed, tsc + eslint clean.
- `BASE_REF=ddeb138 just guard`: zone-guard OK (changed=38, zoneA=0, zoneB=0); test-integrity OK.
