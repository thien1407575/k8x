# CS-41 — Tasks: prefetch pod Inspector data

Spec: `proposal.md` ("Decided (2026-11-26)"), `design.md` (frozen: §2 module API, §3 InspectorView prop, §4 hook), `specs/inspector-prefetch/spec.md`, `ui-ux.md`, `feature.md`. Branch per slice from `ai/cc/cs-41-inspector-prefetch`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack, reported, not edited. Zone C throughout; reviewer: Claude (no `security-reviewer` needed — no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 41-1 cache module | C | ui | Sonnet | red `inspectorPrefetch.test.ts` | Claude |
| 41-2 InspectorView seed + hook + App wiring | C | ui | Sonnet | 41-1 | Claude |

Two small slices in one lane; may be folded into one PR if the implementer finishes 41-1 quickly. 41-2 must not start before 41-1 is green (same lane, `App.tsx` is a hot file — rebase onto `p1-integration` first).

## 41-1 — Cache module

Allowed files:
- `ui/src/lib/inspectorPrefetch.ts` (replace the stub body; keep every exported name/signature)

Tasks:
- [x] 1.1 `clampPrefetchCount` (integer floor, NaN/negative → 0, max 50).
- [x] 1.2 `createInspectorPrefetch`: cache (TTL, LRU), queue, generation, concurrency, `schedule` / `peek` / `load` / `cancel` / `clear` per design §2.
- [x] 1.3 Prefetch branch swallows rejections (no unhandled rejection); no `console.*`, no storage.

Checks: `just ui-check` (`inspectorPrefetch.test.ts` red → green; every existing test green), `just guard`.
DoD: acceptance green; no new dependency; no `any`; ESLint clean.

## 41-2 — InspectorView seed, hook, App wiring

Allowed files:
- `ui/src/components/inspector/InspectorView.tsx` (new optional `peekDescribe` prop; seed `data`/`fetchedAt`/`loading`/`hasDataRef` in the initialisers; comment header line)
- `ui/src/lib/useInspectorPrefetch.ts` (NEW)
- `ui/src/App.tsx` (only: the hook call near `visibleRows`, and `loadDescribe` / `peekDescribe` at the `InspectorView` mount ~5424)
- `ui/src/App.inspectorPrefetch.test.tsx` (NEW, implementer-owned, see below)

Tasks:
- [x] 2.1 `InspectorView`: `peekDescribe` read once in the `useState` initialisers; omitted/`null` ⇒ unchanged.
- [x] 2.2 `useInspectorPrefetch` per design §4 (single instance per App, ref for latest rows, `enabled` gating, `clear()` on unmount).
- [x] 2.3 App wiring: `enabled = !subsetMode && liveActivity !== null && windowClusterId !== null`; constant count `PREFETCH_DEFAULT_COUNT`.
- [x] 2.4 Write the implementer-owned App test below.

Implementer-owned test (`ui/src/App.inspectorPrefetch.test.tsx`, follows `App.inspector.test.tsx` setup with a counting fake `describePod` and fake `watchPods` batches): (a) selecting a namespace with 25 pods calls `describePod` for exactly the first 20 rows in display order (≤ 4 concurrent); (b) a watcher batch that updates rows adds no `describePod` call; (c) opening a prefetched pod shows the Inspector content with no skeleton and makes exactly one more `describePod` call (the revalidation); (d) opening a pod whose prefetch is still in flight makes no duplicate call; (e) a multi-namespace subset view makes no prefetch call; (f) switching namespace stops the old queue.

Checks: `just ui-check` (`InspectorView.prefetch.test.tsx` red → green; all existing tests green or reported as Integrity-ack with file:line), `just guard`.
DoD: acceptance + implementer tests green; `git diff --stat` shows only the allowed files; no change under `crates/`, `api.ts`, `bindings.ts`.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/inspectorPrefetch.test.ts` (+ stub `inspectorPrefetch.ts`) | 41-1 | the stub throws "not implemented" |
| `ui/src/components/inspector/InspectorView.prefetch.test.tsx` | 41-2 | no `peekDescribe` prop: the skeleton shows and the fetched line is absent on first render |

Guards inside them (pass today, must stay green): no `peekDescribe` or a null peek keeps the skeleton.

Not covered by red tests (implementer-owned): hook/App wiring, subset-mode gating, namespace switch in the live tab.

> Verification note: the red state was written but NOT executed by the planner (no test-run permission in the planning session). The implementer's first step is to run both files and confirm they fail for the stated reason before writing code; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it.

## Integrity-ack (Opus, 2026-11-26, after 41-2 BLOCKED)

- **I-1** `ui/src/components/inspector/InspectorView.prefetch.test.tsx:45` — planner test defect (eslint `no-unused-vars` on `_c`, `_n`, `_p`), not a behaviour change. Allowed edit: drop the unused parameters only: `vi.fn(() => ({ data: fixture(), fetchedAt: cachedAt }))`. No other change to this file.
- **I-2** `ui/src/App.inspector.test.tsx` — 7 tests count every `describePod` call (`fake.describes`, lines ~144, 235, 250, 277, 296, 309–339, 357); prefetch now adds warm-up calls for visible rows (expected per design.md §Risks / OQ-6). Allowed edit: loosen the counts, keep the intent — assert on the calls made **after** a baseline taken once the rows are synced and prefetch has settled (e.g. `const base = fake.describes.length` then `fake.describes.slice(base)`), so "opening/retargeting makes exactly one (revalidation) call to the right pod" and "keys with no panel make no call" still hold. Do NOT disable or mock out prefetch, do not delete tests or weaken a target-identity assertion. Only the `fake.describes` assertions and the baseline lines may change.
- Commit the replacements alone as `test(cs-41): integrity-ack replacements I-1 I-2 [integrity-ack]`.

## Verification (all slices)
`just ui-check` · `just guard` · manual check on the Kiri cluster deferred with the evidence (DECISIONS #32).

## Definition of Done
- [ ] Acceptance + implementer tests green; `just ui-check` / `just guard` green except reported acks
- [ ] No new dependency, no new unsafe, no new IPC, nothing persisted or logged
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (planner → maintainer/Opus; each with a recommendation)

1. **Setting `inspectorPrefetchCount` (D2).** Not cheap: settings are Rust-backed (`bindings.ts` + `settings.ts` keys + `SettingsPanel`), so it needs Rust and `gen-types`. **Recommend** ship with the constant (20) now; add the setting in a follow-up only if someone asks to turn it off or tune it. The module already takes `count`.
2. **Subset (multi-namespace) mode.** Prefetch is off. **Recommend keep off:** rows come from several watches and "namespace selected" does not apply; extend later by passing the merged rows with their own namespaces if wanted.
3. **Events waterfall.** Events do not gate the first paint, but they start only after describe is shown (they mount inside the describe content), so the Events section still loads after open. **Recommend** leave as is; if it still feels slow, a follow-up can prefetch events with the same cache (a second map) or start the events load in parallel with describe.
4. **Backend cache from the watcher (Zone B).** The better long-term fix (no round trip, no TTL). **Recommend** a follow-up change after measuring this one; do not mix it into CS-41.
5. **Stale in-flight requests count toward the cap of 4.** After a fast namespace switch the new scope waits for old requests to settle (bounded by `DESCRIBE_TIMEOUT`). **Recommend keep:** a hard bound on API-server load beats a slightly later start; revisit only if switching feels laggy.
6. **Existing App tests with a live pods list** will now see extra `describePod` calls. None assert call counts per grep; if any does, it becomes an Integrity-ack decided by Opus (expected: loosen the count, not disable prefetch). **Recommend** accept.
7. **Revalidation error after a seeded render** uses the existing frames (404 → deleted banner, other → error frame), like a manual Refresh. **Recommend** keep; a silent "keep the stale snapshot" mode would hide real failures.
