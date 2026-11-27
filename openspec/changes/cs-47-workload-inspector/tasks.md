# CS-47 — Tasks: workload inspector + health

Spec: `proposal.md`, `design.md` (frozen §2–§6), `specs/workload-inspector/spec.md`, `ui-ux.md`, `feature.md`, `mockup.html`. Branch per slice from `ai/cc/cs-47-workload-inspector`. Acceptance tests are planner-owned and **READ-ONLY**; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Zone C throughout; reviewer: Claude (no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`, the frozen CS-46 files `inspectorModel.ts` / `InspectorFrame.tsx`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 47-1 pure libs + hooks | C | ui | Sonnet | red tests below | Claude |
| 47-2 inspector overview | C | ui | Sonnet | 47-1 | Claude |
| 47-3 list Health column + Topology overlay | C | ui | Sonnet | 47-1 (47-2 for `rootHealth`) | Claude |

UI lane is serial. 47-3 touches hot files: rebase onto `p1-integration` first.

## 47-1 — Pure libs and hooks

Allowed files:
- `ui/src/lib/inspect/workload/health.ts`, `conditions.ts`, `cron.ts`, `related.ts` (replace the stub bodies; keep every exported name/signature)
- `ui/src/lib/topology/healthOverlay.ts` (replace the stub bodies)
- `ui/src/lib/inspect/workload/rowHealth.ts` + `rowHealth.test.ts` (NEW, implementer-owned: `rowHealthOf(kind, columns, cells, warnings?) → WorkloadHealth | null`; Deployment/StatefulSet `Ready x/y`, DaemonSet `Desired`/`Ready`, Job `Status`/`Completions`, CronJob `Suspend`; unknown/missing column → null)
- `ui/src/lib/inspect/workload/useWarningEvents.ts` + `useWarningEvents.test.tsx` (NEW, implementer-owned: one call per scope, in-flight de-dup, error → status `error` and no throw, refetch on tick, stale scope dropped)

Tasks:
- [x] 1.1 `workloadHealthOf` / `workloadKindOf` per design §2.
- [x] 1.2 `conditionRowsOf` per §3. 1.3 `nextRunOf` per §4 (no dependency).
- [x] 1.4 `podSelectorOf`, `ownsChild`, `claimGroupsOf`, `warningsFor` per §5/§6 (names built from escaped strings, never `new RegExp` on raw input).
- [x] 1.5 `topoHealthOfTone`, `overlayHealth` per §6.
- [x] 1.6 `rowHealthOf`, `useWarningEvents` per §6/§7. Evidence: `evidence/EVD-cs-47-workload-inspector-1.txt`.

Checks: `just ui-check`. DoD: the five red files green; implementer tests green; `git diff --stat` only Allowed files.

## 47-2 — Inspector overview

Allowed files:
- `ui/src/components/inspector/ObjectInspector.tsx` (only: workload kind detection, `badge` into the model call, `WorkloadOverview` at the top of the Overview panel, `rootHealth` into the existing `topology` prop, optional `onOpenLogs` prop)
- `ui/src/components/inspector/workload/WorkloadOverview.tsx`, `WorkloadSections.tsx`, `ConditionsTable.tsx`, `HealthChip.tsx`, `useWorkloadChildren.ts` (NEW; `HealthChip` is also imported by 47-3)
- `ui/src/components/inspector/workload/WorkloadOverview.test.tsx`, `useWorkloadChildren.test.tsx` (NEW, implementer-owned)
- `ui/src/App.tsx` (only: pass `onOpenLogs={(pod) => openLogs(pod)}` to the ObjectInspector mount; `openLogs(pod: PodRef)` exists in App and is the CS-15 entry point, so the prop is wired, not omitted - G1 ruling on OQ6)

Tasks:
- [x] 2.1 Header badge from `workloadHealthOf` (non-workload kinds: unchanged DOM, no new call).
- [x] 2.2 Banner for warn/err with reasons + "View N warning events" → Events tab.
- [x] 2.3 Summary facts, Pods / ReplicaSets / Jobs / Claims sections, section-local error state (design §5, §8).
- [x] 2.4 Rendered Conditions table (§3); CronJob schedule + next run + suspended/unsupported/invalid states (§4).
- [x] 2.5 Pod/RS/Job/PVC links via `onShowResource`; Logs icon per pod row when `onOpenLogs` given (#57).
- [x] 2.6 Implementer tests (evidence: `evidence/EVD-cs-47-workload-inspector-2.txt`): (a) Deployment 1/3 + ProgressDeadlineExceeded → badge Degraded, banner, owned pods listed, sibling-prefix pod absent; (b) one Pods call per identity and refresh tick; a failing Pods call leaves Conditions rendered; (c) StatefulSet shows PVC names and statuses; (d) Job Failed condition → err chip, not `Failed=True`; (e) CronJob next run text, Suspended and unsupported-timezone states; (f) a Pod/Service inspector issues no workload call; (g) retarget between two workloads never shows the first one's pods.

Checks: `just ui-check`, `just guard`. DoD: implementer tests green; existing `ObjectInspector.*` tests green (or listed under Integrity-ack); `git diff --stat` only Allowed files.

## 47-3 — List Health column and Topology overlay

Allowed files:
- `ui/src/components/ResourceTable.tsx` (only: synthetic Health column for the five workload gvrs + `useWarningEvents` for them)
- `ui/src/components/topology/TopologyPanel.tsx` (only: optional `rootHealth` prop and the overlay after load)
- `ui/src/components/ResourceTable.workloadHealth.test.tsx`, `ui/src/components/topology/TopologyPanel.health.test.tsx` (NEW, implementer-owned)
- `ui/src/lib/mock/demoMatrix.ts` (only if the demo Warning events lack a matching `Object` cell for `payments-gateway` (Deployment) / `payments-db` (StatefulSet); fixture rows only)

Tasks:
- [x] 3.1 Health column: chip icon + text + tone, sortable by `TONE_RANK`, absent for other kinds, hidden by the existing column controls like any column.
- [x] 3.2 A failed events read leaves the list unchanged (no error banner).
- [x] 3.3 `TopologyPanel`: overlay Deployment/StatefulSet/DaemonSet/Job/CronJob nodes; inspector passes `rootHealth`; the node `aria-label` reflects the overlaid health.
- [x] 3.4 Tests (evidence: `evidence/EVD-cs-47-workload-inspector-3.txt`): (a) Deployments list shows Degraded for 1/3 and a Warnings chip when only an event exists; (b) Pods list makes no events call; (c) sort by Health puts Unavailable/Degraded first; (d) Topology Deployment node `warn` when the pod graph is `ok` but an event exists; never improves a `bad` node.

Checks: `just ui-check`, `just guard`. DoD: tests green; existing `ResourceTable.*` and `TopologyPanel.*` tests green or listed under Integrity-ack.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/inspect/workload/health.test.ts` | 47-1 | stub throws "not implemented" |
| `ui/src/lib/inspect/workload/conditions.test.ts` | 47-1 | same |
| `ui/src/lib/inspect/workload/cron.test.ts` | 47-1 | same |
| `ui/src/lib/inspect/workload/related.test.ts` | 47-1 | same |
| `ui/src/lib/topology/healthOverlay.test.ts` | 47-3 (lib in 47-1) | same |

Not covered by red tests (implementer-owned): hooks, `rowHealthOf`, all component wiring (listed per slice).

> Verification note: the red state was reasoned from the stubs but NOT executed by the planner (`vitest` runs need approval this session cannot grant). The implementer's first step is to run the five files and confirm each fails with "not implemented"; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it. Date-sensitive cases in `cron.test.ts` use a fixed `from` (2026-11-26T12:03:20Z, a Thursday).

## Integrity-ack (pre-listed, Opus decides at G2)

Expected: none for 47-1. 47-2/47-3 may disturb tests that assert the exact DOM or column set of workload kinds (`ObjectInspector.test.tsx`, `ObjectInspector.body.test.tsx`, `ResourceTable.*.test.tsx` that use a Deployments fixture and count columns). Allowed edit: update the count/query to include the new element; never delete the intent; never weaken a target-identity, one-call or safe-cluster assertion. Commit alone as `test(cs-47): integrity-ack replacements [integrity-ack]`.

## Definition of Done
- [ ] Acceptance + implementer tests green; `just ui-check` / `just guard` green except reported acks
- [ ] No new dependency, no new IPC, no Rust, nothing persisted or logged
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (planner → Opus; each with a recommendation)

1. **Ownership and event attribution without `ownerReferences`.** The Table omits them; children and warning roll-up use selectors + controller naming. **Recommend** ship the heuristic (guarded by selector + strict name shapes); if the maintainer wants exactness, open a separate Rust change that adds `ownerReferences`/`involvedObject` to the table row or a `workload_health` command. Not planned here.
2. **CronJob `timeZone` other than UTC.** No dependency allowed (#36); hand-rolled IANA offsets are error-prone. **Recommend** show "not computed for <zone>" now; a follow-up may use `Intl.DateTimeFormat`.
3. **Controller time zone.** With no `spec.timeZone`, kube-controller-manager uses its own zone (usually UTC). **Recommend** label the result "UTC" and keep the raw schedule beside it.
4. **Health column vs. Ready cell.** One more cell on five lists. **Recommend** accept (the mockup shows it); CS-44 owns column defaults, so default-visible but hideable.
5. **Event TTL.** Events live about an hour, so a "Warnings" badge fades without any action. **Recommend** accept and say "last hour" in the banner and tooltip.
6. **Logs shortcut host.** ObjectInspector has no logs capability today (`caps.logs: false`). **Recommend** the optional `onOpenLogs` prop only, wired in App if a namespace+pod command exists, otherwise omitted (no dead buttons).
7. **Events call volume.** One extra `v1/events` list per workload list/inspector scope. **Recommend** accept (bounded 500, de-duplicated, fail-soft); revisit with CS-54 measurements.
