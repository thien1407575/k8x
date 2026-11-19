# CS-21 slice 21-2a — Opus review (Zone C)

VERDICT: APPROVE (slice code); merge still waits on maintainer web-demo review (DoD 3) + integrity-ack.
Reviewed: 6c86b20..8c18c6e (code a9191ca: App.tsx, PodsTable.tsx, ResourceTable.tsx, registry.ts). Reviewer: claude-opus-5-5, headless ops tick 2026-11-16.

Gates re-run by reviewer: `BASE_REF=ai/cc/p1-integration just guard` exit 0 (changed=64, zoneA=0 zoneB=0, test-integrity OK); `VITE_K8X_DEMO=1 pnpm build` exit 0. Implementer evidence EVD-10/11: ui-check 1653/1653, just check exit 0. a9191ca touches no tests; 8c18c6e is docs/evidence only.

Rulings R1–R4 (6c86b20, Sonnet planner) — RATIFIED by Opus: R1 `openOnClick`; R2 `gvr?` + schema `required: ["name"]` with dispatch-level `invalidArgs` for pods without namespace (editYaml stays mutating/agent-forbidden/no CLI); R3 one shared 150 ms retarget timer, panel-open checked at schedule and fire time, never opens a panel; R4 rendered-columns snapshot captured before dispatch under the tab dedupeKey.

Evolved pins — RATIFIED (intent preserved, not weakened): `App.inspector.test.tsx` ×3 click→`selectPodByKeyboard` (empty-right-zone intent kept); `registry.test.ts` editYaml keys/required (pod-namespace requirement moved to dispatch, covered by `registry.gvr.test.ts`); `AppWiring.test.tsx` RBAC count 1..2/target. integrity-ack label = maintainer.

Advisory (non-blocking, fix in 21-2c or a small fix-up by the implementer):
- A1 `objectSnapshotRef` is never pruned and retarget does not delete the target key: click A (snapshot stored) → ↓ B → ↑ A renders A's stale overview, while design says retarget = manifest only. Fix: delete the key in the retarget path (and on tab close).
- A2 Retarget does not check that the open inspector belongs to the same cluster/table context; acceptable for now (single-window context per DECISIONS #34).
