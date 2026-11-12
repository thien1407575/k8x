# cs-13a-discovery-generic-table — UI/UX

Companion to `feature.md` (behaviour B1–B27, exact error copy, the 88-test index §3.1, and architect rulings Q1–Q8 + accepted deviations in its §9 — not repeated here). Foundation docs are cited, not restated: `docs/vi/design/ui-shell.md` §2.1/§3 (layout, activity model), §5.3 (table standard), §6.3 (keybindings), §7 (state matrix), §9 (untrusted content), §10 (a11y), §13.1 (activity kind `resources`), §17 (CS-13a-1 pins); `docs/vi/design/ipc-contract.md` §18 (frozen commands/types), §8.7 (mock mode), §3.5 (error rendering). Visual reference: `docs/vi/design/k8x-ui-demo.html` — a visual draft, not an a11y or pixel spec (ui-shell.md §1); its numbered pagination "trang 1/9 (limit 500)" is an explicitly **wrong fixture** (ui-shell.md §5.3): this design uses virtual scroll + "Load more", never page numbers.

**Scope framing (design.md gate note, DECISIONS #28):** CS-13a-1 touches `ui/` only as **pure libraries + adapter** — no component, no rendered view, no DOM. Per the gate note, this doc describes the adapter/mock copy, the kind-search result ordering, and the cell display conventions (`<none>`, `…` truncation) that **CS-13a-2** will render. Every wireframe below is therefore a **13a-2 preview (not built in this change)**; region labels use the future component names from design.md §Bước 2 (`ResourceTable.tsx`) plus the existing CS-18a `TabStrip`. Frozen identifiers/copy come from design.md §Frozen interfaces, §Bước 2, the committed tests and `fixtures.ts`; anything marked **proposed** is this doc's design decision on the unpinned surface (13a-2 testids are **not frozen** — design.md §Bước 2) and is deferred to that change.

## 1. Placement

- **13a-1 adds nothing to the shell:** no activity, no view, no panel, no button, no keybinding, no command-registry entry (the registry itself arrives with CS-16 — ui-shell.md §6.1). The only entry points are the two frozen IPC commands and their TS adapter (feature.md §2):
  - `resource_discover(clusterId, refresh) → ClusterDiscovery` (ipc-contract.md §18.1; adapter `discoverResources(clusterId, refresh = false)`).
  - `resource_list_table(request: TableListRequest) → ResourceTablePage` (ipc-contract.md §18.1; adapter `listResourceTable(args: ListTableArgs)`).
  - Request/response only — **no task, no event, no cancel command** ⇒ nothing to clean up per window (design.md §Frozen interfaces `k8x-app`; ipc-contract.md §18.1). Mock mode (`VITE_K8X_MOCK` / `!isTauri()`) serves `fixtures.ts`, no network (ipc-contract.md §8.7).
- **13a-2 (future work, described only):** activity kind **`resources`** — added to the closed enum by ui-shell.md §13.1 (generic table for *every* GVR, built-in + CRD; `workloads` stays pods/deploy/sts/ds). Rendered in the **main zone** (ui-shell.md §2.1); `target` = the **gvr key** (`"cert-manager.io/v1/certificates"`, core `"v1/pods"` — same format as `WatchBatch.gvr`, ipc-contract.md §18.2), validated with `parseGvrKey`; `clusterId` + `namespace` pinned at open (ui-shell.md §3, dedupe/focus rules there). Temporary entry until CS-16: a **flat kind list** (`searchKinds` with empty query — design.md §Bước 2); CRDs sit equal to built-ins, no "Custom Resources" tree (UXR-28). Nav group shortcuts (Network/Storage/…) open `resources` with the matching GVR — no per-group kinds (ui-shell.md §13.1). Sidebar pinning of kinds = CS-16/CS-07.
- No IPC beyond the two commands above is introduced or consumed by this change.

## 2. Mockup

ASCII wireframes for every state — **all are 13a-2 previews (not built in this change)**. Data comes from `ui/src/lib/discovery/fixtures.ts` (planner-owned, READ-ONLY): cluster `kind-k8x-test` (mock), CRD `Certificate (cert-manager.io)` in ns `checkout`. `[x]` = pressed toggle (`aria-pressed="true"`), `[ ]` = unpressed. Default columns = `visibleColumns(columns, false)` (priority 0 only); wide = all columns. Error banners follow the rendering rule `k8s` → reason + hint, other kinds → message (ipc-contract.md §3.5; feature.md §6 owns the exact copy).

### S1 — populated, CRD table in one namespace (main state)

```
┌─ zone-main · TabStrip (CS-18a, unchanged) ───────────────────────────────────┐
│ [▦ Certificate (cert-manager.io) ✕] [+]                                      │
├─ ResourceTable · toolbar (13a-2) ────────────────────────────────────────────┤
│ Certificate (cert-manager.io)    ns [checkout ▾]    [ ] wide   updated 12s ago│
├─ ResourceTable · table (virtualized; server printer columns) ────────────────┤
│ Name              Ready   Secret             Age                             │
│ checkout-tls      True    checkout-tls       5d                              │
│ checkout-api-tls  False   checkout-api-tls   2h                              │
├─ ResourceTable · status row ─────────────────────────────────────────────────┤
│ 2 certificates in ns checkout                                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

Columns are the **server's** printer columns (`additionalPrinterColumns` for CRDs) — never invented client-side (feature.md B12/B13). Cells are display strings, rendered verbatim (`cellText` passes them through; formatting is the apiserver's job). Pinned: freshness pattern **"updated Xs ago"** + `r` refresh (UXR-19, design.md §Bước 2), wide toggle, namespace chip. Proposed (13a-2): tab title format, toolbar arrangement, status-row wording, `ns` chip as a picker.

### S2 — loading (discovery or first page pending)

```
├─ ResourceTable · toolbar ────────────────────────────────────────────────────┤
│ Certificate (cert-manager.io)    ns [checkout ▾]    [ ] wide   loading…      │
├─ ResourceTable · table ──────────────────────────────────────────────────────┤
│ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒▒  ▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒                                │
│ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒▒  ▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒                                │
│ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒▒  ▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒   (proposed: shape-of-content  │
│ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒▒  ▒▒▒▒▒▒▒▒▒▒▒▒▒▒  ▒▒▒▒    skeleton rows, no spinner)  │
└──────────────────────────────────────────────────────────────────────────────┘
```

Skeleton per ui-shell.md §7 `loading` (shape of content, never a full-screen spinner). The kind list shows the same pattern while `discoverResources` is pending. Bounds that make the wait finite: discovery ≤ 15 s, page ≤ 30 s (feature.md B1/B12). No ms delay threshold is pinned anywhere — **proposed**: skeleton appears immediately and respects `prefers-reduced-motion` (ui-shell.md §10).

### S3 — empty (list succeeded, 0 rows)

```
├─ ResourceTable · table (columns still rendered) ─────────────────────────────┤
│ Name              Ready   Secret             Age                             │
│                                                                              │
│        0 certificates in ns checkout                                         │
│        [Change namespace]  [All namespaces]                                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

Pattern pinned by ui-shell.md §7 `empty:no-object`: "0 \<resource\> trong ns \<ns\>" + a change-ns/all-namespaces action (English wording above is **proposed**). The page still carries `columns` and `continueToken: null` (feature.md §5). Mock parallel: a listable kind without a table fixture returns `MOCK_DEFAULT_COLUMNS` (Name/Age) + no rows (M9) — the empty state must render server columns even with zero rows.

### S4 — all namespaces (Namespace column added)

```
├─ ResourceTable · toolbar ────────────────────────────────────────────────────┤
│ Certificate (cert-manager.io)    ns [All namespaces ▾]   [ ] wide  updated 4s ago│
├─ ResourceTable · table ──────────────────────────────────────────────────────┤
│ Namespace   Name              Ready   Secret             Age                 │
│ checkout    checkout-tls      True    checkout-tls       5d                  │
│ checkout    checkout-api-tls  False   checkout-api-tls   2h                  │
│ payments    payments-tls      True    payments-tls       40d                 │
├─ ResourceTable · status row ─────────────────────────────────────────────────┤
│ 3 certificates across all namespaces                                         │
└──────────────────────────────────────────────────────────────────────────────┘
```

`showNamespaceColumn` = namespaced kind ∧ all-namespaces only (T9; ui-shell.md §5.1). Wire: `allNamespaces: true` ⇒ `namespace: null` on the page; `allNamespaces` together with a `namespace` argument is `invalid` (feature.md B9). Cluster-scoped kinds (e.g. `v1/nodes`) never get the column and ignore namespace arguments (M5, kubectl parity). All-namespaces is subject to the UXR-10 threshold (S6) — never the default (ui-shell.md §5.1).

### S5 — wide (`-o wide`, priority-1 columns shown)

```
├─ ResourceTable · toolbar ────────────────────────────────────────────────────┤
│ … [x] wide (aria-pressed="true") …                                           │
├─ ResourceTable · table (horizontal scroll when needed) ──────────────────────┤
│ Name              Ready   Secret             Issuer       Status                                        Age │
│ checkout-tls      True    checkout-tls       letsencrypt  Certificate is up to date and has not expired  5d  │
│ checkout-api-tls  False   checkout-api-tls   letsencrypt  <none>                                        2h  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Wide shows every column in server order (`visibleColumns(columns, true)`, T8). Two frozen display conventions visible here: `null` cell ⇒ **`<none>`** (kubectl parity, `NONE_TEXT`, T11 — the fixture's `checkout-api-tls` Status is `null`); cells longer than 256 chars are cut in Rust to 255 chars + **`…`** (feature.md B17 — the fixture Status string is 45 chars, so it renders in full; overflow handling — horizontal scroll vs. wrap — is a 13a-2 decision, **proposed**: horizontal scroll like the demo tables). Column names/descriptions are likewise sanitized + capped (64/256) before they reach the UI.

### S6 — large list stopped at 2 000 rows ("Load more", UXR-10)

```
├─ ResourceTable · table (virtualized; 2 000 rows loaded) ─────────────────────┤
│ …rows…                                                                       │
├─ ResourceTable · status row ─────────────────────────────────────────────────┤
│ 2,000 certificates loaded · 3,412 more                        [Load more]    │
└──────────────────────────────────────────────────────────────────────────────┘
```

`shouldAutoLoad` auto-pages while a `continueToken` exists ∧ not truncated ∧ rows < 2 000 (`LARGE_TABLE_THRESHOLD`, T7); at the threshold the view stops and offers **Load more** (pinned behaviour — design.md §Bước 2, ui-shell.md §18.3). Each press loads more rows via `appendTablePage` (rows re-mapped onto the first page's columns **by name**, T4); one page per press is **proposed** — the lib only pins the append semantics. `remainingItemCount` drives the "N more" suffix (**proposed** wording; en-US grouping as in CS-15). **No page numbers, no "trang 1/9"** (ui-shell.md §5.3).

### S7 — hard cap / truncation flags (never cut silently)

```
├─ ResourceTable · status row ─────────────────────────────────────────────────┤
│ 50,000 certificates loaded — row cap reached.                                │
│ Narrow the request (namespace, label selector) and reload.                   │
│ (no Load more — continueToken cleared at the cap)                            │
├─ ResourceTable · column note (only when truncatedColumns) ───────────────────┤
│ Showing the first 32 columns — the server defined more.                      │
└──────────────────────────────────────────────────────────────────────────────┘
```

`UI_MAX_TABLE_ROWS = 50 000` (T3/T6): at the cap `truncated = true` and `continueToken = null` ⇒ paging stops. Server-side flags surface the same way: `truncatedRows` (rows beyond `limit` dropped, or an invalid continue token discarded) and `truncatedColumns` (> 32 columns) — feature.md B12/B13/B15. Exact banner wording is **proposed**; the accounting itself is mandatory (UXR-6 "never cut silently", ui-shell.md §5.3/§7).

### S8 — error: resource type not found (404) — pinned recovery action

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ resource type not found                                                      │
│ this resource type is not served by the cluster — refresh the resource       │
│ list (discovery) and retry                                                   │
│                                          [Refresh resource list]             │
└──────────────────────────────────────────────────────────────────────────────┘
```

Reason `resource type not found` is frozen (R7/M8); the hint above is the **frozen verbatim mock hint** `MOCK_RESOURCE_NOT_FOUND_HINT` (fixtures.ts); Tauri-mode hints must contain "refresh" (feature.md §6). The **"Refresh resource list"** button is pinned by design.md §Bước 2: it calls `discoverResources(clusterId, true)` then retries the table. Note the backend already auto-retries **once** when the 404 came from cached discovery (a CRD installed after the cached run — ruling Q2, feature.md B20); the button covers the remaining cases.

### S9 — error: continue token expired (410)

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ Expired                                                                      │
│ the list changed since the first page — reload the table                     │
│                                                  [Reload table]              │
└──────────────────────────────────────────────────────────────────────────────┘
```

Reason = the server's standard token (fixture: `Expired`); hint must contain "reload" (R23). Hint shown is the frozen verbatim `MOCK_EXPIRED_HINT`; the mock rejects any foreign `mock-<offset>` token this way (M7). Recovery = reload from the first page **without** a token (feature.md §4). Button label **proposed**.

### S10 — error: forbidden (403, RBAC)

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ Forbidden                                                                    │
│ check RBAC: your user needs `list` on `certificates` in namespace `checkout` │
│ — verify with `kubectl auth can-i list certificates` or ask the cluster admin│
└──────────────────────────────────────────────────────────────────────────────┘
```

Hint text is the frozen CS-02 `map_kube_error` output (crates/k8x-kube/src/error.rs) — it names the missing verb/resource (+ namespace), per ui-shell.md §7 `forbidden` / D6 (show what is missing, never hide silently). No retry button: retrying without the permission cannot succeed; the action is the `kubectl auth can-i` check / asking the admin. Same shape for 401 (`Unauthorized`).

### S11 — error: Table API not supported (406)

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ table not supported                                                          │
│ this API server does not serve Table responses for this resource —           │
│ use `kubectl get certificates -o wide` to compare                            │
└──────────────────────────────────────────────────────────────────────────────┘
```

Reason `table not supported` frozen (R23); hint must contain "kubectl" — the wording above is **proposed** (exact text set by the implementation, feature.md §6). There is **no plain-JSON fallback**: a server without Table support answers 406 and k8x never downloads full objects (design.md §"Sự thật đã kiểm" 4 — a security decision, since a fallback would return full objects, e.g. Secret `data`).

### S12 — other k8s errors (one shape for all)

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ aggregated discovery unsupported                                             │
│ this cluster's API server does not support aggregated discovery —            │
│ k8x requires Kubernetes ≥ 1.30; use kubectl for older clusters               │
└──────────────────────────────────────────────────────────────────────────────┘
```

Every remaining `k8s` error renders identically (reason + static hint, feature.md §6 owns the exact frozen reasons): `invalid discovery response`, `invalid table response`, `response too large` (hint names 16 MiB), `timeout`, `BadRequest` (selector hint — `pod_table::SELECTOR_HINT`), plus transport summaries from `map_kube_error`. The example hint is **proposed** (must mention "aggregated discovery", D9/D18); no legacy fallback exists (ruling Q1). Discovery-level errors also block the kind list (S15) — same banner shape there.

### S13 — not connected / disconnected / context switched

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ cluster `staging-old` is not connected                                       │
│ Connect it from the context picker (titlebar) — k8x never auto-connects.     │
└──────────────────────────────────────────────────────────────────────────────┘
```

Message frozen verbatim: ``cluster `<id>` is not connected`` (`notFound`, M2/M10; feature.md B8/B27) — mock rejects any id that is not an own key of `MOCK_DISCOVERY_CLUSTERS` (`kind-k8x-test`, `prod-eu-west`), including prototype keys like `constructor`. Action wording **proposed**; the no-auto-connect rule is frozen (CS-05 threat model). Window context switch (13a-2): the tab keeps its pinned `clusterId`, shows the CS-18a context label and goes **stale** (`stale — pinned <ctx> ≠ window <ctx>`, ui-shell.md §3/§7 — data views, unlike session tabs); reconnect replaces the connection ⇒ discovery cache miss ⇒ next call refetches (feature.md B6).

### S14 — invalid request (field named)

```
├─ ResourceTable · error banner ───────────────────────────────────────────────┤
│ invalid — namespace: must be a DNS-1123 label                                │
│ (the message always names the offending camelCase field)                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

`invalid` → show `message` (ipc-contract.md §3.5); the message names exactly one of `clusterId, group, version, resource, allNamespaces, namespace, labelSelector, fieldSelector, limit, continueToken` (R5; example wording above is illustrative — the field name is the pinned part). **Zero apiserver requests** are sent for invalid input or unknown/non-listable GVRs (R21, feature.md B11). In 13a-2 this state is mostly prevented by the UI (pickers, not free-text paths); it remains the guard for deep links and the filter bar.

### S15 — kind search (temporary flat kind list, 13a-2 entry; ordering shared with CS-16)

```
┌─ kind-list (13a-2 temporary nav; replaced by the CS-16 palette) ─────────────┐
│ [Search kinds… cert____________]                                             │
│ ▸ Certificate (cert-manager.io)     cert-manager.io/v1 · namespaced          │
│   Certificate (example.io)          example.io/v2 · namespaced               │
└──────────────────────────────────────────────────────────────────────────────┘
```

Query `cert` returns exactly these two, in this order (K9): the exact short-name owner (`cert` is a shortName of cert-manager's certificates, score 0) before the prefix match (example.io's kind `Certificate`, score 1). Frozen display rules: flat list, CRDs equal to built-ins (UXR-28); `label` = `Kind`, or **`Kind (group)`** when another entry shares the kind case-insensitively — core labeled `core` (K6/K7, e.g. `Pod (core)`); empty query ⇒ tie order built-in first → kind → group (K6/K12): `ConfigMap, Deployment, Ingress, Job, Namespace, Node, Pod, Secret, Service, StatefulSet, Certificate (cert-manager.io), Certificate (example.io), Widget` on the mock fixture; ≤ 50 results (`KIND_SEARCH_LIMIT`); < 50 ms per query over 3 000 kinds (K13). Non-listable kinds (e.g. `bindings`) never appear (K5/K17). The secondary line (`group/version · scope`) is **proposed** decoration — the CS-16 palette pins its own result format (ui-shell.md §5.1: `kind · group/version · scope`). `Enter` opens the `resources` activity with `target` = the entry's gvr key (13a-2).

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/lib/discovery/kinds.ts` (new, pure) | input `ClusterDiscovery` (from `discoverResources`) | `gvrKey`/`parseGvrKey`/`isBuiltInGroup`; `buildKindIndex` (preferred + listable, pre-sorted tie order); `searchKinds` (score buckets, ≤ 50, < 50 ms); `resolveResource` (kubectl token grammar) — feature.md B21–B24. No I/O, no DOM. |
| `ui/src/lib/discovery/table.ts` (new, pure) | input `ResourceTablePage` (from `listResourceTable`) | `startTable`/`appendTablePage` (column-name remap, dedupe by `rowKey`, 50 000 cap), `shouldAutoLoad` (2 000 threshold), `visibleColumns`, `showNamespaceColumn`, `rowKey`, `cellText` (`<none>`) — feature.md B25. Inputs never mutated. |
| `ui/src/lib/api.ts` (append-only CS-13a-1 block) | `discoverResources(clusterId, refresh = false)` → `resource_discover`; `listResourceTable(args: ListTableArgs)` → `resource_list_table` (exactly the 10 fields) | Tauri mode: results unwrapped, `IpcError` rethrown verbatim (A1–A3). Mock mode: deep copies of `fixtures.ts`, frozen hints/messages, no network (M1–M10) — feature.md B26/B27. |
| `ui/src/lib/discovery/fixtures.ts` (planner-owned, READ-ONLY) | fake data only: `MOCK_DISCOVERY_CLUSTERS`, `MOCK_DISCOVERY`, `MOCK_TABLES`, `MOCK_DEFAULT_COLUMNS`, frozen hint constants | Mock source; kept out of `mock-data.ts` on purpose (CS-08a/CS-17 edit that file in parallel). Implementer must not edit. |
| `ui/src/lib/bindings.ts` (generated) | `commands.resourceDiscover` / `commands.resourceListTable` + camelCase types | Regenerated by `just gen-types` (tauri-specta); already contains the new commands from the `[red]` stubs. Only generated file touched. |
| **13a-2 — not built here:** `ui/src/components/ResourceTable.tsx` | props `{ activity, discover?, listTable?, viewportHeight? }` (design.md §Bước 2); consumes the libs above | Virtualized table (jsdom seam like PodsTable), wide toggle, namespace chip, freshness + `r`, Load more, error banners S8–S14. Testids not frozen yet. |
| **13a-2 — not built here:** `App.tsx` wiring + temporary kind list | activity `resources`, `target` = gvr key (`parseGvrKey` check) | Opens/focuses the tab (ui-shell.md §3 dedupe); flat kind-list entry until CS-16. |

## 4. States

Wireframes S1–S15 cover every state; the full state/error tables live in feature.md §5–§6 (not repeated). Per the ui-shell.md §7 matrix:

- **loading** — S2. 13a-1 observable: a pending invoke, bounded by 15 s (discovery) / 30 s (page); a cache hit returns with **0 requests** (feature.md B6). 13a-2: skeleton immediately (proposed, no pinned threshold), never a full-screen spinner.
- **empty** — S3. Page with `columns` + `rows: []` + `continueToken: null`; the mock serves `MOCK_DEFAULT_COLUMNS` for listable kinds without a fixture (M9). CTA = change namespace / all-namespaces (ui-shell.md §7 `empty:no-object`).
- **populated** — S1/S4/S5. Server printer columns; priority 0 by default, all when wide; `Namespace` column only for namespaced kinds across all namespaces. Cells are **already-sanitized display strings**: `null` → `<none>`, > 256 chars → 255 + `…` (Rust-side, feature.md B17); numbers/dates render exactly as the server printed them — no client re-formatting in 13a-1, and sorting (13a-2) re-parses per `column.type` (ruling Q6). Row identity = `uid` else `"<namespace or ''>/<name>"` (T10).
- **error per IpcError kind** — S8–S14. `k8s` → reason + hint; `invalid`/`notFound` → message; unknown kinds → default branch (ipc-contract.md §3.5). These commands emit only `invalid`/`notFound`/`k8s` (design.md §Error mapping); the frozen union's `auth`/`config`/`cancelled` keep their CS-05/CS-18b handling. Exact reasons/hints: feature.md §6 (frozen by tests — do not reword).
- **disconnected / context switched / permission denied** — S13 (notFound, never auto-connect; stale pinned tab per ui-shell.md §3), S10 (403/401 with the RBAC hint naming `list <resource>` [+ ns]). Reconnect ⇒ cache miss ⇒ fresh discovery on next call (feature.md B6); nothing is cached on failure (B8).
- **long data** — S6/S7. Auto-paging to 2 000 rows, then Load more; hard cap 50 000 with visible accounting; `truncatedRows`/`truncatedColumns` surfaced, never silent. Virtualization (TanStack Virtual, ui-shell.md §5.3/ADR-007) is a 13a-2 rendering concern; the state lib already enforces every cap (T3/T6/T7).

## 5. Interaction

**13a-1 has no mouse/keyboard surface** — no DOM is added. The entire interaction contract is the function signatures (feature.md §2): `discoverResources`, `listResourceTable`, `buildKindIndex`/`searchKinds`/`resolveResource`, `startTable`/`appendTablePage`/`shouldAutoLoad`/`visibleColumns`/`showNamespaceColumn`/`rowKey`/`cellText`. No selection model, no context menu, no focus order exists yet.

**13a-2 preview** (all keys already exist in ui-shell.md §6.3 — **no new global keybinding is introduced by CS-13a**):

| Key / control | Where | Action | Pinned by |
|---|---|---|---|
| `r` (`workbench.refresh`) | `tableFocus` | reload the table snapshot (fresh first page, no token); freshness "updated Xs ago" resets | ui-shell.md §6.3/§18.3; design.md §Bước 2 (UXR-19) |
| `/` (`table.filter`) | `tableFocus` | open the filter bar (CS-06/06b parser reuse); chips marked `server`/`local`; CRD field selectors except `metadata.name`/`metadata.namespace` filter **locally** with a chip note (ruling Q7) | ui-shell.md §5.3/§6.3; feature.md §9.1 Q7 |
| `Esc` (`table.filter.clear`) | filter open / chips active | clear filters | ui-shell.md §6.3 |
| wide toggle (button) | toolbar | `[ ]`/`[x]` `aria-pressed`; `visibleColumns(columns, wide)` | design.md §Bước 2; T8 |
| **Load more** (button) | status row, at 2 000 rows | load more rows via `appendTablePage` (one page per press proposed, S6) | design.md §Bước 2; T7 |
| **Refresh resource list** (button) | S8 error banner | `discoverResources(clusterId, true)` + retry the table | design.md §Bước 2 (exact label pinned) |
| `Enter` / click | kind list (S15) | open `resources` activity, `target` = entry gvr key | design.md §Bước 2 (temporary entry) |
| typing | kind-list search input | live `searchKinds` (trimmed, lowercased, ≤ 50 results, < 50 ms) | kinds.ts contract; K8–K13 |
| arrow keys / `Enter` (`resource.openInspector`) | table rows | row navigation / inspector — CS-08 territory, listed for completeness | ui-shell.md §6.3 |

Focus order (proposed, 13a-2): toolbar → table grid → status row / Load more; error banners take focus when they appear. Discovery refresh is **not** bound to `r` — it happens via TTL expiry, the S8 button, or the one automatic retry on cached 404 (feature.md B6/B20); `r` refreshes the table snapshot only (ruling Q3).

## 6. Accessibility

- **13a-1:** no rendered UI ⇒ no a11y surface to test. The libs preserve accessibility by construction: they output plain display strings (no colour/HTML encoding), deterministic ordering (code-unit compare, never locale-dependent — pinned `973db6a`), and explicit text for missing values (`<none>`) instead of empty cells.
- **13a-2 preview** (ui-shell.md §10, cited not restated): real table/grid semantics — `columnheader`s named by the sanitized server column names (incl. `Namespace` when shown); wide toggle is a real button with `aria-pressed`; every action reachable by keyboard via the §6.3 bindings above (DoD #6); focus ring from design tokens; axe-core in CI, WCAG 2.2 AA.
- Status is never colour-only (D3): `Ready` values arrive as server **text** (`True`/`False`); errors are text banners (reason + hint); truncation/cap accounting is text (S7). No status badge in this feature relies on colour alone.
- Skeleton respects `prefers-reduced-motion`; both themes (`k8x-dark` default, `k8x-light`) come from `ui/src/index.css` tokens — no hard-coded hex in components (ui-shell.md §8; ESLint-enforced).

## 7. Untrusted content rendering

Per ui-shell.md §9 and feature.md §7 (details not repeated): every cluster-sourced string that reaches the UI — column names/descriptions, cells, row names — is **already sanitized and capped in Rust** (`sanitize_text`: `\t\n\r` → space, C0/DEL/C1/bidi → U+FFFD; `cell_text`: 256-char cap + `…`; feature.md B17). The UI renders them **exclusively as React text children** — `dangerouslySetInnerHTML` is ESLint-banned, no remote images (CSP `img-src 'self' data: blob:`). `<none>` and `…` are literal display text, not markup.

Row metadata crosses the wire through a **narrow struct** (uid/name/namespace/resourceVersion/creationTimestamp only): labels, annotations — including a Secret's `kubectl.kubernetes.io/last-applied-configuration` — and managedFields are never read (R10 marker test), and `includeObject` is never set, so **Secret data never reaches the UI at all**; there is nothing to mask on this surface (the mask/reveal rules of ui-shell.md §9.4 apply to the future inspector/YAML surfaces, not to this table). Errors carry static reasons/hints only — no `Status.message`, bodies, selectors or continue tokens (feature.md §6). Mock fixtures are fake data (no real cluster names, hosts or secrets). All content is DATA, never instructions (docs/agent/00-rules.md).

## 8. Test & evidence mapping

Full per-test index: feature.md §3.1 (file keys D/R/K/T/M/A). State → acceptance tests → evidence:

| State (wireframe) | UI acceptance tests (vitest) | Rust backing | Evidence (design.md §Evidence plan) |
|---|---|---|---|
| S1 populated / S5 wide / `<none>` / `…` | T8, T11; M3 | R9, R13, R16–R19, R27 (kind e2e) | EVD-cs-13a-1 (test logs); EVD-cs-13a-2 (real CRD columns on kind) |
| S2 loading | — (no view in 13a-1) | D19, R25 (timeout bounds) | EVD-cs-13a-1; skeleton rendering = 13a-2 |
| S3 empty | M9; T2 | R9 | EVD-cs-13a-1 |
| S4 all-namespaces / cluster-scoped | T9; M4, M5 | R6, R8 | EVD-cs-13a-1 |
| S6 auto-page / Load more | T7, T4; M6 | R19, R20, R22 | EVD-cs-13a-1; EVD-cs-13a-2 (500-object first page < 1 s) |
| S7 cap / truncation flags | T3, T6 | R11, R12, R14 | EVD-cs-13a-1 |
| S8 type-not-found + refresh | M8; A3 | R7, R21; B20 retry = manual (no k8x-app test target) | EVD-cs-13a-1 + review; EVD-cs-13a-2 (devtools invoke) |
| S9 expired token | M7 | R23 | EVD-cs-13a-1 |
| S10 forbidden | — (adapter passes through: A3) | R23, D16 | EVD-cs-13a-1 |
| S11 table unsupported (406) | — | R23 | EVD-cs-13a-1 |
| S12 other k8s errors | — | D9, D10, D17–D19; R23–R25 | EVD-cs-13a-1 |
| S13 not connected / stale | M2, M10 | B8 = manual + review | EVD-cs-13a-1; EVD-cs-13a-2 |
| S14 invalid | — | R5, R21 (0 requests) | EVD-cs-13a-1 |
| S15 kind search / labels / order | K1–K17 (incl. K13 < 50 ms budget) | D2, D11 (discovery feed) | EVD-cs-13a-1 (`just ui-check`) |
| adapter pass-through (both modes) | A1–A3; M1–M10 | R2, R3 (wire shape) | EVD-cs-13a-1 |

**Evidence rules (design.md §Evidence plan — pinned):** **no screenshots in 13a-1** (there is no rendered UI). EVD-cs-13a-1 = real logs of `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(discovery) | binary(resource_table)'"` on kind. EVD-cs-13a-2 = kind + one sample CRD + 500 objects (temporary manifests in `.tmp/`, not committed), invoked through the real app via devtools `window.__TAURI_INTERNALS__.invoke("resource_discover", …)` / `resource_list_table`, measuring the end-to-end first page (**< 1 s target**, UXR-28 #5) and recording resource count / `skipped` / timings. Screenshots and video — **light + dark per state**, per the ui-ux template — belong to **13a-2**, when `ResourceTable.tsx` exists; they land in that change's `evidence/` folder. Fixture/kind cluster only; no real cluster data in evidence (docs/agent/04-evidence.md).

## 9. Out of scope / open questions

- **Out of scope (UI):** see feature.md §8 — `ResourceTable.tsx`, `App.tsx` wiring, nav/kind-list entry (all 13a-2); CS-16 palette / unified search / sidebar pinning; CS-07 settings persistence; sorting UI and filter-bar UI (13a-2, rulings Q6/Q7); live generic table (CS-13b, ruling Q3); column resize/hide (CS-06b); any change to `mock-data.ts`, `components/**`, `shell/**`, `filter/**`.
- **Open questions: none.** Architect rulings Q1–Q8 and the five accepted deviations are recorded as decided in feature.md §9; ui-shell.md §18 and ipc-contract.md §18 already reflect them.
- **Pinned surface (do not reword in 13a-2):** adapter signatures and mock messages/hints (`fixtures.ts`, api.ts doc comments); `<none>` / `…` conventions; search scores, tie order and `Kind (group)` labels; "Refresh resource list" button → `discoverResources(id, true)`; freshness "updated Xs ago" + `r`; Load more at 2 000; wide toggle; namespace chip; error reasons/hints of feature.md §6.
- **Proposed (unpinned) decisions, all deferred to 13a-2** — collected here for that change's reviewer; none changes a pinned identifier, copy or behaviour: tab title format and toolbar arrangement (S1); skeleton shown immediately, shape-of-content rows (S2); English empty-state wording + CTA buttons (S3); cell overflow handling — horizontal scroll (S5); status-row wording, "N more" suffix with en-US grouping, and one-page-per-press Load more (S6); cap/column-truncation banner wording (S7); "Reload table" button label (S9); 406 and legacy-discovery hint wording (S11/S12, content constraints pinned); connect CTA wording (S13); kind-list secondary line `group/version · scope` and focus order (S15, §5).
