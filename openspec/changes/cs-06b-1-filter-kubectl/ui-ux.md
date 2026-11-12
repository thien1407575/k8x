# cs-06b-1-filter-kubectl — UI/UX

Companion to `feature.md` (same directory; B-item numbers referenced below). Follows **`docs/vi/design/ui-shell.md` v1.0 APPROVED** (incl. **§15 — the CS-06b-1 planner update, 2026-11-12**) and **`docs/vi/design/ipc-contract.md` v1.0 APPROVED**; visual reference `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: on conflict the approved docs win). Frozen interfaces: `design.md` + committed acceptance tests (commit `cf9cb96` `[red]`, docs follow-up `adc2d8d`). No IPC command, payload field, flag, testid, or frozen string is invented here beyond those sources; where the sources leave copy/layout open, this doc defines it (designer latitude — feature.md §9.2). Architect rulings Q1–Q10 are decided and recorded in feature.md §9.1; this doc honours them.

**Citation index (cite, do not redefine):**

| Source section | Governs in this doc | Honoured at |
|---|---|---|
| ui-shell §3 (activity model & tab rules) | no new activity/view; the pods view and its subscription stay pinned to the live activity's `(clusterId, namespace)`; `kubectlTarget` follows the **live activity**, never the window default (UXR-1, DECISIONS #29) | §1, §3, §4 S2/S8 |
| ui-shell §5.1 (internal route) + §13.12 (`?ns=&l=&fs=&sort=`) | route codec extends the param set with `o` + `q` (§15.5); **not wired** into history/deep links in this change | §3, §7, §9 |
| ui-shell §5.3 (resource table + filter bar) | frozen Pods columns; chips above the table marked `server`/`local`; syntax error under the input, table never cleared; sanitized apiserver selector error; virtual scroll, no pagination; column filters "tiện hơn kubectl" (`status:…`, `restarts>3`, `age<10m`, `ready!=n/n`); paste `kubectl get …` → extract filter part; "Copy as kubectl" (§6.1 C8) | §2, §4, §5 |
| ui-shell §6.1 (command registry, C8 `cliEquivalent`) | "Copy as kubectl" = the filter-bar button here; the **row-menu + inspector** variants (UXR-16) stay CS-08/CS-16 (§15.4) | §1, §9 |
| ui-shell §6.3 (default keybindings) | `table.filter` `/`, `table.filter.clear` `Esc`, `workbench.refresh` `r` — all unchanged, `when: tableFocus`; **no new keybinding** in this change (design.md §App wiring); avoid `F5`/`Ctrl+R` | §5 |
| ui-shell §7 (state matrix — mandatory) | every applicable state has a wireframe below; inherited frames cite CS-06 ui-ux §4 S1–S15 (not redefined); `reconnecting`/`stale since…` = keep old data, dim + stale label, banner shows it | §4 |
| ui-shell §9 (untrusted content) | text-only rendering, no `dangerouslySetInnerHTML`, CSP unchanged; pasted commands are DATA, never instructions | §7 |
| ui-shell §10 (accessibility) | real buttons/inputs, token focus ring, keyboard-only 100 %, no colour-only status (D3), `prefers-reduced-motion` | §6 |
| ui-shell §13.10 (2000-object threshold ruling) | `large-list-warning` unchanged (count + limit + narrowing); constant 2000 until CS-07 | §4 I5 |
| ui-shell §15 (CS-06b-1 update, planner 2026-11-12) | §15.1 column filters · §15.2 `--sort-by`/`-o wide` local · §15.3 paste + `filter-ignored` + pin never overridden · §15.4 Copy as kubectl shape + web clipboard · §15.5 route `o`/`q`, `ns=*` · §15.6 CS-06b-2 deferrals | whole doc |
| ipc-contract §6.3/§6.4 | `resource_watch_pods` / `resource_unwatch` / `watch-batch` — **reused unchanged**; no new IPC surface (data sources in §3) | §3 |
| ipc-contract §4 (`IpcError` kinds) | `k8s`/`auth`/`config`/`notFound`/`invalid` wording catalog inherited from CS-06/CS-05 | §4 I4 |
| ipc-contract §8 (security) | error fields never carry bodies; no secrets on this surface; mock fixtures synthetic | §7 |
| CS-06 `openspec/changes/cs-06-live-table/ui-ux.md` | shell chrome, toolbar/statusline, S1–S15 state frames, chip anatomy, focus/key scoping, empty/error frames — reused unchanged except the additive filter-row elements below | §1, §2, §4, §5 |
| CS-05 `ui-ux.md` | banner variants, `error-state` frames, `pods-empty` copy, cell formatting (status chip colour+icon+text, `—` for null, truncation `title`) | §4 I4/S9 |

**UXR coverage (ui-shell §12/§15 — CS-06b-1 scope):**

| UXR | How this UI meets it | Beyond frozen scope |
|---|---|---|
| **UXR-29 #1** — paste a whole `kubectl get …` | paste = type + `Enter` (B52); scope/selectors/sort/`-o wide`/one pod name extracted (B29–B31); watch/connection/credential flags dropped **by name** with the `filter-ignored` notice (B32/B53); shell syntax rejected, never truncated (B34); text parse only — never executed (§7) | `-L`/`--show-labels` honoured, autocomplete → **CS-06b-2** |
| **UXR-29 #3** — column filters more convenient than kubectl | `restarts>3`, `status:CrashLoopBackOff`, `age<10m`, `ready!=n/n`, `node:worker-2` … as `local` chips, no resubscribe (B1–B12/B20–B22/B61); `--sort-by` whitelist ascending (B13–B19/B62); `-o wide` accepted as a no-op chip (B25) | header-click sort / descending, column resize/hide → **CS-06b-2** |
| **UXR-29 #7** — two-way with kubectl | `copy-kubectl` button → POSIX-quoted command always pinned with `--context <pin>` (B37–B44/B57–B60); local-only conditions listed as "Not included (local only): …" (B41/B57); route codec round-trips any typed filter for future history/deep links (B45–B50, not wired) | named/pinned views, route wiring → **CS-06b-2/CS-07/CS-16**; row-menu/inspector copy (UXR-16) → **CS-08/CS-16** |
| **UXR-1** — pinned context honoured | a pasted `--context`/`--kubeconfig`/`--server` is **never honoured** — resubscribe stays on the activity pin (B63); the copied command always carries `--context <pin>` (B38, ruling Q3); the notice names the dropped flag, never its value (B53) | — |
| **UXR-4 / UXR-19** (inherited) | `/` focus, `Esc` clear, `r` refresh, chips, freshness statusline — all CS-06, unchanged (B65) | — |

---

## 1. Placement

**No new activity, view, panel, or keybinding.** Everything lives inside the existing CS-06 pods view (`pods-view`, mounted for the live pods activity — ui-shell §3, §5.3; CS-06 ui-ux §1.1). The shell chrome (titlebar `banner-pill` + `context-picker`, sidebar placeholder, statusbar) is untouched.

How the user gets there (unchanged — CS-06 ui-ux §1.2): launch → ContextPicker → select a context → connect → the view subscribes automatically on the pinned `(clusterId, defaultNamespace)`. Keyboard: `Tab` into the view, `/` to the filter, `r` to refresh (ui-shell §6.3; command IDs `table.filter`, `table.filter.clear`, `workbench.refresh` remain reserved for CS-16 — no registry entry is added here, design.md §App wiring).

What this change adds to the **filter row** (`FilterBar.tsx`, additive — design.md §FilterBar v2):

1. **`copy-kubectl`** — a real `<button type="button">Copy as kubectl</button>` at the **right end of the input row** (same row as `filter-input`; designer placement, feature.md §9.2). Rendered **only when `kubectlTarget` is non-null** (B56) — i.e. whenever the live activity provides the pin `{context: liveActivity.clusterId, namespace: liveActivity.namespace}` (B64). Also present with no filter applied (B58). No dedicated keybinding: reachable by `Tab` (§5); palette/registry integration is CS-16.
2. **`filter-ignored`** (`role="status"`) — notice under the input when the **applied** filter came from a paste that dropped flags: `Ignored from pasted command: <names joined ", ">` — names only, never values (B53).
3. **`copy-kubectl-status`** (`role="status"`) — result line for the last copy click (success / omitted conditions / failure / builder refusal — §4 S5–S7).
4. **New placeholder** on `filter-input` (§2) and **`local` chips** for column terms, `--sort-by`, `-o wide` (B21/B26/B55), plus the Q2 approximation tooltip on the restarts sort chip (§4 S1, §6).

DOM order inside `FilterBar` (frozen slots keep their CS-06 positions; new slots inserted — feature.md §9.2): **input row (`filter-input` + `copy-kubectl`) → `filter-error` → `filter-server-error` → `filter-ignored` → `copy-kubectl-status` → chip row**. The toolbar row (`pods-scope` · `live-status` · `stale-label` · `density-toggle` · `refresh-pods`) stays above the filter row, unchanged (CS-06 ui-ux §2).

## 2. Mockup — main state (live, local column filter + sort applied; dark theme `k8x-dark`, compact density)

Fixture values = `ui/src/lib/mock-data.ts` (`prod-eu-west`, ns `checkout`; the 5- and 7-restart pods). Applied filter: `restarts>3 --sort-by=.status.containerStatuses[0].restartCount` — local only, subscription untouched (B61/B62).

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLEBAR — App.tsx (CS-05/CS-18a unchanged)                                                    │
│  k8x      [◆ prod-eu-west ·PROD· ● connected]         [ prod-eu-west                  ▾]      │
│  logo     BannerPill (banner-pill)                    ContextPicker (context-picker)          │
├──────────────┬───────────────────────────────────────────────────────────────────────────────┤
│ SIDEBAR      │ MAIN — App.tsx <main>                                                          │
│ (CS-05       │ ┌───────────────────────────────────────────────────────────────────────────┐  │
│ placeholder, │ │ PODS VIEW — pods-view (tabIndex=0, role=region, aria-label "Pods")        │  │
│ unchanged)   │ │                                                                           │  │
│              │ │ Pods · namespace: checkout  ● Live · updated 3s ago  [Density] [⟳ Refresh]│  │
│              │ │ └ pods-scope ─┘└─ live-status ─┘             └density-toggle┘└refresh-pods┘│ │
│              │ │                                                                           │  │
│              │ │ [ /  restarts>3 --sort-by=…restartCount_ ]        [ Copy as kubectl ]     │  │
│              │ │   └ filter-input (FilterBar.tsx) ──────┘           └ copy-kubectl ─┘      │  │
│              │ │   (filter-error / filter-server-error / filter-ignored /                  │  │
│              │ │    copy-kubectl-status slots — all absent in this state)                  │  │
│              │ │  ( restarts>3 │local )                                                    │  │
│              │ │  ( --sort-by=.status.containerStatuses[0].restartCount │local )           │  │
│              │ │   └ filter-chip row — sort chip carries the Q2 title tooltip (§4 S1)      │  │
│              │ │                                                                           │  │
│              │ │ TABLE — pods-scroll > pods-table (PodsTable.tsx, unchanged)               │  │
│              │ │ ┌────────────────────┬──────────────────────────────┬───────┬──────────┬──────────────┬─────────────┬───────┐
│              │ │ │ Status             │ Name                         │ Ready │ Restarts │ Node         │ IP          │ Age   │
│              │ │ ├────────────────────┼──────────────────────────────┼───────┼──────────┼──────────────┼─────────────┼───────┤
│              │ │ │ ⬤ BackOff          │ payments-6c7d8f9b-r9t2w      │ 1/2   │ 5        │ node-eu-1b-2 │ 10.244.1.12 │ 28m   │
│              │ │ │ ⬤ CrashLoopBackOff │ checkout-api-7d9f8b6c4-x2k9p │ 0/1   │ 7        │ node-eu-1b-3 │ 10.244.3.21 │ 14m   │ ← tr.err
│              │ │ └────────────────────┴──────────────────────────────┴───────┴──────────┴──────────────┴─────────────┴───────┘
│              │ │  8 zero-restart rows hidden locally; restarts ascending (5 → 7);          │  │
│              │ │  subscription count unchanged (B61/B62); ages tick via liveAgeSecs (1 s)  │  │
│              │ └───────────────────────────────────────────────────────────────────────────┘  │
├──────────────┴───────────────────────────────────────────────────────────────────────────────┤
│ STATUSBAR — App.tsx <footer> (CS-05 unchanged)   ● prod-eu-west connected │ k8x 0.1.0         │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Region → component/testid legend: titlebar = `banner-pill` + `context-picker` · toolbar = `pods-scope` + `live-status` (+ `stale-label` when stale) + `density-toggle` + `refresh-pods` · filter row = `filter-input` + **`copy-kubectl`** (same row, right end) · slots below the input row, in DOM order: `filter-error`, `filter-server-error`, **`filter-ignored`**, **`copy-kubectl-status`** · chip row = `filter-chip` spans · content = `pods-scroll` > `pods-table` > `pod-row-<name>` (or `pods-skeleton` / `pods-empty` / `large-list-warning` + `load-anyway` / `error-state`). Existing testids frozen in CS-06 design.md; the three new ones frozen in design.md §Test ids. The input is single-line — the long applied text scrolls (shown abbreviated here; the full text is in §4 S1). `copy-kubectl` sits at the right end of the **same row** as the input (feature.md §9.2).

**Placeholder** (designer-defined, untested — design.md "not tested"; feature.md §6; replaces the CS-06 placeholder, `aria-label="Filter pods"` stays frozen):

```
Filter — text · !text · /regex/ · restarts>3 · -l app=web · --sort-by=… · or paste kubectl get pods …
```

With **no filter applied** the frame is the same minus the chip row: the input shows the placeholder, `copy-kubectl` is still present (B58), and all four slots are absent. Chip anatomy (`[ <label> │<server|local> ]`, literal lowercase badge, `server` in `--color-info` / `local` in `--color-muted`, non-interactive spans) and chip order (scope → `-l` → `--field-selector` → terms → sort → output, B26) are exactly CS-06 ui-ux §4 S5 — the sort/output chips are new `local` members at the end. Cell formatting (status colour+icon+text, `err` row class, `—` for null node/ip, Ready `n/m`, Restarts in `--color-err` when > 0, truncation with `title`, Age from the live tick) is unchanged CS-05/CS-06 (kept-green tests).

**Copy-status lifetime** (designer latitude, untested — feature.md §9.2): the status line is **replaced on every copy click** (success, failure, or builder message) and **cleared when the applied filter changes** (a successful `Enter` or `Esc`) — it always describes the last copy of the currently applied filter. Typing without applying does not clear it. The `filter-ignored` notice, by contrast, persists as long as the applied AST has `ignored` (rebuilt from `appliedText` on every render — ruling Q9, B66).

## 3. Components

No new IPC: the only data sources remain the frozen `resource_watch_pods` / `resource_unwatch` commands + `watch-batch` event (ipc-contract §6.3/§6.4) through `lib/api.ts` (unchanged, FORBIDDEN — tasks.md). `bindings.ts` unchanged; no Rust change; clipboard = web `navigator.clipboard.writeText` on a user gesture (no Tauri plugin, no capability — Zone A untouched).

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/App.tsx` (edit: **only** `sortRows` + `kubectlTarget`, tasks.md) | unchanged: `watchPods(args, onBatch)` → `commands.resourceWatchPods` / `events.watchBatch` / `commands.resourceUnwatch` via `lib/api.ts`; `liveStore` reducer | `visibleRows = sortRows(applyLocalFilter(rowsWithLiveAge, appliedAst.terms), appliedAst.sort)` (design.md §App wiring — age filters/sorts use the live age, 1 s tick); passes `kubectlTarget={liveActivity ? {context: liveActivity.clusterId, namespace: liveActivity.namespace} : null}` to FilterBar (B64); `serverKey`/`buildArgs` unchanged → column/sort/output/ignored never resubscribe; a paste resubscribes through the CS-06 path on the activity pin (B63). No route wiring, no new keybinding |
| `ui/src/components/FilterBar.tsx` (additive) | props: CS-06 frozen `{appliedText, onApply(ast, text), onClear, serverError?, inputRef?}` **+ `kubectlTarget?: KubectlTarget \| null`**; uses `parseFilter`/`filterChips`, `toKubectl`, `copyText` | All CS-06 behaviour kept (B65): `filter-input` (`aria-label="Filter pods"`), Enter → parse → apply-once or `filter-error`, Esc → clear, chips from `appliedText`, `filter-server-error`. New: placeholder (§2); `filter-ignored` notice (B53/B54); `copy-kubectl` button only when target non-null (B56); click → parse `appliedText` (`""`/unparseable → `EMPTY_FILTER`) → `toKubectl(ast, kubectlTarget)` → ok: `await copyText(command)` → `copy-kubectl-status`; builder error → status message, `copyText` NOT called (B57–B60); sort-chip Q2 tooltip (§4 S1, §6) |
| `ui/src/lib/filter/columns.ts` (stub body) | — (pure) | `COLUMN_NAMES`/`COLUMN_ALIASES` (`ns`→`namespace`), `parseDuration` (hand-written scan, ≤ 32 chars), `parseColumnTerm` (ops per column type, value ≤ 253), `matchColumn` (null cells as `""`, null age never matches, `ready` `n/n`), `columnTermLabel` (B1–B12) |
| `ui/src/lib/filter/sort.ts` (stub body) | — (pure) | `SORT_PATHS` whitelist (6 paths; restarts path → **total** restarts, approximation labelled in UI — Q2), `parseSortPath` (relaxed kubectl spellings, ≤ 256), `sortRows` (ascending, code-unit strings, numeric restarts, oldest-first age, nulls last, ties (namespace, name), never mutates) (B13–B19) |
| `ui/src/lib/filter/parse.ts` (grammar v2) | — (pure) | caps first (8192 chars / 128 tokens), typed column terms + `--sort-by` + `-o wide`, paste mode (trigger Q7, shell pre-scan Q4, ignore-by-name lists, single pod name → `metadata.name=` Q8), chips incl. sort/output; `sort`/`output`/`ignored` **absent at default** (AST-shape invariant B65); `hasServerPart` unchanged (B20–B36) |
| `ui/src/lib/filter/apply.ts` (doc header only) | — (pure) | `kind:"column"` branch already wired at `[red]` → `matchColumn`; AND composition unchanged (B12) |
| `ui/src/lib/filter/kubectl.ts` (stub body) | — (pure) | `KubectlTarget`, `shellQuote` (POSIX only — Q3), `toKubectl` (fixed order, `--context <pin>` always, scope wins, `omitted` chip labels, control-char/empty-context refusal, `ignored` never emitted) (B37–B44) |
| `ui/src/lib/filter/route.ts` (stub body) | — (pure; **not wired** to any navigation/history) | `ROUTE_PARAMS` `["ns","l","fs","sort","o","q"]`, `toRouteQuery` (`ns=*` for `-A`, `q` = local terms, `ignored` never encoded), `routeToFilter` (untrusted decode: cap 8192, duplicate params, `q` local-only, rebuilt text through `parseFilter`; never connects/navigates) (B45–B50) |
| `ui/src/lib/clipboard.ts` (stub body) | web API `navigator.clipboard.writeText` — the **only** I/O in the change, only on a copy click | `copyText(text)`: resolves on write, rejects (never throws synchronously) when unavailable/refused, never logs the text (B51) |
| `ui/src/lib/filter/regex.ts`, `ui/src/lib/api.ts`, `ui/src/lib/liveStore.ts`, `ui/src/components/PodsTable.tsx`, `ui/src/lib/shell/**`, `ui/src/lib/bindings.ts` | — | **Untouched** (tasks.md FORBIDDEN/READ-ONLY) — `compileSafeRegex`, watch adapter, reducer, virtualized table, activity model, wire types all reused as-is |

Data flow per render (extends CS-06 ui-ux §3): `liveStore.rowsOf(state)` → `PodEntry[]` → rows with `ageSecs` replaced by `liveAgeSecs(entry, now)` → `applyLocalFilter(rows, appliedAst.terms)` (text/regex/**column**) → `sortRows(…, appliedAst.sort)` → `PodsTable pods={…}`. Server-side conditions (scope/selectors — including a paste's) never touch this path; they change the subscription args through the unchanged CS-06 `serverKey`/`buildArgs` (B63/B65).

## 4. States

Coverage of the ui-shell §7 matrix + template checklist: loading = I1 · empty = S9 · populated = S1 (+ §2) · error per `IpcError` kind = I4 (catalog inherited) · parse/copy errors = S3–S7 · disconnected / context switched = I3/I6 · permission denied = I4 (403 path) · long data = I7. **New states get full frames below; inherited states cite the CS-06 ui-ux §4 frames (S1–S15) and show only the filter-row delta** — the subscription state machine (`WatchStatus`), banner, statusline, stale/dim rules are CS-06's, unchanged (B65). Exact strings per feature.md §6 (✱ fragments there are frozen). All frames show the main area; dark theme, compact density.

**S1 — populated: local column filter + sort** (the §2 main state). Frame = §2 (repeated here in brief):

```
│ Pods · namespace: checkout  ● Live · updated 3s ago           [Density] [⟳ Refresh]          │
│ [ /  restarts>3 --sort-by=.status.containerStatuses[0].restartCount_ ] [ Copy as kubectl ]   │
│  ( restarts>3 │local )  ( --sort-by=.status.containerStatuses[0].restartCount │local )       │
│ ┌────────────────────┬──────────────────────────────┬───────┬──────────┬─────┬───────┐       │
│ │ ⬤ BackOff          │ payments-6c7d8f9b-r9t2w      │ 1/2   │ 5        │ …   │ 28m   │       │
│ │ ⬤ CrashLoopBackOff │ checkout-api-7d9f8b6c4-x2k9p │ 0/1   │ 7        │ …   │ 14m   │ ← err │
│ └────────────────────┴──────────────────────────────┴───────┴──────────┴─────┴───────┘       │
│  (… = Node/IP columns, unchanged — full 7-column frame in §2)                                │
│  local only — no resubscribe (B61/B62); sort = restarts ascending, ties (namespace, name)    │
```

- **Q2 approximation tooltip (ruling Q2 — designer-defined copy, untested; feature.md §6):** when the applied sort column is `restarts` (i.e. `--sort-by=.status.containerStatuses[0].restartCount` in any relaxed spelling), the sort chip carries a `title` tooltip with exactly: `Restarts here = total across all containers — an approximation of .status.containerStatuses[0].restartCount (exact for single-container pods)`. The frozen chip **label** stays `--sort-by=<canonical path>` (B26) — the tooltip is additive and changes no `textContent`. The Restarts **column** itself is the sum over all containers (`crates/k8x-kube/src/resources.rs` `pod_row`), so the note explains why the order can differ from kubectl's first-container path on multi-container pods. Keyboard/screen-reader exposure: §6. Evidence EVD-cs-06b-1-1 must show the tooltip.
- Sort behaviour visible in the table: ascending only; `null` node/ip/age cells sort **last**; `.metadata.creationTimestamp` = oldest first (largest live age first); name/namespace/node/ip by UTF-16 code unit; restarts numeric (9 before 10); ties by (namespace, name) (B15–B19). `-o wide` adds a `( -o wide │local )` chip and changes **nothing** in the table — Node/IP are already default columns (no-op kept in the AST, ruling Q5, B25).
- Column-filter semantics the user sees (B7–B11): `restarts>3` numeric; `status:crash` case-insensitive contains, `status=running` exact; `node!=node-eu-1a-1` **includes** the node-less canary (null = `""`); `ready!=n/n` keeps not-fully-ready pods; `age<10m` tracks the live 1 s tick and `!age<10m` includes the unknown-age row.

**S2 — paste applied: server chips + ignored notice** (paste `kubectl get pods -n web -l app=api -o wide -w --context other-ctx`, Enter — B52/B63; resubscribe went through the CS-06 S4 transition, old rows kept until `resyncDone`):

```
│ Pods · namespace: web   ● Live · updated 1s ago               [Density] [⟳ Refresh]          │
│ [ /  kubectl get pods -n web -l app=api -o wide -w --context other-ctx_ ] [ Copy as kubectl ]│
│  ⓘ Ignored from pasted command: -w, --context              ← filter-ignored (role="status")  │
│  ( -n web │server )  ( -l app=api │server )  ( -o wide │local )                              │
│ ┌ …rows for ns web on the PINNED cluster prod-eu-west… ┐                                     │
│  input re-displays the RAW pasted text (not normalized — ruling Q9, B66);                    │
│  --context other-ctx was NOT honoured: subscription args clusterId = "prod-eu-west" (B63);   │
│  the notice names flags only — "other-ctx" never appears anywhere in the UI                  │
```

Notice copy is exact (B53): `Ignored from pasted command: <names joined ", ">` — names as typed, de-duplicated, input order. A typed filter shows **no** notice (B54). A paste with only local effects (e.g. `kubectl get pods -o wide`) does not resubscribe; only the `-o wide` chip appears (feature.md §4.2 flow 4). The notice persists while the applied AST has `ignored` and is rebuilt from `appliedText` on every render (Q9).

**S3 — paste with shell syntax: rejected, never truncated** (paste `kubectl get pods -A | grep Crash`, Enter — ruling Q4, B34; nothing applied, table + subscription untouched):

```
│ [ /  kubectl get pods -A | grep Crash________________________ ] [ Copy as kubectl ]          │
│  ⚠ shell syntax `|` is not supported — k8x never runs commands; paste only the               │
│    `kubectl get …` part (col 21)                          ← filter-error (role="alert")      │
│  ( chips of the previously applied filter stay — table never cleared by a typo )             │
│ ┌ …table unchanged… ┐                                                                        │
```

Message exact (design.md frozen): ``shell syntax `<char>` is not supported — k8x never runs commands; paste only the `kubectl get …` part``; rendered as `<message> (col <start+1>)` — the `|` token starts at offset 20 → col 21. Same frame for `;` `&` `<` `>` `` ` `` `$(` — the pre-scan runs before any other paste rule; the command is never executed, truncated or interpreted. Input gets `aria-invalid="true"` + `aria-describedby="filter-error"` (CS-06 frozen behaviour).

**S4 — typed column error** (Enter on `api restart>3` — B5/B22; a typo must not silently hide every row):

```
│ [ /  api restart>3___________________________________________ ] [ Copy as kubectl ]          │
│  ⚠ unknown column `restart` — valid columns: status, name, namespace, ready, restarts,       │
│    node, ip, age (col 5)                                  ← filter-error (role="alert")      │
│ ┌ …table unchanged… ┐                                                                        │
```

Error spans the whole offending token (`[4,13)` → col 5). Same frame shape for the rest of the new catalog (feature.md §6): wrong operator for the column type (`status>3`, `age:10m`, `ready>1/1`), malformed/empty/oversized values, `--sort-by` unsupported path / missing value / repeated, `-o` other value (``only `-o wide` is supported in the filter bar`` — bad value never echoed), caps (> 8192 chars / > 128 tokens), and the paste-mode errors (unknown flag **by name** — ``unsupported flag `<name>` in pasted command``, value never echoed; wrong verb/kind; > 1 pod name; invalid name). Typed `-L`/`--show-labels`/`-w` keep the CS-06 unsupported-flag error (B27). The error persists until the next `Enter` (re-parse) or `Esc` (CS-06).

**S5 — Copy as kubectl: success** (applied `-l app=web restarts>3`, pin `prod-eu-west`/`checkout`; click `copy-kubectl` — B57/B64):

```
│ [ /  -l app=web restarts>3___________________________________ ] [ Copy as kubectl ]          │
│  ✓ Copied to clipboard. Not included (local only): restarts>3                                │
│                                          ← copy-kubectl-status (role="status")               │
│  ( -l app=web │server )  ( restarts>3 │local )                                               │
│ ┌ …table unchanged — copying never resubscribes or moves focus… ┐                            │
```

Clipboard now holds exactly (B57, frozen test): `kubectl get pods --context prod-eu-west -n checkout -l app=web` — `--context <pin>` always (ruling Q3), POSIX-quoted, fixed order `kubectl get pods --context <ctx> (-n <ns> | -A) [-l …] [--field-selector …] [--sort-by=…] [-o wide]` (B40). Status copy (feature.md §6): `Copied to clipboard.` + when local conditions were omitted: ` Not included (local only): <omitted chip labels joined ", ">` (B41 — the terminal result will differ from the table; the user is told which conditions are missing).

Variant — **no filter applied** (B58; pin `kind-k8x-test` / `"*"`): input shows the placeholder, no chips; click writes `kubectl get pods --context kind-k8x-test -A` and the status is just `Copied to clipboard.`:

```
│ [ /  Filter — text · !text · /regex/ · restarts>3 · … (placeholder, §2) ] [ Copy as kubectl ]│
│  ✓ Copied to clipboard.                                  ← copy-kubectl-status               │
```

**S6 — Copy as kubectl: clipboard refused** (`navigator.clipboard.writeText` rejects or the API is missing — B51/B59; reported, never thrown; no retry loop):

```
│ [ /  -l app=web______________________________________________ ] [ Copy as kubectl ]          │
│  ✕ Copy failed — clipboard unavailable                   ← copy-kubectl-status (role=status) │
│  ( -l app=web │server )                                                                      │
│  the user can click again; nothing else changes                                              │
```

Status contains `failed` (frozen fragment); exact copy `Copy failed — clipboard unavailable` (feature.md §6). The command is never logged.

**S7 — Copy as kubectl: builder refused** (a value contains a control character — e.g. a kubeconfig-sourced context `ctx\nrm -rf ~` — or the context is empty; B43/B60; **`copyText` is NOT called**, an unsafe value never reaches the clipboard):

```
│ [ /  ______________________________________________________ ] [ Copy as kubectl ]            │
│  ✕ cannot build a kubectl command — a value contains control characters                      │
│                                          ← copy-kubectl-status (role="status")               │
│  the offending value is NEVER echoed (feature.md §6); empty-context variant:                 │
│  "cannot build a kubectl command — the activity has no pinned context"                       │
```

A newline in a value would run a second command when the user pastes into a shell — refusal is the guard (design.md §Mini threat model). The message is non-empty (frozen test) and names no value.

**S8 — no `kubectlTarget`: no copy button** (component contract, B56 — FilterBar rendered without a target):

```
│ [ /  -l app=web______________________________________________ ]   ← input row, no button     │
│  ( -l app=web │server )                                                                      │
│ ┌ …table… ┐                                                                                  │
```

In the integrated app the pods view renders only for a live activity (CS-18a; App.tsx `renderPodsView`), so `kubectlTarget` is always present there — this state is the defensive/component-level contract the frozen test pins. Everything else (input, chips, errors, notice) works without a target.

**S9 — empty after a local filter** (e.g. `status:Evicted -n other` or `restarts>99` hides every row; synced, 0 visible rows — CS-06 S13 frame, chips + notice stay):

```
│ [ /  restarts>99_____________________________________________ ] [ Copy as kubectl ]          │
│  ( restarts>99 │local )                                                                      │
│ ┌────────────────────────────────────────────────────────────────────────┐                   │
│ │ No pods                                                                │  pods-empty       │
│ │ 0 pods in namespace checkout.                                          │  (CS-05 copy)     │
│ └────────────────────────────────────────────────────────────────────────┘                   │
│  no CTA button (CS-06 S13) — the actionable path is the filter bar: Esc clears,              │
│  -n <ns> switches scope; subscription untouched by a local filter                            │
```

**Inherited states (frames cite CS-06 ui-ux §4 — not redefined; only the filter-row delta is shown):**

**I1 — loading** (ui-shell §7 `loading`; CS-06 S3/S4): skeleton renders **immediately** on a first sync (no spinner delay); a resubscribe — including one triggered by a **paste with a server part** (S2) — keeps the old rows visible with `◌ Syncing…` and swaps atomically on `resyncDone`. The filter row is fully usable during sync:

```
│ Pods · namespace: web   ◌ Syncing…                            [Density] [⟳ Refresh]          │
│ [ /  kubectl get pods -n web -l app=api -w___________________ ] [ Copy as kubectl ]          │
│  ⓘ Ignored from pasted command: -w                                                           │
│  ( -n web │server )  ( -l app=api │server )                                                  │
│ ┌ …first sync: pods-skeleton (CS-06 S3) · resubscribe: old rows kept (CS-06 S4)… ┐           │
```

**I2 — apiserver rejected a selector** (CS-06 S9; a pasted `-l`/`--field-selector` can trigger it): rows kept **dimmed** + `stale-label`, sanitized hint in `filter-server-error` (slot order §1), never a response body:

```
│ Pods · namespace: web  ✕ Failed  stale since 14:32:07         [Density] [⟳ Refresh]          │
│ [ /  kubectl get pods -n web -l app=wbe______________________ ] [ Copy as kubectl ]          │
│  ⚠ the API server rejected the label/field selector — check the syntax (same as              │
│    kubectl -l / --field-selector) and retry               ← filter-server-error (role=alert) │
│  ( -n web │server )  ( -l app=wbe │server )                                                  │
│ ┌ …rows kept, dimmed… ┐   recovery: fix + Enter · Esc · r (CS-06 S9)                         │
│  (slot order per §1: filter-server-error → filter-ignored (none here) → chips)              │
```

**I3 — reconnecting / disconnected** (CS-06 S10; ui-shell §4.2 — banner mandatory): banner `◌ Reconnecting… (retry N)` + statusline + `stale since …`, rows kept dimmed; the filter row (incl. `copy-kubectl` — a pure local operation) stays usable:

```
│ k8x  [◆ prod-eu-west ·PROD· ◌ Reconnecting… (retry 2)]   [ prod-eu-west ▾]   ← banner-pill   │
│ Pods · namespace: checkout  ◌ Reconnecting… (retry 2)  stale since 14:32:07  [Density]…      │
│ [ /  …applied filter… ] [ Copy as kubectl ]   (chips/notice/status slots as applied)         │
│ ┌ …rows kept, dimmed — never cleared while reconnecting… ┐                                   │
```

Auth/401 flips the banner to `Disconnected` + `Reconnect` exactly as CS-05/CS-06 (I4). Context switch: different-cluster subscribe clears rows immediately (CS-06 S1/S2, CS-06 B67); `kubectlTarget` follows the **new live activity's** pin — a copied command never carries a stale context (B64).

**I4 — fatal error / permission denied** (CS-06 S12; `failed` without a server-part filter): the CS-05 `error-state` frame replaces the table area; wording catalog per `IpcError` kind (`k8s`/`auth`/`config`/`notFound`/`invalid` — ipc-contract §4) inherited verbatim from CS-06/CS-05 feature §6; `Retry` resubscribes identical args. 403 = the same frame with the RBAC hint (permission-denied, view-level — banner stays connected):

```
│ [ /  …applied filter… ] [ Copy as kubectl ]   (filter row stays — narrowing may recover)     │
│ ┌────────────────────────────────────────────────────────────────────────┐                   │
│ │ ⚠ Cannot load pods                                       [ Retry ]     │  error-state      │
│ │ Kubernetes API error 403 · Forbidden                                   │  (role="alert")   │
│ │ check RBAC: your user needs `watch` on `pods`          ← hint verbatim │                   │
│ └────────────────────────────────────────────────────────────────────────┘                   │
```

**I5 — too large** (CS-06 S11; a pasted `-A` over the threshold lands here): `large-list-warning` replaces the table area, naming count + limit (2000) with narrowing hints + `Load anyway`; toolbar + filter row stay so the user can narrow directly (paste a `-n …` command or type a selector):

```
│ Pods · all namespaces                                        [Density] [⟳ Refresh]           │
│ [ /  kubectl get pods -A_____________________________________ ] [ Copy as kubectl ]          │
│  ( -A │server )                                                                              │
│ ┌ ⚠ Too many pods — this scope has 5000 pods, above the safe limit of 2000. ┐                │
│ │   Narrow it with -n <namespace>, -l <label-selector> or --field-selector … │                │
│ │                                                  [ Load anyway ]         │                │
│ └──────────────────────────────────────────────────────────────────────────┘                │
```

**I6 — stopped / no live activity** (CS-06 S14/S1): `stopped` = **no visual change whatsoever** (CS-06 B91 — exact description suffices; rows stay until the next subscribe/clear). No live pods activity → no `pods-view` at all (CS-18a) — the CS-05 S1/S2 frames apply; FilterBar's no-target contract is S8.

**I7 — long data (1000+ rows)**: **virtualization unchanged** (CS-06 S7b — `@tanstack/react-virtual`, visible window + overscan 10, < 100 DOM rows for 5 000, `aria-rowcount` announces the full count); **hard cap 50 000** unchanged (tripping it mid-watch re-renders I5 with `limit` = 50000). Local column filters/sort run over the loaded set only (ui-shell §5.3: client-side filter/sort only on fetched data) — sorting 50 000 rows is a pure in-memory copy (B19, never mutates). No pagination anywhere.

**Mock mode** (CS-06 S15): identical UI + statusbar `mock data` chip; the 10 `MOCK_PODS` fixtures back every frame above (paste resubscribes re-deliver the same fixtures; selectors ignored). **The clipboard is the real web API even in mock mode** — EVD-cs-06b-1-1 may be recorded here; EVD-cs-06b-1-2 requires the real Tauri app.

## 5. Interaction

- **Mouse:** click `filter-input` → type **or paste** → `Enter` applies (paste = type + Enter, **no special paste handler**, no Ctrl+V interception — B52). Click **`copy-kubectl`** → builds + writes + reports (S5–S7); the button is enabled whenever it is rendered (copy is a pure local operation — no busy-disable, unlike `refresh-pods`). `⟳ Refresh`, `Density`, `Load anyway`, `Retry`/`Reconnect` unchanged. Chips remain **non-interactive spans** (CS-06 OQ-1 — no per-chip removal; clearing is `Esc` or editing the input). No row click, no context menu, no column resize/hide (CS-08/CS-06b-2). No pagination.
- **Keyboard — all CS-06 bindings unchanged** (ui-shell §6.3; hardwired, IDs reserved for CS-16; **no new keybinding or command ID in this change** — design.md §App wiring):

  | Key | Command ID | when-clause realization (CS-06 frozen) | Effect |
  |---|---|---|---|
  | `/` | `table.filter` | keydown on `pods-view` **and `event.target === pods-view`** | focus `filter-input` |
  | `r` | `workbench.refresh` | same target rule | resubscribe, exactly the same args |
  | `Esc` | `table.filter.clear` | keydown on `filter-input` | clear text + error + chips + notice + copy status; if a server part was applied → resubscribe without selectors (CS-06 B85) |
  | `Enter` | — | keydown on `filter-input` | parse → apply-once or inline error (S3/S4) |
  | `Tab` / `Shift+Tab` | — | normal DOM order | reaches `copy-kubectl` (below); `Enter`/`Space` activates it (native button) |
  | `↑`/`↓`/`PageUp`/`PageDown`/`Home`/`End` | — | `pods-view` focused | scroll `pods-scroll` (unchanged) |

  Typing in the input never triggers `r`/`/` (target check — CS-06 frozen). `F5`/`Ctrl+R` deliberately unbound (webview reload).
- **Focus order:** DOM order = tab order (CS-05 page-grid rule). The new **`copy-kubectl` stop sits immediately after `filter-input`** (same row, right end); every other focus stop keeps its CS-06 position (CS-06 ui-ux §5). Focus ring = `--color-accent` token, UA outline never disabled.
- **Focus policy:** `Enter`/`Esc` keep focus in `filter-input` (chain edits); applying a filter never moves focus; clicking `copy-kubectl` keeps focus on the button — the result is announced via `role="status"` **without stealing focus**; errors announce via `role="alert"` without stealing focus (CS-06). `Load anyway` → focus to `pods-view` (CS-06 S11, unchanged).
- **Copy-status lifetime** (designer latitude, untested — §2): replaced on every click; cleared when the applied filter changes (`Enter`-apply or `Esc`); typing alone does not clear it.
- **Selection model:** none (UXR-5 keys unreachable until CS-08). **Context menu:** none. **Live updates:** row patches/resync swaps in place — no scroll reset, no focus loss (CS-06); the 1 s tick re-renders statusline + Age cells and feeds `age` filters/sorts (B11/B17).

## 6. Accessibility

- **Semantics (new):** `copy-kubectl` = real `<button type="button">` with the visible text label "Copy as kubectl" (frozen — no aria-label needed); `filter-ignored` = `role="status"` (polite — announced once when it appears); `copy-kubectl-status` = `role="status"` (polite — each click's result is announced; success/failure distinguished by **words**, not tone). **Semantics (kept frozen):** `filter-input` = `<input aria-label="Filter pods">` with `aria-invalid="true"` + `aria-describedby="filter-error"` while an error shows; `filter-error`/`filter-server-error` = `role="alert"`; chip row = `<div aria-label="Active filters">` of plain spans with literal `server`/`local` badge text; `pods-view`/`pods-table`/`live-status` (`aria-live="off"` — the 1 s tick must not flood screen readers) exactly CS-06 ui-ux §6.
- **Q2 approximation note — keyboard/screen-reader exposure (designer-defined, untested):** the `title` tooltip (§4 S1) is hover-only, so when the sort column is `restarts` the same note is **also** exposed through the chip's `aria-label` (accessible name = visible chip text + ` — ` + the note). This is additive: `textContent` is unchanged, so every frozen chip test is unaffected (feature.md §9.2 latitude; ui-shell §10 keyboard-only 100 %). No other chip gets an aria-label.
- **No colour-only status (D3):** the notice and copy status carry explicit words (`Ignored from pasted command: …`, `Copied…`, `Copy failed…`, builder message); chips keep the literal `server`/`local` badge; status chips keep colour+icon+text (CS-05); the new slots' leading glyphs (`ⓘ`/`✓`/`✕`) are decorative (`aria-hidden`) — the words carry the meaning; the existing `filter-error` rendering is unchanged (CS-06).
- **Contrast/theme:** `k8x-dark` tokens only (C1 — no hard-coded hex; new elements use the existing `border`/`bg2`/`fg`/`muted`/`err`/`info`/`accent` tokens). Light theme + theme engine → CS-07, so evidence is **dark-only** (template's light+dark pairing unattainable — §9 OQ-1, same as CS-06 OQ-3). axe-core in CI remains the programme gate (ui-shell §10).
- **Reduced motion:** no new animation — the notice/status are static text swaps; skeleton stays static (CS-05).
- **Keyboard-only:** 100 % of the new actions reachable (ui-shell §10): column filters/sort/paste via `/` → type → `Enter`; clear via `Esc`; Copy as kubectl via `Tab` → `Enter`/`Space`. No action is mouse-only (the tooltip's information is available via aria-label, above).

## 7. Untrusted content rendering

Applies ui-shell §9 verbatim (cited, not redefined) + design.md §Mini threat model. This change's surface is **untrusted text in (paste), shell-bound text out (clipboard)**:

1. **Text-only** — notice, status, chips, errors and the re-displayed `appliedText` are React-escaped text; `dangerouslySetInnerHTML` forbidden (ESLint-enforced), including `title` attributes. No new remote content; CSP unchanged.
2. **Pasted commands are DATA, never code** — caps (8192 chars / 128 tokens) checked before any processing; pure text parse, **no execution, no shell-out, no `eval`/`new Function`** (tasks.md FORBIDDEN); only verb `get` + resource pods; shell syntax (`| ; & < > \` $(`) → positioned error, never truncated or interpreted (B34); unknown flags error **by name** (B35).
3. **Credential hygiene (architect security ruling):** flag **VALUES** from pasted commands (`--token=…`, `--kubeconfig …`, `--server …`, `--context …`, `--password …`) never appear in chips, errors, the notice, route queries, the clipboard or any copy — **names only** (B32/B35/B44/B47/B53; frozen tests assert `s3cr3t` / `prod-secret-ctx` / `.kube` absence). `--context`/`--kubeconfig`/`--server` are **never honoured** — the view stays on the activity pin (UXR-1, DECISIONS #29); no file is ever read.
4. **`appliedText` persistence invariant (ruling Q9 — frozen for CS-06b-2/CS-07/CS-16):** the raw pasted text (which may contain `--token=…`) lives only in the session's React state and is re-displayed in the input (the user pasted it themselves); it is **never persisted, logged or sent anywhere**. Anything persisted or shared (named views, history, deep links, settings) must serialize via `toRouteQuery(ast)` — **never `appliedText`** — so dropped-flag values can never reach disk (B66). `ignored` is never encoded/emitted (B44/B47).
5. **Shell-bound output:** every emitted value goes through POSIX `shellQuote` (single quotes; ruling Q3 — the PowerShell variant is a CS-07 setting); the kubeconfig-sourced **context name is quoted too** (untrusted); control characters (U+0000–U+001F, U+007F) or an empty context → refuse to build, message never echoes the value (B37–B43; a newline would run a second command on paste).
6. **Route decode is untrusted** (future deep links; not wired here): cap 8192, duplicate known param → error, `q` must be local terms only, rebuilt text goes through `parseFilter` (all caps/checks); decode **never connects or navigates** (B49/B50).
7. **Clipboard:** write-only, only on a user-gesture click; **never reads** the clipboard; no Tauri plugin/capability (Zone A untouched); failures reported, never thrown; content never logged (B51).
8. **Cluster-sourced strings** (`PodRow.*`, `IpcError.message/reason/hint`) render exactly as CS-06/CS-05 (text-only, truncation with `title`, sanitized selector hint, no secrets on this surface — ipc-contract §8); bounds unchanged (name ≤ 253, selector ≤ 4096, user regex ≤ 256 via `compileSafeRegex` only; column value ≤ 253, duration ≤ 32, sort path ≤ 256 — hand-written scans build **no regex from input**).

## 8. Test & evidence mapping

Committed UI acceptance tests (vitest + Testing Library, commit `cf9cb96`; **full 64-test → B-item index in feature.md §3.1** — not duplicated here) per state; evidence IDs from design.md §Evidence plan. **Dark theme only** — light theme does not exist until CS-07 (§9 OQ-1). Kept-green CS-06 suite (287 tests, tasks.md) backs every inherited frame without modification (B65).

| State (§4) | Acceptance test(s) | Evidence |
|---|---|---|
| S1 local column filter + sort, no resubscribe | `App.kubectl.test.tsx::column filter is local: hides rows without resubscribing`, `::--sort-by reorders rows locally without resubscribing`; `FilterBar.kubectl.test.tsx::column and sort chips are local`; `columns.test.ts` (12), `sort.test.ts` (7), `parse.kubectl.test.ts` column/sort/`-o wide` tests | EVD-cs-06b-1-1 (video: `restarts>3`, `!status:Running`, `age<10m`, `ready!=n/n`, `--sort-by=.metadata.creationTimestamp`; **must show the Q2 tooltip**) |
| S1 Q2 tooltip + placeholder (designer copy, untested) | — (chip labels frozen; tooltip/placeholder not tested by design) | EVD-cs-06b-1-1 (hover the restarts sort chip; show the placeholder) |
| S2 paste applied + notice (names only) + pin honoured | `FilterBar.kubectl.test.tsx::applies a pasted kubectl command (paste = type + Enter)`, `::shows which pasted flags were ignored — names only, never values`, `::no ignored notice for a typed filter`; `App.kubectl.test.tsx::a pasted kubectl command resubscribes with its server part and notes ignored flags`; `parse.kubectl.test.ts` paste suite (trigger, ignore-by-name, pod name, verb/kind) | EVD-cs-06b-1-2 (paste `kubectl get pods -n kube-system -l k8s-app=kube-dns -o wide -w --context x` → resubscribe + notice) |
| S3 shell syntax rejected | `parse.kubectl.test.ts::shell syntax is rejected at its position, never interpreted` | EVD-cs-06b-1-2 (paste `kubectl get pods \| grep x` → inline error) |
| S4 typed/paste error catalog | `parse.kubectl.test.ts::column errors point at the token`, `::--sort-by errors…`, `::-o wide in every kubectl spelling…`, `::unknown flags error by name only…`, `::rejects input over MAX_FILTER_INPUT_LENGTH and over MAX_FILTER_TOKENS`, `::only \`get\` on pods is accepted`; `columns.test.ts::errors name the problem`; kept-green `FilterBar.test.tsx::shows a positioned syntax error under the input and does not apply` (error frame) | EVD-cs-06b-1-1 (one typed-error segment, e.g. `restart>3`) |
| S5 copy success + omitted + pinned scope | `FilterBar.kubectl.test.tsx::Copy as kubectl writes the command and reports omitted local conditions`, `::works with no filter applied (pinned scope only)`; `App.kubectl.test.tsx::Copy as kubectl uses the live activity's context and namespace`; `kubectl.test.ts` (8) | EVD-cs-06b-1-2 (**real webview clipboard** → paste into a terminal → same pod set; Windows WebView2 minimum, tasks.md DoD) |
| S6 clipboard refused | `FilterBar.kubectl.test.tsx::a refused clipboard write is reported, not thrown` | EVD-cs-06b-1-2 (optional segment) |
| S7 builder refused, clipboard untouched | `FilterBar.kubectl.test.tsx::an unsafe context never reaches the clipboard`; `kubectl.test.ts::refuses control characters and an empty context`, `::hostile values are quoted, never interpreted` | — (unit-covered; hostile-context scenario is synthetic) |
| S8 no target → no button | `FilterBar.kubectl.test.tsx::no Copy-as-kubectl button without a target` | — |
| S9 empty after local filter | kept-green `PodsTable.test.tsx::shows an empty state when there are no pods` (CS-06 S13) | PR screenshot supplement (dark) |
| I1–I5 inherited loading/selector-error/reconnecting/fatal/tooLarge | kept-green `App.live.test.tsx` (12), `FilterBar.test.tsx` (5), `liveStore.test.ts`, `PodsTable*.test.tsx` (CS-06 §8 mapping applies verbatim) | EVD-cs-06b-1-2 (paste resubscribe shows the Syncing→live transition) |
| Route codec (no UI state — not wired) | `route.test.ts` (6: order, encoding, `q`, round-trip, tolerant decode, untrusted decode) | EVD-cs-06b-1-3 (suite log) |
| Clipboard adapter (B51) | mocked `navigator.clipboard` in `FilterBar.kubectl.test.tsx` (S5–S7 rows) | EVD-cs-06b-1-2 (real web API behaviour) |
| No-persistence invariant (B66) + zone/test integrity | — (no storage/persistence code in the change) | EVD-cs-06b-1-3 (`just ui-check` + `just guard` logs — real output) |

Evidence plan (design.md §Evidence plan; docs/agent/04-evidence.md): **EVD-cs-06b-1-1** video ≤ 60 s (mock mode or kind) — column filters/sort with `local` chips and no resubscribe, plus the Q2 tooltip; **EVD-cs-06b-1-2** video ≤ 60 s **real Tauri app** — paste + notice, shell-syntax error, Copy as kubectl → terminal round-trip (clipboard verified on a real webview, Windows WebView2 minimum); **EVD-cs-06b-1-3** `just ui-check` + `just guard` green logs. All dark-only.

## 9. Out of scope / open questions

**Out of scope (implementer must not build; full list with sources in feature.md §8):** everything CS-06b-2 (ui-shell §15.6) — column resize/hide (UXR-11), namespace-subset selection (UXR-12), `-L`/`--show-labels` support (typed **or** honoured in paste — they stay unsupported/ignored), autocomplete from cache, named/pinned views, route wiring into history/deep links, header-click sort / descending order; labels envelope + namespace-subset backend (ruling Q10 — deferred, Zone B additive); **PowerShell quoting variant** for Copy as kubectl (ruling Q3 → CS-07 setting; POSIX only here); **normalization of `appliedText`** (ruling Q9 — raw text kept as-is in session state); row-menu/inspector "Copy as kubectl" variants (UXR-16 → CS-08/CS-16, ui-shell §15.4); command registry/palette/new keybindings (CS-16); any new IPC/dependency/capability, `api.ts`/`liveStore.ts`/`PodsTable.tsx`/`regex.ts`/`shell/**` edits (tasks.md FORBIDDEN); executing/shelling out/`eval`, reading the clipboard, persisting anything (CS-07/CS-16); light theme/theme engine (CS-07).

**Open questions (UI-specific — none contradicts frozen interfaces or tests; no unresolved spec conflicts, feature.md §9):**

- **OQ-1 (evidence themes).** Template §8 asks for light + dark evidence; only `k8x-dark` exists until CS-07 (ui-shell §8) — evidence is dark-only, as in CS-06 (its OQ-3).
- **OQ-2 (designer-defined, untested copy/layout).** The placeholder, the Q2 tooltip copy + placement (sort-chip `title`, plus the aria-label companion in §6), the copy-button placement (input row, right end) and the copy-status lifetime (replaced per click, cleared on applied-filter change/Esc) are designer latitude within the frozen constraints (feature.md §9.2). No frozen test covers them; EVD-cs-06b-1-1 must show the tooltip and placeholder. If the review prefers different wording/placement, only FilterBar copy/layout moves — no frozen testid/string changes.
- **OQ-3 (coverage note, not a conflict).** The route-decode rule "a value containing both quote kinds → error" (design.md §Route codec) has no dedicated test assertion; it is design-frozen and must be implemented (feature.md §9.3). The Q2 tooltip is likewise required by ruling but untested by design — hence the EVD-1 requirement.
