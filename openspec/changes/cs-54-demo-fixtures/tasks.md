# CS-54 — Tasks: demo fixtures

Spec: `proposal.md`, `design.md` (frozen), `specs/demo-fixtures/spec.md`, `feature.md`, `ui-ux.md`. Branch per slice from `ai/cc/cs-54-demo-fixtures`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Zone C throughout (reviewer: Claude; no `security-reviewer` — no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`, `ui/src/lib/discovery/fixtures.ts`, existing `*.test.*` and the pinned rows of `mock-data.ts`.

## Slice table
| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 54-1 data + read paths | C | ui | Sonnet | red `demoFixtures.read.test.ts` | Claude |
| 54-2 write paths | C | ui | Sonnet | 54-1 merged (both edit `api.ts`) | Claude |
| 54-3 "Demo data" strip | C | ui | Sonnet | 54-2 | Claude |

Serial in the UI lane. 54-3 is optional if the maintainer accepts data-level labels only (Open question 2).

## 54-1 — One clock, pod model, topology, kind matrix, helm, context
Allowed files:
- `ui/src/lib/api.ts` (only: `isDemoMode()` + `discoverResources` refactor; demo branches in `listContexts`, `connect`, `serverVersion`, `listPods`, `describePod`, `podContainers`, `describePodSpec`, `podEvents`, `podUsage`, `listResourceTable`, `resourceObjectView`, `resourceObjectEvents`, `resourcePodEnvironment`, `topologyGet`, `helmReleases*`/`helmRelease*`, `safeClusterList`)
- `ui/src/lib/mock/demoClock.ts`, `demoPods.ts`, `demoTopology.ts`, `demoMatrix.ts`, `demoHelm.ts` (all NEW)
- `ui/src/lib/mock/demoCore.ts`, `demoApps.ts`, `demoBatch.ts`, `demoNetwork.ts`, `demoCertManager.ts`, `demoRbac.ts`, `demoStorage.ts`, `demoEvents.ts`, `demoConfigData.ts`, `demoObject.ts` (extend; keep existing exports/signatures; `demoPodEnvironment(namespace, pod?)`)
- `ui/src/lib/mock/demoClock.test.ts`, `demoPods.test.ts`, `demoTopology.test.ts` (NEW, implementer-owned unit tests)

Tasks:
- [x] 1.1 `isDemoMode()` + refactor `discoverResources`; branch order per design D1.
- [x] 1.2 `demoClock.ts` + wire at the api boundary (D2); fix Node `createdAt` via overlay.
- [x] 1.3 `demoPods.ts` model; derive list rows, table Ready, `podDoc`, describe, containers, spec, events, env(pod), usage (D3).
- [x] 1.4 `demoTopology.ts` + `topologyGet` demo branch (D4); pod `ownerReferences` from the model.
- [x] 1.5 `demoMatrix.ts` overlays for every row of D5; mockup names verbatim (see evidence §5 for the minimal skips).
- [x] 1.6 `demoHelm.ts` + helm read/prepare/execute demo branches (D6).
- [x] 1.7 `kiri-dev` context + `isDemoCluster` + overlay server versions + safe list (D8).
- [x] 1.8 Implementer unit tests: clock rebase (pure), pod model invariants (Ready fraction == containers, `listPods` IP == describe IP), topology health worst-of.

Checks: `just ui-check` (`demoFixtures.read.test.ts` red → green; every existing test green), `just guard`.
DoD: acceptance green; `demo.test.ts` / `api.demo.test.ts` / `api.objectView.test.ts` untouched and green; no new dependency; no `any` in non-test code.

## 54-2 — Demo success paths
Allowed files:
- `ui/src/lib/api.ts` (only: demo branches in `manifestDocsDryRun`, `manifestDocsApply`)
- `ui/src/lib/mock/demoWrites.ts` (NEW)
- `ui/src/lib/mutation/mutation.ts` (demo branches in `prepareMutation`, `executeMutation`; header comment)
- `ui/src/lib/workload/workload.ts` (demo branches in `opsAccess`, `rolloutStatus`, `rolloutHistory`, `prepareDrain`, `cancelDrain`, `executeDrain`; cordon/uncordon/undo are served by the `mutation.ts` demo branch, not here)
- `ui/src/lib/portForward/portForward.ts`, `ui/src/lib/terminal/ipc.ts`, `ui/src/lib/terminal/podExec.ts` (demo branch only)
- `ui/src/lib/mock/demoWrites.test.ts`, `ui/src/lib/workload/workload.demo.test.ts` (NEW, implementer-owned)

Tasks:
- [x] 2.1 `demoWrites.ts` ticket map (TTL 300 s, single-use, injectable clock for tests) + mutation prepare/execute (D7).
- [x] 2.2 Multi-doc dry-run/apply demo (D7).
- [x] 2.3 Port-forward demo handle + `listPortForwards` (D7).
- [x] 2.4 Terminal + pod-exec demo session with the labelled banner (D7).
- [x] 2.5 Workload ops: drain (incl. PDB-blocked variant) + rollout status/history in `workload.ts`; cordon/uncordon/undo via the `mutation.ts` demo branch (Node targets, `namespace: null`) (D7).
- [x] 2.6 Implementer tests: ticket TTL expiry, drain Blocked vs clean, cordon toggles `opsActionsFor`.

Checks: `just ui-check` (`demoFixtures.write.test.ts` red → green; all existing tests green — especially `mutation.test.ts`, port-forward and terminal tests), `just guard`.
DoD: the guard tests stay green (no flag ⇒ needs-desktop; Tauri + flag ⇒ real IPC).

## 54-3 — "Demo data" strip (optional)
- [x] 3.1 DemoStrip component + one render line in App.tsx + tests (EVD-cs-54-demo-fixtures-3).
Allowed files: `ui/src/App.tsx` (one render line near the title bar), `ui/src/components/DemoStrip.tsx` (NEW), `ui/src/components/DemoStrip.test.tsx` (NEW). Renders only when `isDemoMode()`; text "Demo data — changes are simulated"; neutral chrome tokens, no new colour; `role="status"`.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)
| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/mock/demoFixtures.read.test.ts` | 54-1 | rows' Age ≠ createdAt at anchor+14d; pod list `0/1` vs inspector `1/2`; raw JSON container `app`; env `migrate`/`web`; topology is a single node; no cordoned Node / failed Helm release / `kiri-dev` |
| `ui/src/lib/mock/demoFixtures.write.test.ts` | 54-2 | demo prepare/dry-run/port-forward/terminal still reject or return nothing (`MUTATION_NEEDS_DESKTOP` etc.) |

Guards inside them (pass today, must stay green): flag off ⇒ needs-desktop rejections and unchanged contexts; Tauri + flag ⇒ real IPC; no secret-shaped strings.

> **Verification note:** the red state was written but NOT executed by the planner (test runs need approval and this session is non-interactive). The implementer's FIRST step is to run both files and confirm each non-guard test fails for the stated reason. A test that is wrong (rather than red for the right reason) goes back to the planner; do not edit it. Soft spots to check first: (a) the `Age` loop compares every kind with an `Age` column — a kind whose cell is legitimately not an age needs the planner to narrow it; (b) the `listResourceTable` argument cast, in case `ListTableArgs` has extra required keys; (c) fake timers fake only `Date`, so `vi.waitFor` and promises still work.

## Verification (all slices)
`just ui-check` · `just guard` · manual check in the browser demo (`VITE_K8X_DEMO=1`, `vite preview`) of: Deployment Topology, pod Environment, Scale/Restart/Delete/Cordon/Drain success dialogs, YAML apply, port-forward chip, terminal — evidence deferred (#32), but the implementer lists what they looked at.

## Definition of Done
- [ ] Acceptance + implementer tests green; no existing test edited
- [ ] No new dependency, no Rust, nothing persisted or logged, no secret-shaped fixture
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (planner → Opus/maintainer; each with a recommendation)
1. **Context name.** The mockup and #55 call for `kiri-dev`; today the demo shows `kind-k8x-test` (also non-prod). **Recommend** `kiri-dev` under the flag only (D8) so G2 screenshots match the mockup; plain mock mode stays pinned.
2. **Demo strip (54-3).** Banner in the app vs data-level labels only. **Recommend** keep the strip: a reviewer or screenshot must never mistake a simulated "Applied" for a real change; it is ~20 lines, gated on `isDemoMode()`.
3. **Stateless "success".** After a simulated scale/delete the tables do not change. **Recommend** stateless now (smaller, no cross-test leakage); if CS-45's review needs "row disappears after delete", add an in-memory overlay keyed by ref, cleared on reload.
4. **`prod-eu-west` in the demo.** G1 ruling: dropped from the demo context list (the acceptance asserts no prod/prd context under the flag); plain mock keeps it. CS-55's G2 verifies the safe flow with "Mark as safe" on `kiri-dev` (or a unit test), not by switching to a fake prod cluster.
5. **Helm mutations and pod shell.** Included (D6/D7) because the CS-53 and CS-51 reviews need them. **Recommend** keep; drop first if 54-2 grows.
6. **`api.ts` ownership.** Two serial slices touch it. **Recommend** rebasing onto `p1-integration` before 54-2 and no other `api.ts` slice running in parallel.
7. **Pod IP in the list.** The pods table has no IP column; the mismatch is `listPods` row IP (`10.244.x`) vs describe (`10.42.x`). The acceptance checks raw JSON vs describe only. **Recommend** the pod model also feeds `listPods` (D3) and the implementer asserts it in `demoPods.test.ts` (task 1.8).
