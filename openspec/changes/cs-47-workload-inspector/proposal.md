# CS-47 — Workload inspector + health

Phase 4 P1 #7 (critique §1 rows Deployment, DaemonSet, StatefulSet, Job, CronJob). Builds on the merged CS-46 frame; the frame is not redesigned. Zone C, UI only: no Rust, no new IPC, no `bindings.ts` change, no new dependency.

## Problem

- Workload health is invisible: `1/3 ready`, `ProgressDeadlineExceeded` and `FailedMount` do not reach the list row, the inspector header or Topology (Topology says "health unknown" for a Deployment).
- Deployment, DaemonSet, StatefulSet show no pods / ReplicaSets; StatefulSet shows no PVCs.
- Job conditions render raw (`Complete=True`), with no pod link and no logs shortcut; CronJob shows a raw cron with no next run and no child jobs.

## Change

1. Pure health model (`workloadHealthOf`) from conditions + counts + Warning events → `badge` for the frozen CS-46 `inspectorModelOf` input (CS-46 OQ6), a status banner, a synthetic **Health** column on the five workload lists, and an overlay on Topology node health.
2. Overview sections per kind: Pods, ReplicaSets (Deployment), Jobs (CronJob), Claims (StatefulSet), rendered Conditions, CronJob schedule with next run. Rows link through the existing `onShowResource`; pod rows get a Logs shortcut when the host provides one.
3. One shared, fail-soft Warning-events read per namespace scope (`v1/events`, `fieldSelector=type=Warning`) feeds list, inspector and Topology.

## Out of scope

- Rust / backend ownership data (design OQ1), IANA time zones in next-run (OQ2), health of CRD workloads, Pod/Node/Certificate health (CS-48), list frame (CS-44), mutation flows (unchanged).

## Already fixed before this change (dropped from scope)

- `break-all` wrapping ("0 u navailable") — CS-46 slice 46-3.
- Single icon-action row, ⋯ menu, tabs, `badge` slot, Related tab slot — CS-46.
- Ready cell tone (`toneOfReady`) on the list — CS-35; this change adds the *word* and the warning-event signal, not the tone.
