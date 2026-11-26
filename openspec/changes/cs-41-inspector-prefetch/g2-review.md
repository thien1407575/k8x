# CS-41 — G2 whole-change review

VERDICT: APPROVED (after fix round 1; initial verdict CHANGES REQUESTED at 7ef689f)

Scope: `git diff ai/cc/p1-integration...HEAD` (17 files incl. change docs and the module's own test; code: inspectorPrefetch.ts, useInspectorPrefetch.ts, App.tsx, InspectorView.tsx, new App/InspectorView/module tests, integrity-ack edits in App.inspector.test.tsx and InspectorView.prefetch.test.tsx). `cd ui && pnpm exec vitest run`: 399 files / 3924 tests, all passed. Not run: tsc, eslint, just guard.

## Checked (no issue)

- Module API matches design §2: exported names/constants, clamp, schedule no-op on same scope or empty pods, new scope bumps generation and replaces queue, load joins in-flight and never short-circuits on a fresh entry (revalidation), rejections never cached, prefetch branch swallows rejection, stale in-flight keeps its cap slot, LRU 64, TTL expiry on peek.
- Concurrency cap 4 via `active` counter; first N rows in given (display) order; stale generation result not stored.
- Keys are `cluster/namespace/pod`, so another cluster's data cannot be served; peek in App uses `activity.clusterId`.
- Subset mode: `enabled` false gives `cancel()` and no schedule. `clear()` on unmount (also fine under StrictMode: lastScopeKey reset so the effect reschedules).
- InspectorView seed read once in useState initialisers; `loading` false and `hasDataRef` true when seeded; mount load unchanged; no prop or null means old behaviour.
- App wiring touches only the hook call and the InspectorView props; `describePod` still used by port-forward.
- No package.json/lockfile/api.ts/bindings.ts/crates change; no `any`; no console.* or storage in new code.
- I-1 (7ef689f): only unused peek parameters dropped. Within the ack.
- I-2: all counts rebased via baseline; no test deleted, prefetch not disabled or mocked; target-identity assertions (`endsWith(:order[1])`, order[2] never called) kept.

## Findings

- MAJOR — `ui/src/App.inspector.test.tsx:300-301` (stale-tab test, "turns stale after a context switch"). `settlePrefetch()` ends with `base = fake.describes.length`, so the `await settlePrefetch(); expect(calls()).toHaveLength(0)` pair is a tautology: `calls()` is always empty right after the baseline is reset. The original `expect(fake.describes).toHaveLength(1)` ("clicking the stale tab does not call describe") is now unenforceable, which goes beyond the I-2 ack ("keys with no panel make no call" must still hold; do not weaken). Fix: capture the baseline BEFORE clicking the stale tab (e.g. `const b = fake.describes.length` after the second `settlePrefetch()` that follows connectTo, with no later reset) and assert `fake.describes.slice(b)` is empty after the click and a wait; or make `settlePrefetch` not reset base when called for the final check.
- MED — `ui/src/lib/useInspectorPrefetch.ts:48-50`. `if (!hasRows) return;` after a namespace switch (rows filtered to the new namespace are empty, e.g. empty namespace or slow first sync) does not call `cancel()`, so the old namespace's queue keeps running (up to 20 describes) until new rows arrive, contrary to "namespace switch stops old queue" (design §4 relies on the scope key change, which only happens with rows). Suggest `prefetch.cancel()` when the scope (clusterId/namespace) changes and rows are empty. Deferred to CS-H2 (bounded: reads only, 4 concurrent, results still valid for that namespace).
- LOW — `ui/src/App.inspector.test.tsx:296-300`. The stale test's baseline resets also hide any describe call between the context switch and settle; the ack intent was to ignore only warm-up of the new cluster. Resolved together with the MAJOR fix.
- NIT — `ui/src/lib/useInspectorPrefetch.ts:38-41`. In all-namespaces mode, the first non-empty (possibly partial) row list defines the 20 prefetched; later display-order changes are ignored by design (same-scope no-op). Accepted per design, noted only.

Reviewed-Commit: 7ef689f

## Fix round 1 (Opus, 2026-11-26)
- MAJOR `App.inspector.test.tsx:300-301` fixed: the stale-tab test no longer calls `settlePrefetch()` after the click; it flushes timers without moving the baseline taken before the click, so a describe call caused by clicking the stale tab fails the test again (original intent restored). File: 13/13 pass; eslint, tsc clean; `BASE_REF=c2fd369 just guard` OK.
- MED/LOW/NIT above deferred to CS-H2.
