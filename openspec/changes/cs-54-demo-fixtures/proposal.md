# CS-54 — Demo fixtures (Phase 4 §5)

## Why
The Phase 4 critique (`docs/vi/design/reviews/2026-11-26-phase4-visual-critique.md` §5, §7) found the browser demo (`VITE_K8X_DEMO=1`) cannot support a G2 review: the first review ran on a data-less mock ("thiếu data"), and the second found fixture contradictions and no success path for any write flow. Every later CS-43..CS-53 G2 review needs one consistent, believable cluster.

## What (in scope)
1. **One clock.** Created (inspector Metadata) and Age (table/Overview) agree on any day the demo is opened. Table rows derive from the fixed `DEMO_ANCHOR` (2026-11-12) while the inspector measures against `Date.now()` — a gap that grows daily (the 13–14d drift in the critique). Node has a second, real bug: its pinned row says `90d` but its `createdAt` is 15d.
2. **Pod coherence.** List Ready/IP, inspector, raw JSON, container list and Environment section describe the same pod (containers `api` / `istio-proxy` / `migrate`).
3. **Owner chain for Topology.** Deployment → ReplicaSet → Pod, with a degraded health signal.
4. **Kind matrix.** At least one fixture per kind of critique §1, including the three states of the mockup: a degraded Deployment (`payments-gateway`, 1/3, `ProgressDeadlineExceeded`), a failing Certificate (`pay-tls`, Ready=False), a cordoned Node (`node-c`).
5. **Helm fixture** (deployed + failed releases, history, masked values).
6. **Demo-only success paths** for mutation prepare/execute (delete/scale/restart/cordon/drain), YAML dry-run/apply, port-forward, terminal. Stateless, single-use-ticketed, labelled as demo.
7. **Non-prod demo context `kiri-dev`** (#55 untouched: writes stay enabled in the demo because the context is not safe).
8. **No real-looking secrets** (guard test).

## Out of scope
- Rust, `bindings.ts`, real IPC behaviour, `package.json`, Zone A/B.
- A stateful demo (a "scaled" Deployment keeps showing its old replicas — Open question 3).
- Editing any pinned CS-13a/CS-16/CS-21 fixture (superset rule kept).

## Decided (Opus self-approved G1, #52)
- **Gate = `isMockMode() && VITE_K8X_DEMO`** for every new behaviour. Plain mock mode (all existing tests) and any Tauri build are unchanged — a Tauri build with the flag must never fake "applied". One helper `isDemoMode()` in `api.ts`.
- **Zone C.** No Zone A/B file touched; reviewer Claude. The Tauri-guard test is part of the acceptance.
- Context `kiri-dev` is **demo-flag only**; `MOCK_CONTEXTS` / `MOCK_DISCOVERY_CLUSTERS` stay verbatim.
