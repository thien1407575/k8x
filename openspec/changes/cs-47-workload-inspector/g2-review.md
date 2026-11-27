# CS-47 G2 review (whole change)

Verdict: **APPROVED**

Reviewed commit: 231845a1 (cs-47 tip, includes merge of p1-integration; App.tsx merge result checked: single added line `onOpenLogs={(pod) => openLogs(pod)}`).

## Checks
- `just ui-check`: tsc + eslint clean; vitest 477 files / 4881 tests passed.
- zone-guard vs ai/cc/p1-integration: changed=40, zoneA=0, zoneB=0.
- test-integrity vs ai/cc/p1-integration: OK.
- Diff touches only Allowed files of tasks.md (plus evidence/spec docs); no new dependency, no Rust, no new IPC, no bindings/api.ts/package.json change.

## Integrity
Two pre-existing tests edited (`ResourceTable.test.tsx` x2, `ResourceTable.rowaction.test.tsx` x1), all in commit 791036e7 tagged `[integrity-ack]`; they only add the synthetic "Health" column before Age, matching the pre-listed expected acks (column-set count/query update; intent and identity/one-call assertions untouched). Acceptable.

## Findings
No BLOCKER, no HIGH.

- MED: none.
- LOW: `HEALTH_TONE_RANK` in ResourceTable.tsx maps `muted` through `TONE_RANK.neutral`; cosmetic spacing `={` -> CS-H2.
- NIT: Health sort keeps rows without an opinion last in both directions (documented; differs from generic sort) -> CS-H2.
- NIT: `useWarningEvents` in-flight map is module-global keyed by cluster+namespace; correct per #34 but keep in mind if multi-window state ever shares a JS realm -> CS-H2.
