# CS-54 G2 whole-change review (slices 54-1..54-3, Zone C UI)

**Verdict: APPROVED** (Opus, 2026-11-26)

Diff `ai/cc/p1-integration...HEAD`: 35 files (+3313/-14). Zone A/B: none (zone-guard 0/0). No Rust, bindings, package or lock change.

## BLOCKING
None.

## Conformance
- Allowed files per slice: all touched code files are in the 54-1/54-2/54-3 lists (api.ts, mock/demo*, mutation.ts, workload.ts, portForward.ts, terminal/ipc.ts, podExec.ts, App.tsx one line, DemoStrip). Pinned `MOCK_*`, `discovery/fixtures.ts`, `demo.ts`, `demoShared.ts`, `bindings.ts` untouched.
- G1 condition 1: `isDemoMode()` = `isMockMode()` AND flag exactly "1"/"true". Every demo branch in api.ts, mutation.ts, portForward.ts, ipc.ts, podExec.ts, workload.ts precedes the mock branch; mock branches unchanged. A Tauri build without `VITE_K8X_MOCK` cannot reach a demo branch (write guard tests green).
- Condition 2: rows and documents rebased in the same call path; only `demoClock.ts` calls `Date.now()` (grep). Data modules and demoWrites use no `Date.now`, `Math.random`, `console`, `any`, `@ts-*`, `eslint-disable`.
- Condition 4: demo `prepareMutation` accepts Node targets for cordon/uncordon, non-demo target gives a 404 `IpcError` (never needs-desktop); tickets single-use (spent even when expired), TTL 300 s, one map shared by mutation/apply/drain.
- Condition 5/6: demo shell reads nothing, runs nothing, banner `[k8x demo]`; Secret docs are `refused`, no secret-shaped strings (guard test green).
- Condition 8: DemoStrip `role="status"`, text only, tokens `border-border2 bg-panel2 text-muted` (all @theme), renders null outside demo mode.
- `unwrap`/`expect`/`panic` equivalents: none in non-test code (`as` casts only on `rebaseDeep` results, typed at the call site).

## Integrity acks
- I-5 (Opus, applied at 54-1 in 370bd7b, justified: D2 rebases event times and failing pods source events from the pod model, so the old reference `demoEvents` no longer equals the served value): `ui/src/lib/api.objectView.test.ts:14` (import `demoServedEvents`), `:21` (`vi.useRealTimers()` in afterEach), `:102-116` (test pinned to `DEMO_ANCHOR` with Date-only fake timers, compares against `demoServedEvents`). Intent preserved: still asserts the adapter returns the per-row events for every namespaced demo row, some non-empty.
- Workers declared no other acks (54-3 log: "không cần"). No ack applied in this G2; no existing test other than the above was changed.

## NON-BLOCKING (-> CS-H2)
| Sev | Where | Note |
|---|---|---|
| LOW | `mock/demoWrites.ts` `take`/`issue` | tickets are not bound to `clusterId`/window; a ticket from one demo cluster executes under another. Harmless in a simulated flow. |
| LOW | `api.ts` ~1404/1445/1483 | three legacy direct `VITE_K8X_DEMO` reads remain (D1 said consolidate to `isDemoMode()`); behaviour identical today, drift risk. |
| LOW | `workload.ts:260` | `opsAccess` has no demo branch (comment only); demo answers like plain mock, which is intended but untested under the flag. |
| NIT | `workload.ts` `cancelDrain` | returns `false` in demo; a UI that offers Cancel mid-drain shows nothing. Drain is synchronous so unreachable. |
| NIT | `demoShell` | banner emitted via `setTimeout(0)`; a test that closes immediately never sees it (by design, but undocumented). |
| NIT | DemoStrip | contrast 4.5:1 not measured (EVD deferred, #32). |
| NIT | Residual (G1) | Tauri build with both `VITE_K8X_MOCK=1` and `VITE_K8X_DEMO=1` simulates writes; labelled by DemoStrip. |

## Checks
- `just ui-check`: tsc + eslint clean; vitest 432 files / 4502 tests passed (full run, no RollbackDialog flake).
- `just guard` (BASE_REF=ai/cc/p1-integration): zone-guard changed=35 zoneA=0 zoneB=0; test-integrity OK.
- Nothing compiled in Rust; no `CARGO_BUILD_JOBS` needed.
