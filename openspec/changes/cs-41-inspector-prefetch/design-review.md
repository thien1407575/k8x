# CS-41 — G1 design review (Opus, self-approved per DECISIONS #52)

VERDICT: APPROVED
Reviewed-Commit: 371e282dec669cfa5c4502ae9464ccb2820a19ae
Reviewer: Claude Opus 5.5 (headless ops tick), 2026-11-26
Mockup: none (UI layout unchanged; only first-paint timing of the Inspector).

## Review
- Scope matches the maintainer request (TASKS CS-41): first ~20 rows in display order, ≤4 concurrent, short in-memory TTL cache keyed cluster/namespace/pod, cancel on namespace/cluster switch, Inspector seeded from cache then revalidated.
- Zone C only: no Rust, no new IPC, no capability change, no dependency. Cache is a per-App closure, memory only, never persisted or logged; describe payload carries env references, not Secret values (revealed values stay in InspectorEnvironment, not prefetched). Safe-cluster windows may prefetch (#55 reads allowed).
- Frozen API (design §2 stub) is coherent: generation counter discards stale results; prefetch branch swallows rejections, user `load` propagates them; in-flight join prevents duplicate calls; stale in-flight keep their slot (hard load bound).
- InspectorView change is additive/opt-in (`peekDescribe` read once in initialisers); absent/null = today's behaviour, guarded by the red file's guard cases.

## Red-test verification (Opus ran vitest 2026-11-26, planner could not)
- `ui/src/lib/inspectorPrefetch.test.ts`: 24/24 fail on the stub's "not implemented" — red for the right reason.
- `ui/src/components/inspector/InspectorView.prefetch.test.tsx`: 3 fail (skeleton present / `inspector-fetched` absent on first render); guard cases pass — red for the right reason.

## Rulings
- OQ-1..OQ-7: planner recommendations accepted as written (constant 20, no setting; subset mode off; events not prefetched; backend watcher cache = follow-up change after measuring; stale in-flight count toward the cap; existing App tests seeing extra describePod calls -> Integrity-ack decided by Opus, loosen counts only; revalidation errors use the existing frames).
- Base: cs-41 is already on p1-integration 7bb2ff8 — no rebase needed before 41-2 unless p1-integration moves.
- Workers: run `just ui-check` (single-file `pnpm -C ui test` is outside the headless allowlist).
- Review: 41-1/41-2 are not interface-defining beyond the frozen stub -> no per-slice blocking review; one G2 on the whole change.
