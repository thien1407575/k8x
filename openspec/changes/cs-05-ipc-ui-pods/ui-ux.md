# cs-05-ipc-ui-pods — UI/UX

Companion to `feature.md` (same directory; B-item numbers referenced below). Follows **`docs/vi/design/ui-shell.md` v1.0 APPROVED** and **`docs/vi/design/ipc-contract.md` v1.0 APPROVED**; visual reference `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: on conflict the approved docs win). Frozen interfaces: `design.md` + committed acceptance tests (commit `74a4363`). No IPC command, field, flag, or setting is invented here beyond those sources.

**Citation index (per ui-shell header directive + CS-05 review — cite, do not redefine):**

| Source section | Governs in this doc | Honoured at |
|---|---|---|
| ui-shell §3 (activity model) | pinning subset for the single CS-05 view; tabs out of scope → CS-18 | §1.2, §9 (UXR-1) |
| ui-shell §4 (banner + connection state machine §4.2) | banner content/states, env chip heuristic (§4.1), 403-is-view-level note | §2, §4 (all banner states) |
| ui-shell §5.3 (resource table) | frozen Pods columns, status chip rule, err-row class, compact density, no pagination | §2, §4 "populated", §5 |
| ui-shell §6.3 (keybindings) | no registry in CS-05; future defaults cited for continuity only | §5 |
| ui-shell §7 (state matrix) | mandatory state coverage — every row applicable to CS-05 has a mockup below | §4 |
| ui-shell §9 (untrusted content) | text-only rendering rules for cluster strings | §7 |
| ui-shell §13 (review conclusions) | rulings 9/10/11 (bindings rebindable from CS-16, threshold 2000 → CS-06, quickOpen `Ctrl+P` → CS-16) | §5, §9 |
| ipc-contract §5.1/§6.2 | wire types + the 5 frozen commands (data sources in §3) | §3 |
| ipc-contract §8.7 | mock-mode security rules | §4 "mock mode", §7 |

**UXR coverage required by the ui-shell header (UXR-1, 3, 10, 17, 20 — within CS-05 frozen scope; beyond-frozen parts explicitly deferred):**

| UXR | Met inside CS-05 frozen scope | Out of scope (frozen exceeded) |
|---|---|---|
| **UXR-1** — pin context+ns | The single main view is always bound to the explicit `(clusterId, namespace)` returned by `cluster_connect`/used by `resource_list_pods` (feature B11/B18); switching context re-pins and reloads through the skeleton — old rows are never silently re-labelled; banner always names the pinned context (D4) | Tabbed activity model, per-tab pins, `stale — pinned ≠ window` labels → **CS-18** (ui-shell §3, §13.3) |
| **UXR-3** — keyboard ctx switcher | ContextPicker is a native `<select>` in the titlebar: full keyboard operation (Tab focus, `Alt+↓`/`F4` open, `↑↓` move, `Enter` commit, type-ahead), current context marked, **≤2 operations** (open → select) | Fuzzy search, recents/favourites, `:ctx`, and the `workbench.switchContext` `Ctrl+Shift+K` binding (command registry exists only from CS-16 — ui-shell §6.1/§13.9); ns switcher → **CS-16/CS-06** |
| **UXR-10** — safe default on large clusters | Lists are **always scoped to `ClusterDto.defaultNamespace`** — the UI offers no all-namespaces mode; no unscoped fetch exists in CS-05 | 2000-object threshold + warning + "load more" (ui-shell §13.10), `limit/continue`, virtualization → **CS-06** |
| **UXR-17** — no account, offline | **Fully met:** first-run goes straight to the ContextPicker (ui-shell §7 `first-run`); no login, account, telemetry, or network gating anywhere; fixture mode runs the whole UI offline (B14/B26) | — (first-run packaging polish → CS-14) |
| **UXR-20** — interactive auth visible | `Connecting <ctx>…` banner sub-state (spinner + text) shown for the whole `cluster_connect` await (ui-shell §4.2) | `auth-wait` detail (browser-login/MFA message, **Cancel** button, timeout) needs cancel IPC absent from the frozen catalog → **CS-06** (ui-shell §4.2: "phần vượt frozen → CS-06") |

---

## 1. Placement

### 1.1 Where it lives in the shell

- **Titlebar** (ui-shell §2.2 — "cluster banner (pill) … P1 (banner: CS-05)"): `k8x` logo (existing scaffold, `data-testid="titlebar-logo"`), **BannerPill** (cluster banner, D4 — always visible, non-interactive except `Reconnect` when disconnected), **ContextPicker** (`ui/src/components/ContextPicker.tsx`, ui-shell §5.2 row "ContextPicker + connect — P0 — CS-05 — frozen"). No ns pill / search box / AI chip in CS-05 (→ CS-06/CS-16/P3).
- **Main area** (ui-shell §2.2 — "P1 (CS-05 mở đầu bằng PodsTable)"): toolbar line (`Pods · namespace: <ns>` + `⟳ Refresh`) over **PodsTable** (`ui/src/components/PodsTable.tsx`) — ui-shell §5.2 row "Pods table (tĩnh) — `workloads` — P0 — CS-05". Empty/loading/error states render in the same area (ui-shell §7).
- **Left sidebar / bottom panel / right sidebar:** the P0 scaffold's static sidebar placeholder stays as-is; zones/tab strips are not built here → **CS-18** (ui-shell §2.2, §13.3).
- **Statusbar:** connection line (`● <ctx> connected` / `● no cluster`), app version (existing `appInfo` binding), and — fixture mode only — a `mock data` chip (feature B26).

### 1.2 How the user gets there

Click path: launch app → titlebar ContextPicker → select context → pods table appears in main. Keyboard: `Tab` to the picker → arrow keys → `Enter` (UXR-3 row above). There is no command ID / keybinding in CS-05 (registry → CS-16); activity model subset per ui-shell §3: the view is implicitly pinned to `(clusterId, namespace)` at connect time (feature B18) — no tabs exist yet.

## 2. Mockup

### 2.1 Main state — connected + populated (dark theme `k8x-dark`, compact density)

Fixture values shown = `mock-data.ts` / demo HTML (`prod-eu-west`, ns `checkout`). Every region labelled with the component/file that renders it.

```
┌───────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLEBAR — App.tsx <header data-testid="titlebar">                                                             │
│                                                                                                                │
│  k8x    [◆ prod-eu-west ·PROD· ● connected]     [ prod-eu-west                                ▾]               │
│  logo    BannerPill — App.tsx (D4, always        ContextPicker.tsx <select data-testid="context-picker">       │
│  (testid visible; ui-shell §4.1/§4.2)            options: "Select context…" (placeholder) ·                    │
│  titlebar-  env chip: PROD = --color-prod        "kind-k8x-test (current)" · "prod-eu-west"                    │
│  logo)      accent; heuristic prod|prd|live,      (marked "(current)" = kubeconfig current-context —            │
│             else "unclassified" (§4.1)           k8x never writes it, DECISIONS #29)                           │
├───────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ SIDEBAR — App.tsx <nav>: static P0-scaffold placeholder, unchanged in CS-05 (interactive nav → CS-16/CS-18)    │
├───────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ MAIN — App.tsx <main>                                                                                          │
│                                                                                                                │
│  Pods · namespace: checkout                                                                  [⟳ Refresh]       │
│  ┌─────────────────────┬──────────────────────────────┬───────┬──────────┬──────────────┬─────────────┬───────┐ │
│  │ Status              │ Name                         │ Ready │ Restarts │ Node         │ IP          │ Age   │ │
│  ├─────────────────────┼──────────────────────────────┼───────┼──────────┼──────────────┼─────────────┼───────┤ │
│  │ ⬤ CrashLoopBackOff  │ checkout-api-7d9f8b6c4-x2k9p │ 0/1   │ 7        │ node-eu-1b-3 │ 10.244.3.21 │ 14m   │ │
│  │ ⬤ Running           │ checkout-api-6b8d7f5c9-q8f2j │ 1/1   │ 0        │ node-eu-1a-1 │ 10.244.3.18 │ 3d    │ │
│  │ ⬤ Running           │ checkout-worker-5f7c9d-ml3x8 │ 1/1   │ 0        │ node-eu-1a-2 │ 10.244.2.9  │ 3d    │ │
│  │ ⬤ Pending           │ checkout-canary-88f9d-2p4k7  │ 0/1   │ 0        │ —            │ —           │ 6m    │ │
│  │ ⬤ ContainerCreating │ payments-6c7d8f9b-xk2l4      │ 0/2   │ 0        │ node-eu-1c-1 │ 10.244.1.7  │ 41s   │ │
│  │ … 10 rows total — server order, compact ~30px rows (D1), native scroll …                                │ │
│  └─────────────────────┴──────────────────────────────┴───────┴──────────┴──────────────┴─────────────┴───────┘ │
│   PodsTable.tsx <table data-testid="pods-table"> · frozen columns (ui-shell §5.3):                              │
│   Status · Name · Ready · Restarts · Node · IP · Age — no CPU/MEM (→ CS-17), no checkbox/Actions (→ CS-06/08)   │
│   first row: <tr class="err" data-testid="pod-row-checkout-api-7d9f8b6c4-x2k9p"> (err-tone class, B21)          │
├───────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ STATUSBAR — App.tsx <footer>    ● prod-eu-west connected │ k8x 0.1.0                                           │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Status chips (D3 = colour + icon + text, tokens only — C1): `⬤ Running` (`--color-ok`), `⬤ Pending` (`--color-warn`), `⬤ ContainerCreating` (`--color-info`), `⬤ CrashLoopBackOff / BackOff / Evicted / Failed` (`--color-err` — same set as the `err` row class, feature B21), `⬤ Terminating / Completed / Unknown` and any unrecognised status (`--color-muted`). Chip text = `PodRow.status` verbatim.

### 2.2 Mock mode (fixture) — plain browser, `pnpm dev` or `VITE_K8X_MOCK=1`

Identical layout; differences marked `◂`:

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│  k8x     [◆ kind-k8x-test ·unclassified· ● connected]  [ kind-k8x-test (current)     ▾]     │
├──────────────┬──────────────────────────────────────────────────────────────────────────────┤
│ (sidebar as  │  Pods · namespace: checkout                              [⟳ Refresh]          │
│  above)      │  ┌────────────────────┬────────────────────────────┬───────┬─────┬──────────┐ │
│              │  │ ⬤ CrashLoopBackOff │ checkout-api-7d9f8b6c4-x2k9p│ 0/1  │  7  │ node-eu… │ │
│              │  │ … MOCK_PODS: exactly 10 fixture rows (feature B15), deterministic …       │ │
│              │  └────────────────────┴────────────────────────────┴───────┴─────┴──────────┘ │
├──────────────┴──────────────────────────────────────────────────────────────────────────────┤
│ STATUSBAR   ● kind-k8x-test connected │ k8x 0.1.0 │ [ mock data ]  ◂ fixture-mode chip (B26) │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
   ◂ no Tauri chrome; data from ui/src/lib/mock-data.ts — never network (ipc-contract §8.7)
```

Mock-mode states: the full §4 state set is reachable deterministically — first-run & populated directly; `empty:no-object`, error states and skeleton are exercised by the vitest acceptance tests (§8) and can be previewed in-browser by temporarily trimming/overriding fixtures in dev (no product behaviour change).

## 3. Components

| Component (file) | Props / data source (IPC per ipc-contract §6.2 → `lib/api.ts` → `bindings.ts`) | Responsibility |
|---|---|---|
| `ui/src/App.tsx` (root) | `listContexts()` → `cluster_list_contexts`; `connect(ctx?)` → `cluster_connect`; `listPods(id, ns)` → `resource_list_pods`; `disconnect(id)` → `cluster_disconnect` (adapter-level, no UI button in CS-05); `appInfo()` (existing) | Shell composition; BannerPill state machine (ui-shell §4.2 — cited); view switch first-run/loading/table/empty/error; Refresh button + 30 s auto-poll (B25); statusbar + mock chip; holds pinned `(clusterId, namespace)` state |
| `ui/src/components/ContextPicker.tsx` | props: `contexts: ContextInfo[]` (bindings type), `value: string` (connected ctx or `""`), `onChange(ctxName)`; renders `<select data-testid="context-picker">` | Titlebar context select; placeholder option `Select context…`; option label `<name>` + ` (current)` suffix for kubeconfig current-context; native keyboard semantics |
| `ui/src/components/PodsTable.tsx` | props: `pods: PodRow[]` (bindings type), `namespace?: string` (for empty-state text, B22); renders `<table data-testid="pods-table">`, rows `<tr data-testid="pod-row-<name>">`, empty `<div data-testid="pods-empty">` | Frozen 7 columns (ui-shell §5.3); StatusChip (colour+icon+text, tokens); `class="err"` on err-tone rows (B21); kubectl-style formatting (Ready `n/m`, Restarts number, Age `42s/14m/4h/3d`, `—` for null ip/node/ageSecs); name truncation with `title` |
| Error/empty/loading blocks in `App.tsx` | `IpcError` union from bindings (tag `kind`) | `data-testid="error-state"`; exact wording catalog feature §6; default branch for unknown kinds (ipc-contract §3.5); skeleton = table silhouette (ui-shell §7 `loading`) |
| `ui/src/lib/api.ts` | sole adapter for `@tauri-apps/api` (DECISIONS #14; only generated `bindings.ts` may also import it — feature B13); `isTauri()`; fixture switch `!isTauri() \|\| import.meta.env.VITE_K8X_MOCK` | Adapter: `listContexts/connect/disconnect/listPods`; in fixture mode resolves from `mock-data.ts`, never network |
| `ui/src/lib/mock-data.ts` | `MOCK_CONTEXTS: ContextInfo[]`, `MOCK_PODS: PodRow[]` — types imported from generated `bindings.ts` (no hand-written wire types — tasks.md DoD) | Demo-mirroring fixtures (feature B15): 2 contexts (`kind-k8x-test` current, `prod-eu-west`), 10 pods ns `checkout` covering demo statuses, pinned order `[0]=x2k9p CrashLoopBackOff, [1]=q8f2j Running, [2]=ml3x8 Running`; mock `connect` map: `prod-eu-west → defaultNamespace "checkout"`, current → `kind-k8x-test` |
| `ui/src/lib/bindings.ts` | generated by `just gen-types` — never hand-edited (ipc-contract §3.4) | Single source Rust→TS: 5 commands + `ContextInfo/PodRow/IpcError/ClusterDto` |

Fixture values (grounded in demo HTML + tests; null where the demo shows `—`):

| # | name | status | ready | restarts | ageSecs | ip | node |
|---|---|---|---|---|---|---|---|
| 0 | checkout-api-7d9f8b6c4-x2k9p | CrashLoopBackOff | 0/1 | 7 | 840 | 10.244.3.21 | node-eu-1b-3 |
| 1 | checkout-api-6b8d7f5c9-q8f2j | Running | 1/1 | 0 | 259200 | 10.244.3.18 | node-eu-1a-1 |
| 2 | checkout-worker-5f7c9d-ml3x8 | Running | 1/1 | 0 | 259200 | 10.244.2.9 | node-eu-1a-2 |
| 3 | checkout-canary-88f9d-2p4k7 | Pending | 0/1 | 0 | 360 | null | null |
| 4 | payments-6c7d8f9b-xk2l4 | ContainerCreating | 0/2 | 0 | 41 | 10.244.1.7 | node-eu-1c-1 |
| 5 | payments-6c7d8f9b-r9t2w | BackOff | 1/2 | 5 | 1680 | 10.244.1.12 | node-eu-1b-2 |
| 6 | cart-svc-5d4f6c88-j7n3m | Terminating | 1/1 | 0 | 172800 | 10.244.3.5 | node-eu-1a-1 |
| 7 | cart-svc-77aa91c-z5w8e | Running | 1/1 | 0 | 14400 | 10.244.3.9 | node-eu-1a-3 |
| 8 | db-migrate-28841120-s4d7f | Completed | 0/1 | 0 | 3120 | null | node-eu-1b-1 |
| 9 | search-indexer-9912-p2k9x | Evicted | 0/1 | 0 | 3600 | null | node-eu-1c-2 |

(All rows: `namespace: "checkout"`. Tests pin only rows 0–2, the 10-row count, the 8-key camelCase shape, and status variety — the remaining values are designer-specified demo mirrors.)

## 4. States

Coverage of the ui-shell §7 matrix (cited — each row applicable to CS-05 gets an ASCII mockup; rows not reachable in CS-05 are listed at the end). Banner line = BannerPill; body = App.tsx `<main>`. Exact strings per feature §6.

**S1 — first-run / NoCluster** (§7 `first-run`, §4.2 `NoCluster`; UXR-17: straight to picker, no account)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [ No cluster ]    [ Select context…                        ▾]      │
├──────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│   No cluster connected                                                   │
│   Select a kubeconfig context in the title bar to see its pods.          │
│                                                                          │
├──────────────────────────────────────────────────────────────────────────┤
│ ● no cluster │ k8x 0.1.0                                                 │
└──────────────────────────────────────────────────────────────────────────┘
```

**S2 — empty:no-context** (§7; `cluster_list_contexts` → `[]`, kubectl parity)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [ No cluster ]    [ Select context…                        ▾]      │
├──────────────────────────────────────────────────────────────────────────┤
│   No Kubernetes contexts found                                           │
│   Add a kubeconfig or set the KUBECONFIG environment variable,           │
│   then restart k8x.                                                      │
└──────────────────────────────────────────────────────────────────────────┘
```

**S3 — empty:no-kubeconfig / error:config on list** (§7 `error:config`; `IpcError{kind:"config",path,message}`)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [ No cluster ]    [ Select context…                        ▾]      │
├──────────────────────────────────────────────────────────────────────────┤
│   Cannot read kubeconfig                                                 │
│   /home/alice/.kube/config: unexpected EOF at line 42        ← verbatim  │
│   Fix the file or point KUBECONFIG at a valid kubeconfig, then restart.  │
└──────────────────────────────────────────────────────────────────────────┘
```

**S4 — Connecting** (§4.2 `Connecting`; banner spinner + text; main = skeleton per §7 `loading`; UXR-20 frozen subset — no Cancel yet, → CS-06)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [ ◌ Connecting prod-eu-west… ]  [ prod-eu-west             ▾]      │
├──────────────────────────────────────────────────────────────────────────┤
│  ┌──────────────┬────────────────────────┬───────┬─────┬──────────────┐  │
│  │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  │
│  │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  │
│  │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  │
│  └──────────────┴────────────────────────┴───────┴─────┴──────────────┘  │
│   skeleton = table silhouette (7 frozen columns × 5 rows), token colours │
└──────────────────────────────────────────────────────────────────────────┘
```

**S5 — loading (list in flight)** (§7 `loading`; connect done, `resource_list_pods` running — also the state on every Refresh/auto-poll and on context switch re-pin, B18/B25)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [◆ prod-eu-west ·PROD· ● connected]  [ prod-eu-west        ▾]      │
├──────────────────────────────────────────────────────────────────────────┤
│  Pods · namespace: checkout                          [⟳ Refresh (busy)]  │
│  ┌──────────────┬────────────────────────┬───────┬─────┬──────────────┐  │
│  │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  │
│  │ ░░░░░░░░░░░░ │ ░░░░░░░░░░░░░░░░░░░░░░ │ ░░░░░ │ ░░░ │ ░░░░░░░░░░░░ │  │
│  └──────────────┴────────────────────────┴───────┴─────┴──────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

**S6 — populated** (§7 ok; main mockup §2.1). Formatting rules: Age from `ageSecs` kubectl-style (`<60 → 42s`, `<3600 → 14m`, `<86400 → 4h`, else `3d`; `null → —`); `ip`/`node` `null → —`; `restarts > 0` rendered in `--color-err` (text always present — D3); Name in mono font, CSS end-ellipsis + `title` attribute with the full name (text-only, §7); header order exactly `Status · Name · Ready · Restarts · Node · IP · Age`:

```
│  ┌─────────────────────┬──────────────────────────────┬───────┬──────────┬──────────────┬─────────────┬───────┐
│  │ Status              │ Name                         │ Ready │ Restarts │ Node         │ IP          │ Age   │
│  ├─────────────────────┼──────────────────────────────┼───────┼──────────┼──────────────┼─────────────┼───────┤
│  │ ⬤ CrashLoopBackOff  │ checkout-api-7d9f8b6c4-x2k9p │ 0/1   │ 7        │ node-eu-1b-3 │ 10.244.3.21 │ 14m   │ ← tr.err
│  │ ⬤ Running           │ checkout-api-6b8d7f5c9-q8f2j │ 1/1   │ 0        │ node-eu-1a-1 │ 10.244.3.18 │ 3d    │
│  │ ⬤ Terminating       │ cart-svc-5d4f6c88-j7n3m      │ 1/1   │ 0        │ node-eu-1a-1 │ 10.244.3.5  │ 2d    │
│  └─────────────────────┴──────────────────────────────┴───────┴──────────┴──────────────┴─────────────┴───────┘
```

**S7 — empty:no-object** (§7; list ok, 0 rows; `data-testid="pods-empty"`; ns-switch button → CS-06)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [◆ kind-k8x-test ·unclassified· ● connected]  [ kind-k8x-test ▾]   │
├──────────────────────────────────────────────────────────────────────────┤
│  Pods · namespace: default                           [⟳ Refresh]         │
│                                                                          │
│   No pods                                                                │
│   0 pods in namespace default.                                           │
│                                                                          │
└──────────────────────────────────────────────────────────────────────────┘
```

**S8 — error:k8s on list (403 forbidden — the tested path, B23)** (§7 `error:k8s` + `forbidden`; view-level: banner stays connected — §4.2 note; hint verbatim)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [◆ prod-eu-west ·PROD· ● connected]   [ prod-eu-west       ▾]      │
├──────────────────────────────────────────────────────────────────────────┤
│  Pods · namespace: checkout                          [⟳ Refresh]         │
│  ┌────────────────────────────────────────────────────────────────────┐  │
│  │ ⚠ Cannot load pods                                    [ Retry ]    │  │ ← error-state
│  │ Kubernetes API error 403 · Forbidden                               │  │
│  │ check RBAC: your user needs `list` on `pods` — verify with         │  │ ← hint verbatim
│  │ `kubectl auth can-i list pods`                                     │  │
│  └────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

Other `kind`s reuse the same `error-state` frame with the feature §6 catalog wording: `auth` → heading `Cannot connect to <ctx>`, `Authentication failed` + message verbatim + credential next-step; `config` → `Config error` + `path: message`; `notFound` → `Cluster not connected` + message + "Select a context in the title bar to connect." (never auto-connect); `invalid` → `Invalid request` + message naming the field; unknown future `kind` → `Unexpected error` + `kind: <kind>` (renders, never crashes — ipc-contract §3.5).

**S9 — connect failed → Disconnected** (§4.2 `Connecting → Disconnected`; banner red + reason + `Reconnect`; main shows the §6 connect-error block, e.g. auth)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ k8x   [✕ Disconnected — prod-eu-west  [Reconnect]]  [ prod-eu-west ▾]    │
├──────────────────────────────────────────────────────────────────────────┤
│  ┌────────────────────────────────────────────────────────────────────┐  │
│  │ ⚠ Cannot connect to prod-eu-west                       [ Retry ]   │  │
│  │ Authentication failed                                              │  │
│  │ exec plugin returned exit code 1: token expired        ← verbatim  │  │
│  │ Refresh your kubeconfig credentials (token/exec plugin),           │  │
│  │ then try again.                                                    │  │
│  └────────────────────────────────────────────────────────────────────┘  │
├──────────────────────────────────────────────────────────────────────────┤
│ ● disconnected │ k8x 0.1.0                                               │
└──────────────────────────────────────────────────────────────────────────┘
```

**S10 — poll/refresh failure while populated:** identical frame to S8 (or S9 when connection-level): the table is replaced by the error block, auto-poll pauses, `Retry` re-issues the pinned `listPods` and resumes polling (B23/B25). The §4.2 `Reconnecting`/"stale since…" dimmed-data treatment belongs to watch-based tables → **CS-06**.

**S11 — mock mode:** §2.2 mockup (statusbar `mock data` chip; deterministic fixtures; all states above reachable per §2.2 note).

**S12 — long data (1000+ rows):** same frame as S6; the static table renders every row returned for the pinned namespace with native page scroll — **no virtualization, no pagination, no cap in CS-05** (design.md "bảng tĩnh chưa virtualize — CS-06 làm"; ui-shell §5.3: virtual scroll + `limit/continue` + 2000-object threshold → CS-06). Risk is bounded because CS-05 can only fetch one namespace (UXR-10).

§7 rows **not reachable in CS-05** (no rendering defined here): `read-only` (CS-07/CS-12), `stale — pinned ≠ window` (CS-18), `feature-off` AI (P3), `metrics-unavailable` (CS-17), `Multi-cluster` (P3), session states (CS-10/11/15).

## 5. Interaction

- **Mouse:** open ContextPicker → click option (connect + load, S4→S5→S6); `⟳ Refresh` (re-list); `Retry` in error blocks; `Reconnect` in the disconnected banner. No row click behaviour, no context menu, no drag — row selection/actions land with CS-06/CS-08 (ui-shell §6.3 UXR-5 keys need `tableFocus` + selected row; out of scope).
- **Keyboard (100 % of CS-05 actions reachable — ui-shell §10):** `Tab`/`Shift+Tab` focus order: ContextPicker → Refresh → (error visible:) Retry → (banner disconnected:) Reconnect → statusbar skipped. Native `<select>` semantics: `Alt+↓`/`F4` open, `↑↓` move, `Enter` commit, type-ahead first-letter jump; buttons: `Enter`/`Space`. Focus ring visible using `--color-accent` token (C1 — no hard-coded colours); focus is never trapped or suppressed.
- **Command IDs / keybindings:** none registered in CS-05 — the command registry + palette ship in **CS-16** (ui-shell §6.1; C2 stable IDs). For continuity only (do **not** implement here): `workbench.switchContext` `Ctrl+Shift+K`, `workbench.refresh` `r` (`tableFocus`), `workbench.quickOpen` `Ctrl+P` (ui-shell §6.3 + §13.9/§13.11 — all rebindable, IDs stable from CS-16).
- **Focus policy:** selecting a context keeps focus on the picker (no focus jump on load); error blocks announce via `role="alert"` instead of stealing focus (§6); after `Retry` succeeds, focus stays put.
- **Selection model:** none in CS-05 (single implicit view; UXR-1 pinning is per connect/list, not per row).
- **Auto-poll:** every 30 s while connected and no error state active (B25); table content swaps in place without scroll reset or focus loss.

## 6. Accessibility

- **Semantics:** ContextPicker is a real `<select aria-label="Kubernetes context">` with plain-text options; the pods table is a real `<table>` with `<thead>`/`<th scope="col">` and one `<tr>` per pod; banner pill is a `<span role="status" aria-live="polite">` (state changes announced, not shouted); error block `role="alert"` + `data-testid="error-state"`.
- **No colour-only status (D3):** every chip = colour + icon + **text** (`PodRow.status` verbatim) — tested (`PodsTable.test.tsx::"status chip carries text, not only color (D3)"`); the `err` row class is redundant emphasis on top of the textual chip, never the only signal. Screen readers read e.g. "CrashLoopBackOff" naturally.
- **Focus visible:** token-based focus ring (C1); UA outline never disabled.
- **Contrast:** `k8x-dark` tokens only (`ui/src/index.css`: fg `#d9dee7` on bg `#0d1015`, chip tones on panel backgrounds) — dark theme is the only theme in CS-05 (light theme + theme engine → CS-07, ui-shell §8); verify AA in PR screenshots. axe-core in CI is the programme-level gate (ui-shell §10) — no new eslint/style exceptions here.
- **Density:** compact rows ~30px (D1, ui-shell §5.3); the comfortable-density **toggle** is not in CS-05 frozen scope (see §9 open question OQ-2).
- **Reduced motion:** skeleton shimmer (if any) respects `prefers-reduced-motion` (ui-shell §10) — static placeholder bars are the fallback.

## 7. Untrusted content rendering

Applies ui-shell §9 verbatim (cited, not redefined) to every cluster-sourced string (`PodRow.*`, `ContextInfo.*`, `IpcError.message/reason/hint`):

1. **Text-only rendering** — JSX text nodes escape by default; `dangerouslySetInnerHTML` is forbidden (ESLint-enforced; ui-shell §9.1). This includes the `title` attribute used for truncated names (same escaped string).
2. **No remote images** — CSP `img-src 'self' data: blob:` unchanged (ui-shell §9.2; ipc-contract §1).
3. **ANSI/bidi control characters** stripped if ever present in rendered strings outside a terminal (ui-shell §9.3) — defensive for `status`/`reason` values; no terminal exists in CS-05.
4. **Secrets:** none on this surface — `ContextInfo` carries names/URLs only (feature B1); `IpcError` never carries bodies/tokens (ipc-contract §8.2); error hints are rendered verbatim **as text** (D7) and originate from k8x's own `map_kube_error` mapping.
5. **Truncation:** Name/Node/IP cells truncate with CSS ellipsis; full value available via `title` (text) — no overflow-driven layout breaks from hostile long names (≤253 chars enforced at the Rust boundary anyway — ipc-contract §8.3).
6. **Mock fixtures:** synthetic names/IPs only (demo-mirrored), never real cluster data (design.md threat model; ipc-contract §8.7).

## 8. Test & evidence mapping

Committed UI acceptance tests (vitest + Testing Library, commit `74a4363`) per state; evidence IDs from design.md §Evidence plan (`EVD-cs-05-1` video ≤90 s real app, `EVD-cs-05-2` dark screenshot, `EVD-cs-05-3` `just check`/`just ui-check`/nextest green). No new EVD IDs are minted here (04-evidence.md: IDs live in design.md); per-state supplementary screenshots may be attached to the PR. **Dark theme only** — light theme does not exist until CS-07 (ui-shell §8), so the template's "light + dark" pairing is not attainable in CS-05 (noted as OQ-3).

| State (§4) | Acceptance test(s) | Evidence |
|---|---|---|
| S1 first-run / picker on mount / titlebar | `App.test.tsx::"keeps the k8x titlebar"`, `::"loads contexts into the picker on mount"` | EVD-1 (opening frames), EVD-2 |
| S2 empty:no-context | — (real-mode path; mock fixtures always have contexts) | EVD-1 n/a; behaviour per feature B7/B17 + §7 matrix citation |
| S3 empty:no-kubeconfig (config error on list) | — | wording frozen in feature §6; manual PR screenshot supplement |
| S4 Connecting + skeleton | — (mock resolves instantly) | EVD-1 (video frame during real connect) |
| S5 loading (list) | — | EVD-1 (video frame) |
| S6 populated (+ frozen columns, chips, err row) | `App.test.tsx::"connects on context select and shows the pods table"`; `PodsTable.test.tsx::"renders kubectl-style columns and one row per pod"`, `::"status chip carries text, not only color (D3)"`, `::"flags the CrashLoopBackOff row with an err class"` | EVD-1 (main segment), EVD-2 (IP column visible — the one frozen column without a test assertion, feature B19) |
| S7 empty:no-object | `PodsTable.test.tsx::"shows an empty state when there are no pods"` | covered by test; PR screenshot supplement |
| S8 error:k8s 403 (+ hint verbatim) | `App.test.tsx::"renders the actionable hint when the api fails"` | covered by test; PR screenshot supplement |
| S8 variants auth/config/notFound/invalid/unknown-kind | — (union frozen; only k8s path test-injected) | wording catalog feature §6 (B23); console demo of `invalid` inside EVD-1 (feature §4.4) |
| S9 Disconnected banner + Reconnect | — | EVD-1 (console `clusterDisconnect` segment, feature §4.4) |
| S11 mock mode (adapter + fixtures) | `api.test.ts` — all 6 tests (jsdom = fixture mode); DoD "mock mode chạy được bằng pnpm dev thuần" | EVD-3 (ui-check green) + PR screenshot supplement (`mock data` chip) |
| S12 long data | — | out of scope → CS-06 (no cap/virtualization in CS-05) |
| Wire shapes behind all UI data | `wire.rs` — all 5 tests | EVD-3 (nextest green) |
| Refresh + 30 s auto-poll | — | EVD-1 (refresh click, feature B25) |

## 9. Out of scope / open questions

**Out of scope (frozen exceeded — implementer must not build; full list with sources in feature.md §8):** watch/live table, virtualization, filter bar, `limit/continue`, all-namespaces + `Namespace` column, threshold/"load more" → **CS-06**; `auth-wait` Cancel/timeout → **CS-06**; banner server version → **CS-06** (additive per ipc-contract §3); ns switcher → **CS-06/CS-16**; column resize/hide → **CS-06**, persistence → **CS-07**; density toggle persistence → **CS-07**; light theme/theme engine → **CS-07**; row selection/actions/inspector + single-letter keys → **CS-08** (registry **CS-16**); CPU/MEM metrics columns → **CS-17** (declarations CS-08); palette/registry/all keybindings (`Ctrl+Shift+K`, `Ctrl+P`, `?`) → **CS-16**; tabs/activity model/stale labels → **CS-18**; multi-window/fleet → P2+.

**Open questions (for Claude review — none contradicts frozen interfaces or tests):**

- **OQ-1** (= feature.md §9 Q1, blocking there): EVD-1 script says "kube-system pods" while the frozen UI lists only `ClusterDto.defaultNamespace` (fresh kind context → `default`, 0 pods). Capture-script resolution needed (options listed in feature.md §9); no UI/spec impact.
- **OQ-2** (minor): D1/ui-shell §5.3 say "mọi bảng có density toggle", but the CS-05 frozen scope (design.md/tasks.md/tests) contains no toggle. This doc specifies compact-only (~30px rows); the toggle is proposed to land with the CS-06 toolbar (non-persistent) and CS-07 (persisted setting). Reviewer to confirm; not implemented in CS-05 either way.
- **OQ-3** (note): ui-ux template §8 asks for light+dark evidence; only `k8x-dark` exists in CS-05 (ui-shell §8 — theme engine CS-07), so evidence is dark-only.
