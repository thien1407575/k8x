# cs-54-demo-fixtures — G1 design review (Opus, 2026-11-26)

Reviewed (docs @ 8642392 + G1 fixes 8ca56b7, reds @ 7b91906): proposal.md, design.md (D1-D9), tasks.md, feature.md, ui-ux.md, specs/demo-fixtures/spec.md and the two [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (no Zone A/B file, no Rust, no bindings, no package/lock).

## Sync
`git merge --no-edit ai/cc/p1-integration` → clean (merge 0b59bfd; CS-42/45/46/55 now in). The only merged file inside the change's Allowed set is `ui/src/App.tsx` (slice 54-3, one render line). `api.ts`, `mock/**`, `mutation.ts`, `workload.ts`, `portForward.ts`, `terminal/**` were not touched by the merged CS, so there is no scope overlap with merged work.

## Facts spot-checked in code (cs-54 @ HEAD)
- `api.ts:185` `isMockMode()`; every adapter cited in D1/D2/D6/D7/D8 exists (`listContexts` … `safeClusterList`, `helmRelease{sList,History,Values,Manifest}`, `helmMutation{Prepare,Execute}`, `manifestDocs{DryRun,Apply}`); `isDemoMode` does not exist yet (to be added) — OK.
- Existing demo gates (`api.ts:1033/1245/1271/1309`) use `VITE_K8X_DEMO` exactly "1"/"true" — D1 consolidates them — OK.
- `demoConfigData.ts:88` `demoPodEnvironment(namespace)` drops the pod argument (`api.ts:1352`) — root cause of the env mismatch, as D3 says — OK.
- `mockSafeList()` (`api.ts:1397`) iterates `MOCK_CONTEXTS` only → the demo branch must list the demo contexts (now stated in D8).
- `workload.ts:10-12`: cordon/uncordon/undo go through `prepareMutation`/`executeMutation`, not `workload.ts` — design/tasks corrected (see G1 fixes).
- New files (`demoClock/Pods/Topology/Matrix/Helm/Writes.ts`, `DemoStrip.tsx`) absent as expected.

## Red-test verification (executed at G1)
`pnpm exec vitest run src/lib/mock/demoFixtures.read.test.ts src/lib/mock/demoFixtures.write.test.ts --maxWorkers=2`:
- read: 15 tests, **11 failed**, 4 pass (2 guards, plus `creationTimestamp == createdAt` and the failing-Certificate check, which already hold today and act as guards).
- write: 11 tests, **5 failed**, 6 pass (guards + unknown-confirmId rejection).
All failures are behavioural (Age offenders, `0/1` vs `1/2`, `app` vs `api/istio-proxy`, env `web`, owner `Deployment` vs `ReplicaSet`, single-node topology, no cordoned/3rd node, no failed Helm, context `kind-k8x-test`, `MUTATION_NEEDS_DESKTOP`, empty dry-run, port-forward/terminal rejections). No import or fixture error. (`ERR_PNPM_IGNORED_BUILDS` install noise is unrelated.)
Planner soft spots (tasks.md note): (a) Age loop: I simulated the rebase (clock at the anchor) — exactly 7 real data offenders remain, now listed in D2; no kind has a non-age `Age` column. (b) The `ListTableArgs` cast compiles and runs. (c) Fake timers fake only `Date`; `vi.waitFor` works.

## G1 doc fixes (committed 8ca56b7)
1. **D8 vs red conflict (was HIGH):** D8 listed `prod-eu-west` in the demo contexts, but the read red asserts no `/prod|prd/` context under the flag. Fixed: demo `listContexts` = `[kiri-dev (current), kind-k8x-test]`; `safeClusterList`/`safeClusterSet` demo entries = demo contexts; plain mock unchanged. OQ-4 updated.
2. D7/tasks 2.5: cordon/uncordon/undo moved to the `mutation.ts` demo branch (Node targets, `namespace: null`).
3. D2: the 7 remaining Age offenders named.

## Binding conditions
1. `isDemoMode()` = `isMockMode() && VITE_K8X_DEMO in {"1","true"}` (exact, case-sensitive, as today). Every demo branch sits BEFORE the existing mock branch; the existing branch stays byte-identical. No `__TAURI_INTERNALS__`-only build may reach a demo branch (write guard test).
2. Rebase rows AND documents in the same `api.ts` call path, so `creationTimestamp == createdAt` (passing today) stays green; data modules never call `Date.now()`.
3. Pinned `MOCK_*`, `discovery/fixtures.ts`, pinned `mock-data.ts` rows and every existing test untouched; corrections only via demo overlays.
4. Demo `prepareMutation` must accept Node targets for `cordon`/`uncordon` and return a not-found `IpcError` (never `MUTATION_NEEDS_DESKTOP`) for non-demo targets; tickets single-use, TTL 300 s, shared map with dry-run tickets.
5. Terminal/pod-exec demo reads nothing from disk/env and runs nothing; output carries `[k8x demo]`.
6. No secret-shaped string anywhere (guard test); Secret values `<masked>`, reveal only `K8X-FAKE-MARKER-*`; hosts `*.example.com`, IPs `10.x`.
7. `api.ts` is edited only by 54-1 then 54-2, serially; 54-2 rebases on the 54-1 merge. 54-3 rebases on current `p1-integration` (App.tsx is hot: CS-46/55 merged, other Phase 4 CS pending).
8. 54-3 strip: text status (`role="status"`), no action button, so #57 does not apply; tokens from `@theme` only; contrast ≥ 4.5:1.

## Assessment
Scope matches the CS brief (§5): one clock, one pod model, owner chain, kind matrix with mockup names verbatim, Helm, labelled stateless success paths, non-prod `kiri-dev` (#55 not triggered), secrets guard. Rules: #40/#50 dialogs stay UI behaviour (unchanged); #51/#55 untouched; #36 no deps; Zone C. Residual LOW: a Tauri build started with BOTH `VITE_K8X_MOCK=1` and `VITE_K8X_DEMO=1` would simulate writes — accepted, because that window already shows only mock data and 54-3 labels it.

## Rulings on open questions (provisional, recommended options)
OQ-1 `kiri-dev` under the flag only. OQ-2 keep the 54-3 strip. OQ-3 stateless now; in-memory overlay only if a later G2 needs it. OQ-4 drop `prod-eu-west` from the demo (G1 fix). OQ-5 keep Helm mutations + pod shell; drop first if 54-2 grows. OQ-6 serial `api.ts` slices, rebase before 54-2. OQ-7 pod model feeds `listPods`; asserted in `demoPods.test.ts`.

VERDICT: APPROVED
Reviewed-Commit: 8ca56b70c8a8fbe1780163e85f4a35945b11e008
