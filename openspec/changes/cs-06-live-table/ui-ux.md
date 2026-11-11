# cs-06-live-table — UI/UX

Companion to `feature.md` (same directory; B-item numbers referenced below). Follows **`docs/vi/design/ui-shell.md` v1.0 APPROVED** and **`docs/vi/design/ipc-contract.md` v1.0 APPROVED** (incl. **§12** — the five deliberate CS-06 deviations); visual reference `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: on conflict the approved docs win). Frozen interfaces: `design.md` + committed acceptance tests (commit `a889ae6`, design freeze `5f8fdcd`). No IPC command, field, flag, string, or testid is invented here beyond those sources; where the sources leave copy/layout open, this doc defines it (designer latitude — feature.md §9 last note).

**Citation index (cite, do not redefine):**

| Source section | Governs in this doc | Honoured at |
|---|---|---|
| ui-shell §4.2 (connection state machine + freshness ruling) | banner always names the pinned context; connection problems **always surface on the banner**; "updated Xs ago" + manual refresh **even while watching** (UXR-19) | §2, §4 S10/S12, §5 |
| ui-shell §5.3 (resource table + filter bar) | frozen Pods columns; `Namespace` column only in all-namespaces view; chips above the table marked `server`/`local`; syntax error under the input, table never cleared; sanitized apiserver selector error; virtual scroll, **no pagination**; density compact default + toggle; freshness indicator | §2, §4, §5 |
| ui-shell §6.3 (default keybindings) | `table.filter` `/`, `table.filter.clear` `Esc`, `workbench.refresh` `r` — all `when: tableFocus`; **avoid `F5`/`Ctrl+R`** (webview reload) | §5 |
| ui-shell §7 (state matrix — mandatory) | every applicable state has a wireframe below; `reconnecting`/`stale since…` = keep old data, **dim + stale label**, banner shows it | §4 |
| ui-shell §9 (untrusted content) | text-only rendering, no `dangerouslySetInnerHTML`, CSP unchanged | §7 |
| ui-shell §10 (accessibility) | real buttons/inputs, token focus ring, keyboard-only 100 %, no colour-only status (D3), `prefers-reduced-motion` | §6 |
| ui-shell §13.10 (2000-object threshold ruling) | `large-list-warning` copy must name count + limit and offer narrowing; constant 2000 until CS-07 settings | §4 S11 |
| ipc-contract §6.3/§6.4 | `resource_watch_pods` / `resource_unwatch` / `watch-batch` payloads (data sources in §3) | §3 |
| ipc-contract §7.1 (watch lifecycle) | as amended by design.md deviation 2 — no separate LIST; snapshot arrives via `resyncStart…resyncDone` | §3, §4 S3 |
| ipc-contract §8.2/§8.4 | error fields never carry bodies; event routing is **not** a security boundary (reducer matches ids) | §7 |
| ipc-contract §12 (CS-06 deviations 1–5) | `PodRow` gains no fields; op set `resyncStart/upsert/delete/resyncDone`; `WatchPodsRequest` struct; event (not Channel) | §3 |
| CS-05 `ui-ux.md` (same repo) | shell chrome, banner variants S1/S4/S9, error-state frames, fixture table — reused unchanged except where noted | §1, §4 S1/S2/S12 |

**UXR coverage (ui-shell header directive — CS-06 scope):**

| UXR | How this UI meets it | Beyond frozen scope |
|---|---|---|
| **UXR-4** — `/` filter on `tableFocus` | `/` focuses `filter-input` (§5); chips above the table; `Esc` clears; syntax error under the input, table kept (S8) | column filters (`status:X`, `restarts>3`…), autocomplete → **CS-06b** |
| **UXR-10** — safe default on large clusters | size gate 2000 → `large-list-warning` naming count + limit with narrowing hints + explicit `Load anyway` (S11); hard cap 50 000; virtualized DOM (< 100 rows for 5 000 — S7b) | `limit/continue` streaming pagination, threshold setting → CS-06b/**CS-07** |
| **UXR-19** — visible freshness | statusline `● Live · updated <n>s ago` ticking every 1 s (S5) + `⟳ Refresh` button and `r` key that work **while watching** (resubscribe, same args — B88) | — |
| **UXR-29** — filter speaks kubectl (slice 1) | `-l` / `--field-selector` / `-n` / `-A` pushed to the apiserver (`server` chips), text / `!text` / `/regex/` applied locally (`local` chips); paste-safe: filter text is data, never executed (§7) | `--sort-by`, `-o wide`, `-L`, `kubectl get …` paste, "Copy as kubectl", named views → **CS-06b** |
| **UXR-1** — pinned context honoured | subscription is bound to the pinned `(clusterId, namespace)`; resubscribe on the same cluster keeps rows until the new sync completes (never a blank table, never mixed data — B66); a different cluster clears rows immediately (B67); banner always names the pinned context | `stale — pinned ≠ window` labels → CS-18 |
| **UXR-5** — letter keys on selected row | **not reachable in CS-06**: no row-selection model exists yet; `/`/`r` are the only single-key commands and fire only with the view container focused (§5) | row keys + selection → **CS-08** (feature.md §9 Q2) |

---

## 1. Placement

### 1.1 Where it lives in the shell

CS-05 chrome is unchanged (titlebar, sidebar placeholder, statusbar — CS-05 ui-ux §1.1). CS-06 lives entirely inside the main area and adds one banner variant:

- **Titlebar:** `BannerPill` (`banner-pill`) gains the **Reconnecting** variant (warn tone, S10) between `connected` and `Disconnected` — ui-shell §4.2 requires connection problems on the banner. ContextPicker unchanged.
- **Main area → pods view** (`<div data-testid="pods-view" tabIndex={0} role="region" aria-label="Pods">` — the `tableFocus` when-clause target, §5), mounted whenever a cluster is pinned, top to bottom:
  1. **Toolbar row** (existing CS-05 row, extended): `pods-scope` label · **`live-status`** (the view's statusline: freshness/status segment) · `stale-label` (only while stale, S9/S10) · right side: **`density-toggle`** (new) · `refresh-pods` (existing).
  2. **Filter row** — `FilterBar.tsx` (new): `filter-input` full width; below it the chip row (`filter-chip`s, rendered only when a filter is applied) and the error slots `filter-error` / `filter-server-error` (S8/S9).
  3. **Content area** — exactly one of: `pods-skeleton` (S3) · `pods-scroll` + `pods-table` (S5–S7, virtualized) · `pods-empty` (S13) · `large-list-warning` + `load-anyway` (S11) · `error-state` (S12).
- **Statusbar:** unchanged (`● <ctx> connected` · version · `mock data` chip in fixture mode). The freshness indicator is **view-scoped** and therefore lives in the pods-view toolbar, not the app statusbar (ui-shell §4.2/§5.3: "mỗi bảng live" — per table).

### 1.2 How the user gets there

Launch → ContextPicker → select a context → connect → **the view subscribes automatically** (`watchPods` for the pinned cluster + `ClusterDto.defaultNamespace`, `allNamespaces: false`, `allowLarge: false` — B79); no click is needed for live data. There is no all-namespaces default (UXR-10) — `-A` is a deliberate filter act (S7b/S11). Keyboard: `Tab` into the view, `/` to the filter, `r` to refresh (§5). Command IDs `table.filter`, `table.filter.clear`, `workbench.refresh` are **reserved** but not registered — the registry/rebinding ships in CS-16 (tasks.md DoD); bindings are hardwired in the view.

## 2. Mockup — main state (connected, live, dark theme `k8x-dark`, compact density)

Fixture values = `mock-data.ts` / CS-05 ui-ux §2.1 (`prod-eu-west`, ns `checkout`).

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLEBAR — App.tsx (CS-05 unchanged)                                                          │
│  k8x      [◆ prod-eu-west ·PROD· ● connected]         [ prod-eu-west                  ▾]      │
│  logo     BannerPill (banner-pill)                    ContextPicker (context-picker)          │
├──────────────┬───────────────────────────────────────────────────────────────────────────────┤
│ SIDEBAR      │ MAIN — App.tsx <main>                                                          │
│ (CS-05       │ ┌───────────────────────────────────────────────────────────────────────────┐  │
│ placeholder, │ │ PODS VIEW — pods-view (tabIndex=0, role=region, aria-label "Pods")        │  │
│ unchanged)   │ │                                                                           │  │
│              │ │ Pods · namespace: checkout  ● Live · updated 3s ago  [Density] [⟳ Refresh]│  │
│              │ │ └ pods-scope ─┘└─ live-status (statusline) ─┘ └density-toggle┘└refresh-pods┘│ │
│              │ │                                                                           │  │
│              │ │ [ /  Filter — text · !text · /regex/ · -l app=web · -n web · -A ________ ]│  │
│              │ │    └ filter-input (FilterBar.tsx; leading "/" glyph is decorative)        │  │
│              │ │   (no chips while the filter is inactive — chip row appears in S5/S6)     │  │
│              │ │                                                                           │  │
│              │ │ TABLE — pods-scroll (scroll container, flex height) > pods-table          │  │
│              │ │ ┌────────────────────┬──────────────────────────────┬───────┬──────────┬──────────────┬─────────────┬───────┐
│              │ │ │ Status             │ Name                         │ Ready │ Restarts │ Node         │ IP          │ Age   │
│              │ │ ├────────────────────┼──────────────────────────────┼───────┼──────────┼──────────────┼─────────────┼───────┤
│              │ │ │ ⬤ CrashLoopBackOff │ checkout-api-7d9f8b6c4-x2k9p │ 0/1   │ 7        │ node-eu-1b-3 │ 10.244.3.21 │ 14m   │ ← tr.err
│              │ │ │ ⬤ Running          │ checkout-api-6b8d7f5c9-q8f2j │ 1/1   │ 0        │ node-eu-1a-1 │ 10.244.3.18 │ 3d    │
│              │ │ │ ⬤ Running          │ checkout-worker-5f7c9d-ml3x8 │ 1/1   │ 0        │ node-eu-1a-2 │ 10.244.2.9  │ 3d    │
│              │ │ │ …virtualized: only the visible window + overscan 10 is in the DOM…      │             │             │       │
│              │ │ └────────────────────┴──────────────────────────────┴───────┴──────────┴──────────────┴─────────────┴───────┘
│              │ │  PodsTable.tsx — frozen columns (ui-shell §5.3), sorted (namespace, name); │  │
│              │ │  rows patch in place on upsert/delete, ages tick via liveAgeSecs (1 s)     │  │
│              │ └───────────────────────────────────────────────────────────────────────────┘  │
├──────────────┴───────────────────────────────────────────────────────────────────────────────┤
│ STATUSBAR — App.tsx <footer> (CS-05 unchanged)   ● prod-eu-west connected │ k8x 0.1.0         │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Region → component/testid legend: titlebar row 1 = `banner-pill`; row 2 = `context-picker` · toolbar = `pods-scope` + `live-status` + `density-toggle` + `refresh-pods` · filter = `filter-input` (+ `filter-chip` / `filter-error` / `filter-server-error` when active) · content = `pods-scroll` > `pods-table` > `pod-row-<name>` (or `pods-skeleton` / `pods-empty` / `large-list-warning`+`load-anyway` / `error-state`). All testids frozen in design.md §Test ids.

`live-status` segment (exact copy — feature §6; leading glyph is decorative, `aria-hidden`):

| Subscription status | Statusline text | Tone (token) |
|---|---|---|
| `syncing` | `◌ Syncing…` | `--color-info` |
| `live` | `● Live · updated <n>s ago` (`<n>` = whole seconds since the last applied batch; ticks every 1 s) | `--color-ok` |
| `reconnecting` | `◌ Reconnecting… (retry <N>)` | `--color-warn` |
| `failed` | `✕ Failed` | `--color-err` |
| `tooLarge` | hidden — `large-list-warning` owns the state (S11) | — |
| `stopped` | previous text kept (B91 no-op) | — |

Status chips inside the table (D3 colour+icon+text), `err` row class, truncation with `title`, `—` for null ip/node, Ready `n/m`, Restarts in `--color-err` when > 0: all exactly CS-05 ui-ux §2.1/S6 (unchanged, kept-green tests).

## 3. Components

| Component (file) | Props / data source (IPC per design.md frozen interfaces → `lib/api.ts` → `bindings.ts`) | Responsibility |
|---|---|---|
| `ui/src/App.tsx` | `watchPods(args, onBatch)` → `commands.resourceWatchPods` / `events.watchBatch` / `commands.resourceUnwatch` (ipc-contract §6.3/§6.4, §12.4/§12.5); `liveStore` reducer; CS-05 `connect/listContexts` unchanged | Owns the pods view: subscription lifecycle (subscribe on connect B79; resubscribe on server-filter change/Refresh/`r`/Load anyway B83/B87/B88; unwatch on Esc-with-server-part, context switch, unmount B85/B91; **30 s poll removed** B80); 1 s tick for `live-status` + ages; `/`/`r` keydown scoped to `pods-view` (§5); density React state (session-only, not persisted — B89); renders toolbar statusline, `stale-label`, banner Reconnecting variant, `large-list-warning`, and routes `failed` to `filter-server-error` vs `error-state` (B86/B90) |
| `ui/src/components/FilterBar.tsx` (new) | props (frozen): `{appliedText, onApply(ast, text), onClear, serverError?, inputRef?}`; uses `parseFilter`/`filterChips` | `filter-input` (`aria-label` "Filter pods", mono font, leading decorative `/`); `Enter` → parse → apply-once or `filter-error` (`<message> (col <start+1>)`, `role="alert"`, `aria-invalid`); `Esc` → clear text+error → `onClear` once; chip row from `appliedText`; `serverError` → `filter-server-error` |
| `ui/src/components/PodsTable.tsx` | additive props (frozen): `showNamespace?`, `density?` (`compact` 30 px / `comfortable` 38 px rows), `viewportHeight?` (default 600); `pods: PodRow[]` | Virtualized table via `@tanstack/react-virtual@3.14.26` (only new dep) with the **frozen jsdom `observeElementRect` seam** (design.md §PodsTable); `pods-scroll` container; `pods-table` with `aria-rowcount={pods.length + 1}` + `data-density`; `aria-hidden` spacer rows; `Namespace` column after `Name` when `showNamespace`; everything else CS-05-frozen |
| `ui/src/lib/api.ts` | sole Tauri adapter (DECISIONS #14) | `watchPods`: listen `events.watchBatch` **before** invoke, buffer-then-replay pre-id batches, deliver only matching `subscriptionId` (B37); mock mode: one deterministic live resync batch of `MOCK_PODS`, ids `mock-<n>`, no network (B35); `unwatch` idempotent (B36) |
| `ui/src/lib/liveStore.ts` | `WatchBatch` | Pure reducer (B61–B69): staging resync, uid patch/delete, relist swap, id/seq mismatch drop, same-cluster row retention, `rowsOf` sorted `(namespace, name)`, `liveAgeSecs` |
| `ui/src/lib/filter/{parse,regex,apply}.ts` | — | Frozen grammar (design.md §Filter grammar), ReDoS-safe compile (cap 256), local AND-matching over visible columns (B38–B60) |
| `ui/src/lib/bindings.ts` | `just gen-types` — never hand-edited | Adds `WatchPodsRequest` / `WatchHandle` / `WatchStatus` / `WatchBatch` / `PodDelta` / `PodUpsert` / `PodKey` (camelCase wire — ipc-contract §12) |

Data flow per render: `liveStore.rowsOf(state)` → `PodEntry[]` → `applyLocalFilter(entries.map(e => e.row), terms)` with each row's displayed `ageSecs` replaced by `liveAgeSecs(entry, now)` on the 1 s tick → `PodsTable pods={…}`. Server-side conditions never touch this path — they change the subscription args instead (B83).

## 4. States

Coverage of the ui-shell §7 matrix + template checklist (loading = S3/S4; empty = S13; populated = S5–S7; error per `IpcError` kind = S9/S12 + CS-05 catalog; disconnected/context-switched = S10/S12/§5; permission-denied = S12 403; long data = S7b/S11). Exact strings per feature §6. Frames show the main area; the titlebar line is included when the banner changes.

**S1 — first-run / no cluster · S2 — connecting / context switch** (CS-05 ui-ux S1–S4 unchanged): no `pods-view`, no subscription, no `live-status`. Context switch while live: `unwatch` old → rows **clear immediately** on the new subscribe (different cluster — B67, UXR-1) → connecting skeleton → new view syncs. A failed connect → CS-05 S9 `Disconnected` banner + `Reconnect`; all watches of a disconnected cluster are aborted server-side (B34).

**S3 — syncing, first subscription** (`loading`; skeleton renders **immediately** — no spinner delay):

```
│ Pods · namespace: checkout   ◌ Syncing…                              [Density] [⟳ Refresh] │
│ [ /  Filter — …____________________________________________ ]                               │
│ ┌──────────────┬────────────────────────┬───────┬─────┬──────────────┐                        │
│ │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  pods-skeleton          │
│ │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  (CS-05 silhouette,     │
│ │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │   aria-hidden, static — │
│ └──────────────┴────────────────────────┴───────┴─────┴──────────────┘  reduced-motion ok)    │
```

Rows arrive between `resyncStart` and `resyncDone` but stay **staged** — the table flips to S5 in one step on `resyncDone` + `live` (B61; no half-populated flash).

**S4 — syncing, resubscribe (same cluster)** — filter change / Refresh / `r` / Load anyway / Retry: **old rows stay visible** (never a blank table — B66), only the statusline changes to `◌ Syncing…`; scroll position and focus are preserved. On the new `resyncDone` the whole set swaps atomically (relist semantics, B63). No `stale-label` here — a sync is visibly in flight.

**S5 — live, populated, local filter applied** (`/` → `!crashloop` typed, Enter):

```
│ Pods · namespace: checkout   ● Live · updated 0s ago           [Density] [⟳ Refresh]          │
│ [ /  !crashloop______________________________________________ ]   filter-input                │
│  ( !crashloop │local )                                              filter-chip (chip row)     │
│ ┌─────────────────────┬──────────────────────────────┬───────┬──────────┬─────────────┬───────┐│
│ │ Status              │ Name                         │ Ready │ Restarts │ …           │ Age   ││
│ │ ⬤ Running           │ checkout-api-6b8d7f5c9-q8f2j │ 1/1   │ 0        │ …           │ 3d    ││
│ │ ⬤ Pending           │ checkout-canary-88f9d-2p4k7  │ 0/1   │ 0        │ …           │ 6m    ││
│ └─────────────────────┴──────────────────────────────┴───────┴──────────┴─────────────┴───────┘│
│  CrashLoopBackOff row hidden locally — subscription untouched (B82); ages tick every 1 s       │
```

Chip anatomy: `[ <kubectl label> │<server|local> ]` — label + literal lowercase badge (frozen tests); `server` badge in `--color-info`, `local` in `--color-muted`; chip order scope → `-l` → `--field-selector` → terms (B54). Chips are **non-interactive spans** (§5, §9 OQ-1).

**S6 — live, server filter applied** (`-l app=web --field-selector status.phase!=Running`): same frame; chips read `[ -l app=web │server ]  [ --field-selector status.phase!=Running │server ]`; applying resubscribed (S4 transition) with the selectors pushed down (B83). `pods-scope` always mirrors the **effective subscription scope**: `Pods · namespace: <ns>` (pinned or `-n <ns>` override) / `Pods · all namespaces` (`-A`).

**S7 — live with `-n web`** — as S6 with chip `[ -n web │server ]`, `pods-scope` = `Pods · namespace: web`; columns unchanged (single-namespace view has no `Namespace` column).

**S7b — live with `-A` (all namespaces, under the threshold)** — `showNamespace` adds the `Namespace` column **after `Name`** (ui-shell §5.1/§5.3; B78):

```
│ Pods · all namespaces   ● Live · updated 2s ago              [Density] [⟳ Refresh]            │
│  ( -A │server )                                                                               │
│ ┌────────────────────┬──────────────────────────────┬─────────────┬───────┬──────────┬───────┐ │
│ │ Status             │ Name                         │ Namespace   │ Ready │ Restarts │ …     │ │
│ │ ⬤ Running          │ coredns-1                    │ kube-system │ 1/1   │ 0        │ …     │ │
│ │ ⬤ Running          │ checkout-api-6b8d7f5c9-q8f2j │ checkout    │ 1/1   │ 0        │ …     │ │
│ └────────────────────┴──────────────────────────────┴─────────────┴───────┴──────────┴───────┘ │
│  5 000 rows → < 100 DOM rows (virtualized window + overscan; aria-rowcount announces 5001)     │
```

**S8 — filter syntax error** (Enter on `nginx -l`): table, chips and subscription **untouched** (B71/B84 — a typo never clears the table); input `aria-invalid="true"`; error directly under the input:

```
│ [ /  nginx -l____________________________________________ ]  filter-input (aria-invalid)      │
│  ⚠ missing value for -l — e.g. "-l app=web" (col 7)          filter-error (role="alert",      │
│  ( chips of the previously applied filter stay )              --color-err; exact copy §6)      │
│ ┌ …table unchanged… ┐                                                                           │
```

Error text = `<parse message> (col <start+1>)` — message catalog feature §6 (missing value, unbalanced "parenthes…", invalid namespace, `-n`+`-A` conflict, unsupported flag naming the flag + CS-06b pointer, empty regex, bare `!`, > 4096, unsafe regex spanning the token). The error persists until the next `Enter` (re-parse) or `Esc`.

**S9 — apiserver rejected a selector** (`failed` while a server-part filter is applied — B86): previous rows kept, **dimmed**, `stale-label` shown; sanitized hint under the input; no table-replacing error state:

```
│ Pods · namespace: checkout  ✕ Failed  stale since 14:32:07   [Density] [⟳ Refresh]            │
│                       live-status ─┘ └ stale-label (local 24 h clock, moment live was lost)    │
│ [ /  -l app=wbe__________________________________________ ]                                   │
│  ( -l app=wbe │server )                                                                       │
│  ⚠ the API server rejected the label/field selector — check the syntax (same as               │
│    kubectl -l / --field-selector) and retry                  filter-server-error (role=alert; │
│ ┌ …rows kept, dimmed (opacity ~60 %)… ┐                       hint verbatim, never a body)    │
```

Recovery: fix the filter and `Enter` (resubscribes) or `Esc` (clears + resubscribes without selectors — B85) or `r`.

**S10 — reconnecting** (transient watch loss — B81; banner is mandatory, ui-shell §4.2):

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ k8x  [◆ prod-eu-west ·PROD· ◌ Reconnecting… (retry 2)]   [ prod-eu-west           ▾]     │
│       banner-pill — warn tone (border/bg --color-warn/…), ctx + env chip stay visible     │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ Pods · namespace: checkout  ◌ Reconnecting… (retry 2)  stale since 14:32:07  [Density]…  │
│ ┌ …rows kept, dimmed — never cleared while reconnecting (ui-shell §7)… ┐                   │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

On recovery the next data batch prepends `live` (B8): banner returns to `● connected`, statusline to `● Live · updated 0s ago`, `stale-label` disappears, dimming lifts — no user action. Evidence EVD-cs-06-4.

**S11 — too large** (`tooLarge{count, limit}` — size gate before any watch, or 50 000 hard cap mid-watch; ui-shell §13.10). The warning **replaces the table area** (there are no rows to show — the gate stopped before watching, B23); toolbar + filter row stay so the user can narrow the scope directly:

```
│ Pods · all namespaces                                        [Density] [⟳ Refresh]           │
│ [ /  -A__________________________________________________ ]                                  │
│  ( -A │server )                                                                              │
│ ┌────────────────────────────────────────────────────────────────────────────────────────┐   │
│ │ ⚠ Too many pods — this scope has 5000 pods, above the safe limit of 2000.              │   │
│ │   Narrow it with -n <namespace>, -l <label-selector> or --field-selector … , or load   │   │
│ │   everything (may be slow).                                                            │   │
│ │                                                          [ Load anyway ]               │   │
│ └────────────────────────────────────────────────────────────────────────────────────────┘   │
│  large-list-warning (role="status") · load-anyway button · copy names BOTH numbers (frozen)  │
```

`Load anyway` → resubscribe same scope with `allowLarge: true` (S4 transition) → S7b. The hard cap (50 000) still applies afterwards: tripping it mid-watch ends the feed and re-renders this warning with `limit` = 50000 (B9; feature §5). After `Load anyway`, focus moves to `pods-view` (the button disappears — no focus loss to `<body>`).

**S12 — fatal error, no server-part filter** (`failed` — B90): the CS-05 `error-state` frame replaces the table area, wording catalog unchanged (feature §6 / CS-05 §6); `Retry` = resubscribe with the same args (B88 semantics):

```
│ ┌────────────────────────────────────────────────────────────────────────┐                    │
│ │ ⚠ Cannot load pods                                       [ Retry ]     │  error-state        │
│ │ Kubernetes API error 403 · Forbidden                                   │  (role="alert")     │
│ │ check RBAC: your user needs `watch` on `pods`          ← hint verbatim │                     │
│ └────────────────────────────────────────────────────────────────────────┘                    │
```

Other `IpcError` kinds reuse the CS-05 S8 variant frames verbatim (`auth`/`config`/`notFound`/`invalid`/unknown-kind); `auth`/401 additionally flips the banner to `Disconnected` + `Reconnect` exactly as CS-05 (B90). Permission-denied = this 403 path (banner stays connected — view-level, ui-shell §4.2 note).

**S13 — empty** (synced, 0 rows — also when a local filter hides everything; chips stay visible in that case): CS-05 `pods-empty` unchanged: heading `No pods`, body `0 pods in namespace <ns>.` (or `0 pods.` for `-A`). No CTA button in CS-06 (the ns-switch button of ui-shell §7 `empty:no-object` needs `workbench.switchNamespace` — unplanned, feature §9 Q2); the actionable path is the filter bar (`Esc` clears a local filter; `-n <ns>` switches scope).

**S14 — stopped** (`{state:"stopped"}`): **no visual change whatsoever** (B91 — normally self-inflicted by the UI's own unwatch; rows stay until the next subscribe/clear). Exact description suffices; no wireframe.

**S15 — mock mode** (`!isTauri() || VITE_K8X_MOCK`, `pnpm -C ui dev`): identical UI + statusbar `mock data` chip (CS-05 §2.2 frame). Selecting any fixture context delivers exactly one live resync batch with the 10 `MOCK_PODS` (`uid: mock-<name>`, `createdAt: null` → ages fall back to `ageSecs` + elapsed and tick — B69); selectors/scope are ignored (server filters resubscribe and re-deliver the same fixtures); local filters, chips, density, Refresh, `/`, `r`, `Esc` all fully work; no network, ever (ipc-contract §8.7). S3/S8–S13 are reachable in the vitest suite (§8) and previewable in-browser by temporarily overriding fixtures in dev (no product change).

## 5. Interaction

- **Mouse:** click `filter-input` → type → `Enter` applies; `Esc` clears. `⟳ Refresh`, `Density`, `Load anyway`, `Retry`/`Reconnect` are real buttons. `refresh-pods` is disabled only while a connect/resubscribe IPC call is in flight (brief); it stays enabled during `syncing`/`reconnecting` — a manual freshness guarantee must always be reachable (UXR-19; `r` follows the same rule). Chips are **not clickable** (no per-chip removal in CS-06 — clearing is `Esc` or editing the input; §9 OQ-1). No row click, no context menu, no drag, no column resize (row selection/actions → CS-08; resize/hide → CS-06b — feature §8/§9 Q3). No pagination anywhere (ui-shell §5.3).
- **Keyboard — command keys (ui-shell §6.3, hardwired; IDs reserved for CS-16):**
  | Key | Command ID | when-clause realization (frozen — design.md key scoping) | Effect |
  |---|---|---|---|
  | `/` | `table.filter` | `keydown` on `pods-view` **and `event.target === pods-view`** (no modifier keys) | focus `filter-input` |
  | `r` | `workbench.refresh` | same target rule | unwatch + resubscribe, **exactly the same args** (B88) |
  | `Esc` | `table.filter.clear` | `keydown` on `filter-input` (the only Esc context in CS-06 — chips are not focusable; ui-shell §6.3 when = "filter input mở hoặc chip active") | clear text + errors, `onClear` once; if a server part was applied → resubscribe without selectors (B85) |
  | `↑`/`↓`/`PageUp`/`PageDown`/`Home`/`End` | — | `pods-view` focused | scroll `pods-scroll` (native container scrolling; row-wise navigation needs the selection model → CS-08) |
  Typing "redis" in the filter never triggers `r`/refresh — the target check makes the input immune (design.md freeze; App.live test 4/10 pin this). `F5`/`Ctrl+R` deliberately unbound (webview reload — ui-shell §6.3).
- **Focus order (DOM order = tab order, CS-05 page-grid rule):** `context-picker` → `pods-view` (container stop, `tabIndex=0`) → `filter-input` → `density-toggle` → `refresh-pods` → conditional content buttons (`load-anyway` / `error-retry`) → `reconnect` (banner renders after main in DOM — CS-05 layout kept). Focus ring = `--color-accent` token, UA outline never disabled (C1).
- **Focus policy:** `Enter`/`Esc` keep focus in `filter-input` (chain edits); applying a filter never moves focus; alerts (`filter-error`, `filter-server-error`, `error-state`) announce via `role="alert"` **without stealing focus**; `Load anyway` click → focus to `pods-view` (S11).
- **Selection model:** none (UXR-5 keys unreachable until CS-08). **Context menu:** none.
- **Live updates:** row patches/resync swaps happen in place — no scroll reset, no focus loss, no loading flash (S4/S5). The 1 s tick only re-renders the statusline + Age cells.

## 6. Accessibility

- **Semantics:** `pods-view` = focusable `role="region" aria-label="Pods"` (the `tableFocus` anchor); `filter-input` = real `<input aria-label="Filter pods">` (frozen), `aria-invalid="true"` + `aria-describedby` → the visible error id while an error shows; `filter-error`/`filter-server-error` = `role="alert"` (assertive, frozen for `filter-error`); chip row = `<div aria-label="Active filters">` of plain spans (badge text `server`/`local` is literal, read naturally); `pods-table` = real `<table>` with `<th scope="col">` (CS-05) + **`aria-rowcount={rows + 1}`** (frozen: 5001 for 5 000 rows) and `aria-rowindex={i + 2}` on each rendered row so the virtualized window is announced in context; the two spacer rows are `aria-hidden="true"`; `density-toggle` = `<button aria-pressed={density === "comfortable"}>` with constant label `Density` (state via pressed + token styling, not colour alone); `load-anyway`/`refresh-pods`/`error-retry` = real buttons.
- **`live-status` is `aria-live="off"`** (deliberate): its 1 s "updated Xs ago" tick would flood screen readers. Status **transitions** are announced elsewhere: the banner pill is `role="status" aria-live="polite"` (CS-05 — announces Reconnecting/Disconnected), and failures announce via the `role="alert"` error slots. The statusline remains the visual freshness channel (UXR-19); `stale-label` is plain text (the banner already announced the transition — no double speech).
- **No colour-only status (D3):** Reconnecting = warn-tone **and** `◌` **and** the words "Reconnecting… (retry N)" in three places (banner, statusline, stale label); status chips keep colour+icon+text (CS-05 frozen test); dimming of stale rows is redundant with `stale-label` text.
- **Contrast/theme:** `k8x-dark` tokens only (C1 — no hard-coded hex); light theme + theme engine → CS-07, so evidence is dark-only (template pairing unattainable — §9 OQ-3, same as CS-05). axe-core in CI is the programme gate (ui-shell §10).
- **Reduced motion:** skeleton is static (no shimmer — CS-05); no new animation; the tick is a text change.
- **Keyboard-only:** 100 % of CS-06 actions reachable (ui-shell §10): filter (`/` → type → `Enter`), clear (`Esc`), refresh (`r`), density (Tab → `Enter`/`Space`), Load anyway (Tab → `Enter`), scroll (arrows on `pods-view`).

## 7. Untrusted content rendering

Applies ui-shell §9 verbatim (cited, not redefined) to every cluster-sourced string (`PodRow.*`, `createdAt`, `IpcError.message/reason/hint`):

1. **Text-only** — JSX escaping; `dangerouslySetInnerHTML` forbidden (ESLint-enforced), including the truncation `title` attributes (CS-05 rule unchanged).
2. **Filter input is data** — never executed, never passed to a shell (B50); parse-error messages echo only the **user's own** fragment (flag/requirement/namespace name) as escaped text; the Rust boundary never echoes values (B20 — feature §6).
3. **`filter-server-error` shows only the static sanitized hint** from `refine_selector_error` (B21/B25) — apiserver `Status.message`/response bodies never reach the UI (`map_kube_error` invariant; ipc-contract §8.2).
4. **No secrets on this surface** — deltas carry the safe `PodRow` DTO + uid/rv/createdAt only; labels/annotations/env never leave Rust (B11, `SECRET-*` marker tests).
5. **Event routing is not a security boundary** (ipc-contract §8.4) — `emit_to(window)` + `clusterId`/`subscriptionId`/`seq` matching in the reducer (B64) is noise reduction; a foreign batch renders nothing.
6. **Truncation/bounds** — Name/Node/IP cells truncate with `title` (CSS ellipsis); hostile lengths are bounded at the Rust edge (name ≤ 253, selector ≤ 4096); user regex ≤ 256 and shape-rejected (ReDoS — B38–B41), and fails closed to zero matches (B60).
7. **CSP / remote content** — unchanged (`img-src 'self' data: blob:`; no remote images — ui-shell §9.2). Mock fixtures are synthetic (ipc-contract §8.7).

## 8. Test & evidence mapping

Committed UI acceptance tests (vitest + Testing Library, commit `a889ae6`; full 102-test index in feature §3.1) per state; evidence IDs from design.md §Evidence plan. **Dark theme only** — light theme does not exist until CS-07 (ui-shell §8; template's "light + dark" pairing unattainable, §9 OQ-3).

| State (§4) | Acceptance test(s) | Evidence |
|---|---|---|
| S3/S4 syncing (first + resubscribe, rows kept) | `App.live.test.tsx::server filters resubscribe with selectors and unwatch the previous subscription` (old rows asserted mid-resubscribe); `liveStore.test.ts` (9 reducer tests: staging, swap, retention, id-drop) | EVD-cs-06-1 (skeleton→live frames) |
| S5 live + statusline + in-place patches | `App.live.test.tsx::subscribes for the pinned cluster + default namespace and renders the synced rows`, `::applies live upserts and deletes without reloading` | EVD-cs-06-1 (kubectl run/delete/scale segments; poll removal per feature §4.5 console steps) |
| S5/S6 chips + local filter + `/` scoping | `App.live.test.tsx::'/' on the table focuses the filter; local terms filter without resubscribing`; `FilterBar.test.tsx` (5); `parse.test.ts` (23), `regex.test.ts` (10), `apply.test.ts` (6) | EVD-cs-06-2 (filter video) |
| S7/S7b server filters, `-A` + Namespace column | `App.live.test.tsx::server filters resubscribe…`, `::-A over the large-list threshold warns and offers Load anyway` (columnheader asserted); `PodsTable.live.test.tsx::shows a Namespace column only for all-namespaces views` | EVD-cs-06-2, EVD-cs-06-3 |
| S8 syntax error under input, table kept | `FilterBar.test.tsx::shows a positioned syntax error under the input and does not apply`; `App.live.test.tsx::a syntax error is shown under the input and leaves table and subscription alone` | EVD-cs-06-2 (`-l env in (prod` segment) |
| S9 sanitized selector error, rows kept stale | `App.live.test.tsx::apiserver selector errors appear under the filter, sanitized, rows kept`; `FilterBar.test.tsx::shows the sanitized server error under the input` | EVD-cs-06-2 + PR screenshot supplement |
| S10 reconnecting (banner + stale + rows) | `App.live.test.tsx::reconnecting keeps rows, marks them stale and shows retry count on the banner` | EVD-cs-06-4 (kind apiserver stopped ~20 s → recovery) |
| S11 tooLarge + Load anyway + virtualization | `App.live.test.tsx::-A over the large-list threshold warns and offers Load anyway (UXR-10)`; `PodsTable.live.test.tsx::virtualizes large lists…` (DOM < 100 for 5 000, `aria-rowcount="5001"`) | EVD-cs-06-3 (warning screenshot; 5 000-row mock-mode scroll + DevTools DOM count) |
| S12 fatal error / hint verbatim / auth→Disconnected | `App.live.test.tsx::a fatal error without server filter renders the error state with the hint`; kept-green `App.test.tsx::renders the actionable hint when the api fails` (superseded-test note, design.md) | EVD-cs-06-5 + PR screenshot supplement |
| S13 empty | kept-green `PodsTable.test.tsx::shows an empty state when there are no pods` | PR screenshot supplement |
| S14 stopped / unmount / disconnect cleanup | — (jsdom cannot exercise the Tauri event path; B91) | EVD-cs-06-1 §4.5 console steps (unwatch twice, `clusterDisconnect`, no further batches) |
| Esc clear (+ server resubscribe) | `FilterBar.test.tsx::Esc clears the text and the filter`; `App.live.test.tsx::Esc clears a server filter and resubscribes without selectors` | EVD-cs-06-2 (Esc segment) |
| Refresh / `r` same-args resubscribe | `App.live.test.tsx::Refresh and 'r' resubscribe with the same arguments` | EVD-cs-06-1 |
| Density toggle (session-only) | `App.live.test.tsx::density toggle switches…`; `PodsTable.live.test.tsx::density defaults to compact and can be comfortable` | EVD-cs-06-3 (both densities) or PR screenshot supplement |
| Wire + adapter behind all states | `wire_watch.rs` (4), `subscriptions.rs` (5), `pod_table.rs` (18), `pod_table_watch.rs` (4, kind e2e), `api.watch.test.ts` (2), `liveStore.test.ts` (9) | EVD-cs-06-5 (`just check` + `just ui-check` + `just it pod_table_watch` + `just guard` logs) |

## 9. Out of scope / open questions

**Out of scope (implementer must not build; full list with sources in feature.md §8):** everything CS-06b (sorting `--sort-by`, column flags `-o/-L/--show-labels`, column filters `status:X`/`restarts>3`/…, `kubectl get …` paste, autocomplete, "Copy as kubectl", named views, route params, **column resize/hide UXR-11**, **namespace-subset UXR-12**) — unsupported flags must show the B50 error, not pass silently; command registry/palette/rebinding/`?` cheat-sheet → CS-16 (bindings hardwired, IDs reserved); persistence of density/threshold/views → CS-07 (density toggle is session React state only — resolves CS-05 ui-ux OQ-2 for this slice); generic watch/other kinds → CS-13a; row selection + letter keys + Inspector → CS-08; metrics columns → CS-17; light theme/theme engine → CS-07; `auth-wait` connecting sub-state, banner server-version segment, `workbench.switchNamespace` → unplanned (feature §9 Q2 — needs re-targeting); multi-window/fleet → P2+.

**Open questions (UI-specific — none contradicts frozen interfaces or tests):**

- **OQ-1 (chips non-interactive).** Frozen tests treat `filter-chip` as text-only spans; per-chip `×` removal / click-to-edit is not in CS-06 scope. Clearing is all-or-nothing (`Esc`) or by editing the input. Candidate for CS-06b if Claude wants finer chip interaction.
- **OQ-2 (arrow keys scroll, not row-navigate).** With no selection model (CS-08), arrows on `pods-view` scroll the container; ui-shell §6.3 row navigation ("row selected" when-clause) becomes reachable only in CS-08. Recorded so the CS-08 designer wires arrows to selection then.
- **OQ-3 (evidence themes).** Template §8 asks for light + dark evidence; only `k8x-dark` exists until CS-07 (ui-shell §8) — evidence is dark-only, as in CS-05 (its OQ-3).
- **OQ-4 (statusline vs statusbar).** ui-shell §4.2/§5.3 attach the freshness indicator to "mỗi bảng live" (each live table), so `live-status` renders in the pods-view toolbar (view-scoped), not the app statusbar; the review brief's word "statusline" is honoured as this segment's name. If Claude prefers a statusbar placement, only App.tsx layout moves — no frozen testid/string changes.
- Cross-cutting source conflicts (tasks.md test-count mismatch, CS-05 deferrals with no CS-06 home, ui-shell §5.3 stale resize pointer, `stopped` batch emission) are recorded in **feature.md §9 Q1–Q5** — not repeated or resolved here.
