# CS-41 — Prefetch pod Inspector data for the first ~20 visible pods

Maintainer, 2026-11-26: "phần inspector đang load khá chậm, mày nên load phần thông tin inspector cho khoảng 20 pod được hiển thị đầu tiên trong danh sách ngay khi namespace được chọn".
(The pod Inspector loads slowly; when a namespace is selected, preload the Inspector data for about the first 20 pods in the list.)

## Why

`InspectorView` is mounted per tab (`key={activity.id}`, `App.tsx` ~5424). On mount it calls `loadDescribe` → IPC `resource_describe_pod` → one `pods.get(pod)` bounded by `DESCRIBE_TIMEOUT`. There is no cache, so every open shows the skeleton for one full network round trip. The pod list already knows which pods the user is most likely to open.

## What

A UI-side, in-memory prefetch of `describePod` for the first N = 20 rows of the displayed pod list, started when the list of the selected namespace first becomes available. Opening one of those pods renders from the cache at once, then revalidates once in the background. **No new IPC, no Rust, no new dependency, no setting schema change.** Zone C.

## Which loads gate the first paint (verified in code)

| Load | Gates first paint? | Prefetch? |
|---|---|---|
| `loadDescribe` (`InspectorView.tsx:473-501`) | **Yes** — `loading` stays true and the skeleton shows until it settles; every section needs `data`. | **Yes** |
| `loadEvents` (`InspectorEvents`, line ~977) | No — mounted only after describe is shown, has its own `inspector-events-loading` line. It is a *waterfall* (starts after describe), not a gate. | No (D3; see OQ-3) |
| `loadPodEnvironment` / `InspectorPodConfig` | No — lazy, own `pod-env-loading` skeleton, may carry secret-derived values. | **No** (never) |
| Usage, History, Pod spec | No — closed by default / lazy. | No |

## Decided (2026-11-26)

- **D1. UI-side prefetch cache, no new IPC (Zone C).** New module `ui/src/lib/inspectorPrefetch.ts` (React-free, injectable loader + clock) and a small hook for App wiring.
  - Key `clusterId/namespace/pod`; value result + `fetchedAt`; **TTL 30 s**; **LRU 64**.
  - Trigger: the list of the current scope (cluster + namespace) becomes non-empty for the first time, or the scope changes. Prefetch the first **N = 20** rows in the CURRENT display order (sort + filter applied).
  - **At most 4 in flight** (stale in-flight requests count toward the cap).
  - Rejections: never cached, swallowed, no toast, no log.
  - Cancel: a scope change (namespace, cluster, window context) drops the queue and bumps a generation; an in-flight request finishes but its result is discarded when its generation is stale (a joiner that already awaits it still gets the data).
  - No storm: watcher row updates (same scope) never schedule; a fresh cached or in-flight pod is skipped.
  - Inspector open: fresh hit → render at once from the cache then revalidate with ONE `loadDescribe`; in-flight hit → join the same promise (no duplicate); miss → current behaviour.
  - Data hygiene: memory only, never persisted, never logged.
- **D2. Count = constant, not a setting.** `PREFETCH_DEFAULT_COUNT = 20`, `0` = off, clamped to `50`. Settings are Rust-backed (`bindings.ts`, keys like `inspector.podRawJson`); a new key is Rust + `gen-types` work, so it is NOT cheap → OQ-1. The module takes `count` as a parameter so a later setting is a one-line wiring change.
- **D3. Events: not prefetched.** They do not gate the first paint (table above).
- **Subset (multi-namespace) mode: prefetch off.** Rows come from several watches and the "namespace selected" trigger does not apply. **Demo/mock adapter: no special case** — same code path, `describePod` is a cheap fake.
- **Safe cluster (#55):** allowed — describe is a read.
- **Seeded revalidation errors:** a 404 on the revalidation marks the seeded snapshot deleted (existing CS-34 behaviour, `hasDataRef` starts true when seeded); any other error uses the existing error frame (same as a manual Refresh).

## Out of scope

- A backend cache served from the watcher's `Pod` objects (Zone B follow-up; the better long-term fix — see design "Alternatives").
- Prefetch for non-pod kinds; events/usage/environment prefetch.

## Open questions

See `tasks.md` "Open questions".
