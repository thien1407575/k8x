# CS-47 — G2 whole-change review (Sonnet reviewer)

Diff: `git diff ai/cc/p1-integration...HEAD` (p1-integration already merged, 231845a1): 40 files, +3321/-16.

## Scope
- Every changed file is in a slice Allowed list or is the change's own openspec/evidence artefact (`mockup.html`, `evidence/`, docs). `App.tsx` is only the one-line `onOpenLogs` wiring (G1 ruling OQ6). `demoMatrix.ts` untouched.
- No `package.json`, lockfile, `bindings.ts`, `api.ts`, `crates/**`, `zones.toml`, `inspectorModel.ts`, `InspectorFrame.tsx`, CS-48 files touched. Zone A/B: none (`zone-guard` zoneA=0 zoneB=0). No new dependency (#36), no new IPC.

## Integrity
Existing tests edited (both in commit 791036e7 `test(cs-47): integrity-ack replacements [integrity-ack]`, pre-listed in tasks.md "Integrity-ack"):
- `ResourceTable.test.tsx:145,187` header lists now include `Health` before `Age` (and in Wide).
- `ResourceTable.rowaction.test.tsx:145` expected columns include the synthetic `Health` before `Age`.
All three only add the new column to an exact-column-set assertion; intent, target identity, one-call and safe-cluster assertions unchanged. Legitimate and declared; no reviewer re-commit needed. No other existing test modified.

## Binding conditions (design-review.md)
- C1 OK: CS-46 frame/model untouched; `badge` passed through the existing `inspectorModelOf` input.
- C2 OK: `HealthChip` = icon + text + tone (never colour alone). Pod Logs button is `IconButton` (aria-label `Logs for <pod>`, title, `h-6 min-h-hit` >= 24px, `focus-visible:ring`) (#57). Logs only opens the read-only CS-15 viewer; no shell/terminal/write action added, so #40/#50/#51/#55 not affected.
- C3 OK: Health column is synthetic (`withHealthColumn`), not `extraColumns`; goes through column prefs / wide toggle / `defaultColumnIndices` (kept default-visible, hideable); sort via `TONE_RANK`; other kinds return `null` and render unchanged. Edit is additive.
- C4 OK: non-workload kinds call hooks with `enabled: false` (no workload call); no cluster/context params (clusterId comes from the window target, #34). Failed events read is fail-soft (no banner).
- C5 OK: no CS-48 file touched.
- Names compared as strings; no `new RegExp` on cluster input; no `dangerouslySetInnerHTML`, `unwrap`/`panic`/console logging, nothing persisted.

## Checks (from ui/)
- `tsc --noEmit`: clean. `eslint .`: clean.
- `vitest run --maxWorkers=2`: 477 files / 4881 tests passed, 0 failed.
- `just guard` with default base `origin/main` reports 1301 changed files (stale origin/main vs the integration branch; not attributable to CS-47). With `just base=ai/cc/p1-integration guard`: zone-guard changed=41 zoneA=0 zoneB=0; test-integrity OK.

## Findings
HIGH: none. Fixes made by reviewer: none. Acks applied by reviewer: none (already in 791036e7).

MED (follow-up for CS-H2)
- M1 Ownership/event attribution is a selector + name-shape heuristic (OQ1), not `ownerReferences`/`involvedObject`; custom-named pods or events can be mis-attributed or missed. Exact fix needs a separate Rust change.
- M2 Health is computed from list cells and a bounded (500) events list per scope; clusters with more Warning events in the last hour can under-report. Revisit with CS-54 measurements.

LOW
- L1 `ResourceTable.tsx` `const HEALTH_TONE_RANK ={` missing space (cosmetic).
- L2 `TopologyPanel`/`ObjectInspector` build the root node id as `${kind}/${name}`, coupling to the backend id format (`topology.rs:920`); a shared helper would remove the coupling.
- L3 `ObjectInspector.tsx` grew about 60 lines of workload wiring inline (`lastJobFailed` derivation); candidate to move into a hook.
- L4 `just guard` needs `BASE_REF=ai/cc/p1-integration` while origin/main lags.
- L5 The Health column adds one events list call per workload list refresh (accepted OQ7).

Possible merge conflicts into p1-integration: `ui/src/components/ResourceTable.tsx`, `ui/src/components/inspector/ObjectInspector.tsx`, `ui/src/App.tsx` (one line), `ui/src/components/topology/TopologyPanel.tsx`, `ui/src/components/ResourceTable.test.tsx`, `ui/src/components/ResourceTable.rowaction.test.tsx` (hot files; CS-48 / other UI lanes).

VERDICT: APPROVED
