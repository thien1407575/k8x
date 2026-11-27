# CS-47 — Design (FROZEN interfaces: §2–§6)

Design-gate: Opus self-approves at G1 (#52). Uses the CS-46 frame unchanged: `inspectorModelOf({..., badge})`, `InspectorFrame` `tabs`, `InspectorRelated` `children` slot.

## 1. Layering

```
cluster JSON doc (ObjectBody onStatus.jsonText) ─┐
Warning events (useWarningEvents, 1 call/scope) ─┼─► workloadHealthOf ─► badge · banner · list chip · topology overlay
child lists (useWorkloadChildren, ≤3 calls)      ┘
```

Pure modules in `ui/src/lib/inspect/workload/` (stubs committed, tests red): `health.ts`, `conditions.ts`, `cron.ts`, `related.ts`; and `ui/src/lib/topology/healthOverlay.ts`. All read cluster JSON defensively (never throw); cluster text is shown only through `displayText`.

## 2. Health (`health.ts`, frozen)

`workloadHealthOf(kind, doc, ctx?) → { tone, label, reasons }`, `workloadKindOf(gvr)`.

| Kind | Rule (first match wins) | tone · label |
|---|---|---|
| Deployment / StatefulSet | desired = `spec.replicas` (default **1**); desired 0 | muted · Scaled to 0 |
| | ready 0 of desired > 0 | err · Unavailable |
| | ready < desired, or `Progressing=False`, `ReplicaFailure=True`, `Available=False` | warn · Degraded (reason e.g. `Rollout stuck: ProgressDeadlineExceeded`) |
| | Deployment `updatedReplicas` < desired | info · Updating |
| | otherwise | ok · Healthy |
| DaemonSet | `desiredNumberScheduled` 0 | muted · No nodes |
| | `numberReady` 0 of desired | err · Unavailable |
| | ready < desired, `numberUnavailable` > 0 or `numberMisscheduled` > 0 | warn · Degraded |
| | otherwise | ok · Healthy |
| Job | `Failed=True` | err · Failed (reason) |
| | `Complete=True` | ok · Complete |
| | `spec.suspend` / `Suspended=True` | muted · Suspended |
| | active > 0 and failed > 0 | warn · Retrying |
| | active > 0 | info · Running |
| | otherwise | muted · Pending |
| CronJob | `spec.suspend` | muted · Suspended |
| | `ctx.lastJobFailed` | warn · Last run failed |
| | otherwise | ok · Active |

Warning escalation (`ctx.warnings`): only an `ok`/`info` result becomes warn · **Warnings** (reason appended); it never softens warn/err. Degraded is `warn`, not `err`, as in the mockup.

Badge: `ModelBadge = { tone, text: label }` (CS-46 tones cover ok/warn/err/info/muted). Tone is never alone: badge/chip = icon + text + colour. `TONE_VIEW` is a private const of `ResourceTable.tsx`, so both inspector and list render through one NEW shared `components/inspector/workload/HealthChip.tsx` (icon names `check|warning|error|info|status-dot`, same classes; `muted` maps to the neutral view). `ResourceTable` imports it; `TONE_VIEW` is not exported or changed.

## 3. Conditions (`conditions.ts`, frozen)

`conditionRowsOf(doc) → ConditionRow[]` `{ type, state: Yes|No|Unknown, tone, reason, message, since }`. Polarity: positive = Available, Progressing, Complete, Ready, Initialized, PodScheduled, ContainersReady (True ok, False warn); negative = Failed, ReplicaFailure, FailureTarget (True err, False ok); any other type with True → muted. Unknown → muted. Sorted worst first. Rendered as a table (Condition · State chip · Reason · Since); the message wraps under the row; never `Type=True`.

## 4. CronJob next run (`cron.ts`, frozen)

`nextRunOf(schedule, from, timeZone?) → at | invalid | unsupported`. Own 5-field evaluator in UTC (#36: no dependency). Shown as `Next run · 2026-11-27 00:00 UTC · in 11h` plus the raw schedule in mono. Suspended → "Suspended — no next run". `unsupported` (IANA zone ≠ UTC) → "Next run not computed for timeZone Europe/Paris" + raw schedule (OQ2). `invalid` → raw schedule + "Schedule not recognised". The relative time ticks every 30 s only while the Overview tab is selected.

## 5. Children without IPC (`related.ts` + `useWorkloadChildren`)

The list Table carries no `ownerReferences`, so ownership is derived (**OQ1**):

- Pods: `listResourceTable({ pods, namespace, labelSelector: podSelectorOf(doc), limit: 200 })`, then `ownsChild(parent, "Pod", name)` as a guard (a `web` Deployment never claims `web-api-…` pods). `podSelectorOf === null` → no call, "No selector".
- Deployment ReplicaSets: same selector on `replicasets` filtered by `ownsChild(..., "ReplicaSet")`; the row with the newest `createdAt` and a non-zero Ready is tagged `current`.
- CronJob Jobs: list `jobs` in the namespace (limit 200), `ownsChild(cron, "Job", name)`, newest first, show 10, "Show all" opens the Jobs list via `onShowResource`. `lastJobFailed` = newest child's Status cell is `Failed`.
- StatefulSet claims: `claimGroupsOf(doc, name)`; one `persistentvolumeclaims` list in the namespace; each expected name shows its Status cell (Bound ok, Pending warn, absent "Not created" muted).
- Job pods: the Job's `spec.selector` → pods.

Rules: calls start after the doc loads, once per (identity, refresh tick); stale responses are dropped by identity; 403/404/timeout → that section shows "Can't list <kind> (<code>)" and the rest still renders; the Overview never waits on them. Section titles carry counts (`Pods 3 · 1/3 ready`). Pod rows: name link (`onShowResource`, gvr `v1/pods`), Status chip (`toneOfStatus`), Restarts, Node; optional icon button `Logs` (`aria-label="Logs for <pod>"`, ≥ 24 px, #57) when the host passes `onOpenLogs`.

Every call uses the object's own namespace and the window's cluster (#34): no cluster/context parameter is added anywhere.

## 6. Warning events + Topology overlay

`useWarningEvents({ clusterId, namespace | null })` → one `listResourceTable` of `v1/events` with `fieldSelector = WARNING_EVENTS_FIELD_SELECTOR`, limit 500, `allNamespaces` when namespace is null. Returns `{ columns, rows, status }`; in-flight de-duplication per scope; refetch on the owning view's refresh tick; failure → `status "error"` and consumers behave as "no warnings" (no banner, no toast). `warningsFor(columns, rows, parent)` rolls events on the workload and on its owned pods up to the workload.

Consumers:
- Inspector header badge/banner: `workloadHealthOf(kind, doc, { warnings, lastJobFailed })`. The banner (warn/err) lists the reasons and a "View N warning events" button that selects the Events tab. Pod-level events stay on the pod.
- List: §7.
- Topology: `TopologyPanel` gets optional `rootHealth?: { id: string; tone: BadgeTone }` (inspector mount) and always applies the warning roll-up for workload nodes through `overlayHealth(topology, map)` after the result loads (map = `topoHealthOfTone(rootHealth.tone)` for the root + `warn` for any workload node with `warningsFor` ≠ null). It never improves a node; `info`/`muted` give no opinion. `TopologyGraph` and the legend are untouched (they already draw `node.health`).

## 7. List row (`rowHealth.ts`, implementer-owned tests)

For the five workload gvrs only, `ResourceTable` appends one synthetic **Health** column before Age: chip = icon + label from `rowHealthOf(kind, columns, cells, warnings)` — cell data only (`Ready x/y`, DaemonSet `Desired`/`Ready`, Job `Status`/`Completions`, CronJob `Suspend`) plus `warningsFor`. No per-row fetch. Sortable by `TONE_RANK`. Existing columns, sort, selection and `toneOfReady` are untouched; other kinds unchanged. The warnings read is skipped for non-workload lists.

## 8. Inspector composition (47-2)

`ObjectInspector` (additive): `kind = workloadKindOf(gvr)`; null → nothing changes. Otherwise pass `badge` to `inspectorModelOf` and render a `WorkloadOverview` block at the top of the Overview tabpanel. The Events tab keeps its own-events count; the badge counts the rolled-up warnings. The Related tab keeps `ownerReferences` (Job → CronJob link already works). No new tab, no frame change.

Overview order: banner · Summary facts (Deployment Replicas/Strategy/Selector; DaemonSet Desired/Ready/Misscheduled; StatefulSet Replicas/Pod management/Update strategy; Job Completions/Parallelism/Duration/Backoff; CronJob Schedule/Next run/Concurrency/Last schedule/Suspend) · Pods / ReplicaSets / Jobs / Claims · Conditions · existing sections. The existing `deploymentSection` is kept as is.

## 9. Backend data gaps (no Rust here)

- Exact ownership of Pods/ReplicaSets/Jobs and event→workload attribution need `ownerReferences` / `involvedObject` (Table omits them) → OQ1.
- IANA `timeZone` next run → OQ2.
- A pod-level `FailedMount` reaches a StatefulSet header only through the naming roll-up.

## 10. Risks

`ResourceTable.tsx` and `TopologyPanel.tsx` are hot (CS-44 list frame): rebase onto `p1-integration` first, additive edits only. The events call is one extra bounded (500), fail-soft request per workload list view. Heuristic ownership can mis-attribute only when two workloads share a name prefix and a controller-hash-shaped suffix; the selector call plus the `ownsChild` guard make that practically impossible for Pods.
