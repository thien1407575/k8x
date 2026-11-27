# CS-41 — Design (Zone C)

## 1. Flow

```
pod list (visibleRows, display order) ──► useInspectorPrefetch(scope, rows, count)
                                              │ schedule()  (no-op for the same scope)
                                              ▼
                                  InspectorPrefetch (module, in memory)
                                  queue ─► ≤4 in flight ─► describePod (IPC, existing)
                                              │ cache: key → {data, fetchedAt}  TTL 30 s, LRU 64
InspectorView mount ◄─ peekDescribe(c,n,p)  ──┘  fresh hit → seed state, loading=false
                    ─► loadDescribe = prefetch.load  → joins in-flight, else network; caches success
```

## 2. Module `ui/src/lib/inspectorPrefetch.ts` (frozen signatures — stub committed)

See the stub for exact types. Rules:

- `schedule(scope, pods, count)`:
  1. `count = clampPrefetchCount(count)`; `0` ⇒ do nothing (no scope consumed, no loads).
  2. `pods` empty ⇒ no-op, scope NOT consumed (the first non-empty list still triggers).
  3. `scopeKey = clusterId + "/" + namespace`. Equal to the last scheduled key ⇒ no-op (watcher updates, re-sorts).
  4. New key ⇒ `generation += 1`, drop the queue, enqueue `pods.slice(0, count)` in the order given, skipping keys that are fresh or in flight; start up to `concurrency − inFlight` requests.
- A request settles ⇒ free its slot, start the next queued one. Stale generation ⇒ result NOT cached; rejection swallowed (`.catch(() => {})` on the prefetch branch only).
- `load(c,n,p)`: if an in-flight request exists for the key, return its promise; otherwise call the network loader once, return the promise, cache the success **unless stale**. It never short-circuits on a fresh entry (that is the revalidation). A rejection reaches the caller and is never cached.
- `peek`: expired entries (`now − fetchedAt ≥ ttl`) are dropped and reported as a miss; a hit touches LRU order; in-flight ⇒ `{kind:"inflight"}`.
- `cancel()` = queue cleared + `generation += 1`, scope key reset so the next `schedule` starts fresh. `clear()` = `cancel()` + empty cache.
- Stale in-flight requests keep their cap slot until they settle (a hard backend bound).
- Constants exported: `PREFETCH_DEFAULT_COUNT 20`, `PREFETCH_MAX_COUNT 50`, `PREFETCH_TTL_MS 30000`, `PREFETCH_MAX_ENTRIES 64`, `PREFETCH_CONCURRENCY 4`.
- No `console.*`, no storage, no `PodDescribe` field is read (opaque value).

## 3. `InspectorView` (additive, opt-in)

New optional prop:

```ts
peekDescribe?: (clusterId: string, namespace: string, pod: string) => { data: PodDescribe; fetchedAt: number } | null;
```

- Read ONCE in the `useState` initialisers: `data`, `fetchedAt` seeded, `loading` initial `false`, `hasDataRef.current = true` when seeded.
- The existing mount effect is unchanged: it still calls `loadDescribe` once. With data present it does not show the skeleton (`loading` true + data already renders the content, like Refresh). Success swaps `data` and `fetchedAt`.
- Absent prop or `null` ⇒ exactly today's behaviour. Existing tests stay green untouched.
- `inspector-fetched` shows the CACHED fetch time until the revalidation lands (honest label, DECISIONS #30).

## 4. Hook + App wiring (slice 41-2)

`ui/src/lib/useInspectorPrefetch.ts`:

```ts
useInspectorPrefetch({ enabled, clusterId, namespace, rows, count }): InspectorPrefetch
```

- One `createInspectorPrefetch({ load: describePod })` per App mount (`useRef`/`useMemo`); `clear()` on unmount.
- `useEffect` on `[enabled, clusterId, namespace, rows.length > 0, count]` calls `schedule(scope, rows, count)`. Row-content changes are deliberately NOT dependencies; the latest `rows` come from a ref so the first non-empty render uses the display-ordered list.
- `enabled = !subsetMode && liveActivity !== null && windowClusterId !== null`; scope namespace = the live activity's namespace pin (`"*"` allowed, rows carry their own namespace).
- A window context change (cluster) changes the scope key ⇒ cancel; additionally `cancel()` when `enabled` flips false.

`App.tsx` (only): call the hook with `visibleRows`; pass `loadDescribe={prefetch.load}` and `peekDescribe={(c,n,p) => { const h = prefetch.peek(c,n,p); return h?.kind === "fresh" ? { data: h.data, fetchedAt: h.fetchedAt } : null; }}` at the `InspectorView` mount (~5424). `describePod` stays imported for the port-forward flow (~3613).

Inspector tabs outside the live pods tab (e.g. restored tabs, other clusters) simply miss and behave as today.

## 5. Security and hygiene (Zone C)

Reads only; no new IPC, no capability change, no new dependency. The cache is a closure (per App), memory only: never `localStorage`/`sessionStorage`/IndexedDB, never logged, cleared on unmount. Describe payload contains env *references* (`valueFrom`), not Secret values; the revealed values live in `InspectorEnvironment` and are not prefetched. Safe-cluster windows may prefetch (#55: reads allowed).

## 6. Alternatives

- **Backend cache from the watcher's `Pod` objects (Zone B follow-up, better long term).** `pod_table.rs` (~695) already holds full `Pod` objects; a `resource_describe_pod` answered from that store would need no network round trip at all and no TTL guessing. Cost: Rust + IPC change + Zone B review, staleness semantics vs the watcher. Recommended as the next step if prefetch is not enough.
- Prefetch on hover/focus only — rejected for now: the maintainer asked for the first ~20 up front; can be added to the same cache later.
- Persist the cache — rejected (data hygiene, no benefit).
- `Promise`-only cache without `peek` seeding — rejected: the Inspector would still render one microtask later behind the skeleton, and "open shows data at once" needs a synchronous seed.

## 7. Risks

- **Existing App tests** that count `describePod` calls: none found by grep (`describeCalls|describePod.mock`), but App tests with a stubbed `describePod` and a live pods list will now see extra calls. 41-2 must run the full `just ui-check`; any failing existing test goes to an Integrity-ack, reported, never edited.
- 20 describes per namespace selection: bounded by 4 concurrent, ~`DESCRIBE_TIMEOUT` each; reads only. A backend cache (above) removes it.
- Memory: ≤ 64 entries of one `PodDescribe` each.
