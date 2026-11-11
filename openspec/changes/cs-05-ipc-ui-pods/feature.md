# cs-05-ipc-ui-pods — Feature description

- Surfaces: **UI** (Tauri desktop app + its IPC surface). No `k8x` CLI behaviour changes in this change.
- Depends on: **CS-01** (kubeconfig `ContextInfo` — `crates/k8x-kube/src/kubeconfig/mod.rs`), **CS-02** (connect + `PodRow` list — `crates/k8x-kube/src/{client,resources}.rs`), P0 scaffold (`app_info` command + `app-ready` event — `ui/src/lib/bindings.ts`).
- Source of truth:
  - `openspec/changes/cs-05-ipc-ui-pods/proposal.md`, `design.md` (**frozen interfaces**), `tasks.md`. No `specs/` directory exists for this change.
  - `docs/vi/design/ipc-contract.md` **v1.0 APPROVED** — §2 (naming), §3 (versioning), §4 (casing), §5.1 (type catalog), §6.2 (frozen CS-05 command catalog), §8 (security rules), §11 (review rulings).
  - `docs/vi/design/ui-shell.md` **v1.0 APPROVED** — §3 (activity model), §4 (banner + connection state machine), §5.3 (resource table), §6.3 (keybindings), §7 (state matrix), §9 (untrusted content), §13 (review conclusions). Per-change UI details: `ui-ux.md` (same directory).
  - Committed acceptance tests — commit `74a4363` `test(cs-05): wire + UI acceptance tests and stubs [red]`:
    `crates/k8x-core/tests/wire.rs` (5 tests), `ui/src/lib/api.test.ts` (6), `ui/src/components/PodsTable.test.tsx` (4), `ui/src/App.test.tsx` (4). **19 tests total; the frozen interfaces in `design.md` and these tests are immutable — this doc contradicts neither.**
  - Visual reference: `docs/vi/design/k8x-ui-demo.html` (draft only — where it conflicts, ui-shell.md + DECISIONS/PRINCIPLES win, ui-shell §1).

## 1. Goal

After this change the user runs a real desktop app that reads their kubeconfig, lists contexts in a titlebar picker, connects to the selected cluster, and shows a kubectl-style **pods table** (frozen columns `Status · Name · Ready · Restarts · Node · IP · Age`, ui-shell §5.3) for the connection's default namespace — with loading/empty/error states, actionable error hints, a manual refresh + 30 s auto-poll, and a **fixture (mock) mode** that runs the identical UI in a plain browser without Tauri or any cluster. All wire types have a single Rust source exported to TS via tauri-specta (`just gen-types`).

## 2. Users & entry points

- **Who:** cluster operators / developers using the k8x desktop app; downstream UI developers and (later) Playwright/Storybook via mock mode (design.md §TypeScript, tasks.md DoD).
- **UI entry points:**
  - Launch app → titlebar **ContextPicker** (`ui/src/components/ContextPicker.tsx`, native `<select>`, `data-testid="context-picker"`) → pick a context → connect → **PodsTable** (`ui/src/components/PodsTable.tsx`, `data-testid="pods-table"`) in the main area.
  - **Refresh** button above the table (re-run list; auto-poll every 30 s — design.md; real watch → CS-06).
  - First-run lands directly on the ContextPicker — no login, no account, no telemetry gating (UXR-17, ui-shell §1/§7 row `first-run`).
- **IPC entry points (frozen — design.md, ipc-contract §6.2; snake_case invoke names, TS bindings `commands.<camelCase>`):**
  `cluster_list_contexts`, `cluster_connect {context?}`, `cluster_disconnect {clusterId}`, `cluster_list`, `resource_list_pods {clusterId, namespace?, labelSelector?}`.
- **Dev entry points:** `pnpm dev` (plain browser → fixture mode because `!isTauri()`); `VITE_K8X_MOCK=1` forces fixture mode even inside Tauri (design.md); real cluster: `KUBECONFIG=.tmp/kubeconfig cargo run -p k8x-app` against the kind fixture cluster (`just kind-up`) — tasks.md §Verification. **Only the `./.tmp/kubeconfig` fixture cluster may be used** (docs/agent/00-rules.md).

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item (§3.1 index); every B-item maps to a test or an evidence item (`EVD-cs-05-1/2/3` — design.md §Evidence plan).

### Wire contract (Rust = single source)

- **B1.** Given the workspace builds, when `ContextInfo` is serialized/exported, then the wire shape is exactly the camelCase keys `{name, current, cluster, server, namespace, user}` with `current: boolean`; it never carries tokens/client-keys/CA (only names/URLs — `kubeconfig/mod.rs` "the ONLY shape that leaves this module"; ipc-contract §5.1/§8.1). → test: `wire.rs::context_info_specta_shape`
- **B2.** Given a pod list, when `PodRow` crosses IPC, then all fields are camelCase (`ageSecs`, never `age_secs`); shape frozen: `{name, namespace, ready:"n/m", status, restarts:u32, ageSecs?:i64, ip?:string, node?:string}` (ipc-contract §5.1; additive `uid/resourceVersion/createdAt` only in CS-06). `i64` exports to TS as `number | null` via specta override — BigInt forbidden (ipc-contract §11 note). → test: `wire.rs::pod_row_wire_shape_is_camel_case`
- **B3.** Given an `IpcError`, when serialized, then it is a tagged union `{"kind": <camelCase>, …}` with the 5 frozen variants `auth{message} · config{path,message} · k8s{code:u16, reason, hint} · notFound{message} · invalid{message}` (design.md frozen; ipc-contract §4/§5.1). → test: `wire.rs::ipc_error_serializes_tagged`
- **B4.** Given a `K8xError`, when converted via `From<K8xError> for IpcError`, then the mapping is 1-1 per taxonomy: `K8s{code,reason,hint}→k8s` (numeric code via `K8sErrorCode::as_u16` — 401/403/404/409/410/429/500/0, `crates/k8x-core/src/error.rs`), `Auth→auth`, `Config→config`, `IpcValidation→invalid`, and `PolicyDenied→invalid` until a `policyDenied` variant exists (ipc-contract §11 ruling 2). → test: `wire.rs::ipc_error_maps_k8x_error_taxonomy`
- **B5.** Given Windows + tauri#14580 (`k8x-app` has `autotests = false`), when wire tests run, then they live in `crates/k8x-core/tests/wire.rs` and the test exe can link `k8x_app_lib` (probe). → test: `wire.rs::probe_link_k8x_app`
- **B6.** Given `just gen-types` ran, when the app builds, then `ui/src/lib/bindings.ts` is regenerated (never hand-edited) and committed; `git diff --exit-code` proves no drift; no hand-written TS types for IPC payloads (tasks.md DoD; ipc-contract §3.4). → test: none (CI/verification step) → evidence: **EVD-cs-05-3**

### IPC commands (behaviour at the Rust boundary — design.md, ipc-contract §6.2/§8.3)

- **B7.** `cluster_list_contexts()` → `Vec<ContextInfo>` from the merged kubeconfig. No kubeconfig found → **empty list** (kubectl parity — `kubeconfig/mod.rs`). File exists but unreadable/unparseable → `IpcError::Config{path,message}`. → test: adapter shape in mock mode `api.test.ts::"listContexts returns fixture contexts with one marked current"`; real command: manual **EVD-cs-05-1** (picker fills on launch)
- **B8.** `cluster_connect(context?)` → `ClusterDto{id, contextName, defaultNamespace}` where `id` = context name (wire `string` — ipc-contract §4). `None` = kubeconfig current-context; `Some(ctx)` = that context. `defaultNamespace` = context namespace, fallback `"default"` (`crates/k8x-kube/src/client.rs`). Unknown/unreachable context or bad credentials → `IpcError::Auth` with actionable message (`client.rs::connect` docs). The connection is stored in `AppState.connections` keyed by context name (design.md frozen). → test: `api.test.ts::"connect resolves a ClusterDto for a fixture context"` + `"connect without a context picks the current one"` (mock); real: **EVD-cs-05-1**
- **B9.** `cluster_disconnect(clusterId)` → `()`; removes the connection from `AppState`. Unknown id → `IpcError::NotFound`. → test: `api.test.ts::"disconnect resolves in mock mode"` (mock); real: manual **EVD-cs-05-1** (devtools-console step, see §4.4)
- **B10.** `cluster_list()` → `Vec<ClusterDto>` of live connections; **infallible** (no `Result` — design.md frozen). Not consumed by CS-05 UI (adapter exports only `listContexts/connect/disconnect/listPods` — design.md §TypeScript); it exists for later changes and is proven via console. → test: none → evidence: manual **EVD-cs-05-1** (devtools-console step, §4.4)
- **B11.** `resource_list_pods(clusterId, namespace?, labelSelector?)` → `Vec<PodRow>` listed through the **pinned** connection: `namespace: None` → `ClusterDto.defaultNamespace` (never all-namespaces by default — UXR-10, ui-shell §5.1); `labelSelector` pushed down to the API server (`resources.rs::list_pod_rows`). Empty `clusterId` → `IpcError::Invalid` naming the field; `clusterId` not in `AppState` → `IpcError::NotFound`, **never auto-connect** (design.md threat model). → test: `api.test.ts::"listPods returns PodRow fixtures in the camelCase wire shape"` (mock); real: **EVD-cs-05-1**
- **B12.** All IPC args are untrusted and validated at the Rust boundary: required non-empty strings, context/namespace/name ≤ 253 chars, label selector ≤ 4 KB, empty required field → `invalid` naming the field (ipc-contract §8.3; design.md "validate input tại đây"). No domain logic in commands — validate + delegate to `k8x-kube` only (ARCHITECTURE §5.1 via design.md). → test: none automated (`k8x-app` has no test targets) → evidence: manual **EVD-cs-05-1** (console step: `resourceListPods({clusterId:""})` → `invalid` rendered, §4.4)

### UI adapter + mock mode (`ui/src/lib/`)

- **B13.** `ui/src/lib/api.ts` is the **sole adapter** for the Tauri API (DECISIONS #14; ipc-contract §2 "cấm import `@tauri-apps/api` ngoài `ui/src/lib/api.ts`"): no hand-written module other than `api.ts` imports `@tauri-apps/api` — the generated `bindings.ts` is the only other importer (generated artifact, never hand-edited, consumed through the adapter). Components/`App.tsx` import only `lib/api.ts`. It exports `isTauri()`, `listContexts()`, `connect(ctx?)`, `disconnect(id)`, `listPods(clusterId, ns?, sel?)`, typed from generated `bindings.ts` (no hand-written wire types — tasks.md DoD). → test: `api.test.ts::"detects a non-Tauri environment"`
- **B14.** Fixture (mock) mode is active when `!isTauri() || import.meta.env.VITE_K8X_MOCK` (design.md frozen). In fixture mode every call resolves from `mock-data.ts` — **no network, no Tauri internals, no real secrets** (design.md threat model; ipc-contract §8.7). → test: all of `api.test.ts` (runs in jsdom = fixture mode)
- **B15.** Fixtures mirror the demo HTML (`docs/vi/design/k8x-ui-demo.html` Workloads screen; design.md "fixture giống demo HTML"): `MOCK_CONTEXTS` ≥ 2 entries — `kind-k8x-test` (`current: true`) and `prod-eu-west` — each a full `ContextInfo` shape; `MOCK_PODS` exactly **10 rows** in namespace `checkout`, each with exactly the 8 camelCase `PodRow` keys (`ageSecs/ip/name/namespace/node/ready/restarts/status` — optional fields present, may be `null`), statuses covering the demo set (`Running`, `CrashLoopBackOff`, `Pending`, `ContainerCreating`, `BackOff`, `Terminating`, `Completed`, `Evicted`), order pinned: `[0] checkout-api-7d9f8b6c4-x2k9p` (CrashLoopBackOff, ready `0/1`), `[1] checkout-api-6b8d7f5c9-q8f2j` (Running), `[2] checkout-worker-5f7c9d-ml3x8` (Running). Mock `connect("prod-eu-west")` → `{id:"prod-eu-west", contextName:"prod-eu-west", defaultNamespace:"checkout"}`; `connect()` → current (`kind-k8x-test`); `disconnect` resolves `undefined`. → tests: `api.test.ts` (all 6) + `PodsTable.test.tsx` (consumes `MOCK_PODS`)

### UI shell + pods view (`ui/src/App.tsx`, `ui/src/components/`)

- **B16.** The titlebar always shows the `k8x` logo (`data-testid="titlebar-logo"`) and an always-visible cluster banner pill (D4 — cannot be hidden; ui-shell §4.1): `No cluster` → `Connecting <ctx>…` → `<ctx> · <env chip> · connected` → `Disconnected` (+ reason + `Reconnect`), following the ui-shell §4.2 state machine (cited, not redefined). Env chip = fail-safe client-side heuristic on context name (`prod|prd|live` → red `PROD` accent, token `--color-prod`; otherwise `unclassified`) — the `cluster.profiles.*` setting arrives in CS-07. Banner server version (`vX.Y.Z`, ui-shell §4.2) has no frozen data source in `ClusterDto` → **out of scope → CS-06** (additive per ipc-contract §3). → test: `App.test.tsx::"keeps the k8x titlebar"`; banner visuals: **EVD-cs-05-2**
- **B17.** On mount the app calls `listContexts()` and fills the ContextPicker; the kubeconfig current-context is marked in its option label; a placeholder option (`Select context…`) is selected while no cluster is connected. First-run goes **straight to the ContextPicker** — no login/account/telemetry anywhere (UXR-17 — fully met in frozen scope; ui-shell §1, §7 `first-run`). → test: `App.test.tsx::"loads contexts into the picker on mount"`
- **B18.** Selecting a context runs `connect(ctx)` → `listPods(dto.id, dto.defaultNamespace)` → renders the pods table (main flow §4.1). The view is always bound to the **explicitly pinned** `(clusterId, namespace)` pair of the last successful connect+list (UXR-1 frozen subset: single implicit view, no tabs; switching context re-pins and reloads through the loading skeleton — old rows are never silently re-labelled as another cluster's data). Full activity model (tabs, per-tab pins, `stale` labels) → **CS-18** (ui-shell §3, §13.3). → test: `App.test.tsx::"connects on context select and shows the pods table"`
- **B19.** PodsTable renders exactly the frozen columns **`Status · Name · Ready · Restarts · Node · IP · Age`** in that order (ui-shell §5.3 "chốt tường minh theo PodRow frozen"; review-frozen for CS-05 — **no CPU/MEM** (→ CS-17), **no checkbox/Actions columns** (row selection/actions → CS-06/CS-08), **no `Namespace` column** (appears only with all-namespaces mode → CS-06)). design.md's phrase "cột như demo màn Workloads" is a *visual-style* reference; the demo's extra columns are superseded by ui-shell §5.3 (ui-shell §1: doc wins over demo). Rows render in server order — no client sort in CS-05 (`--sort-by` → CS-06). → test: `PodsTable.test.tsx::"renders kubectl-style columns and one row per pod"` (asserts 6 of 7 headers); `IP` column: no test → evidence **EVD-cs-05-2**
- **B20.** Status is rendered as a chip = **colour + icon + text** using design tokens only (D3/C1 — no hex in components; tokens `--color-ok/warn/err/info/muted` in `ui/src/index.css`); the chip text is the `PodRow.status` string verbatim. → test: `PodsTable.test.tsx::"status chip carries text, not only color (D3)"`
- **B21.** Rows whose status maps to the error tone (`CrashLoopBackOff`, `BackOff`, `Evicted`, `Failed`) carry a row class containing `err` (design.md; ui-shell §5.3 "row lỗi … có class lỗi"). → test: `PodsTable.test.tsx::"flags the CrashLoopBackOff row with an err class"` (`data-testid="pod-row-<name>"`)
- **B22.** Given `pods=[]`, when the table renders, then an empty state appears (`data-testid="pods-empty"`): heading `No pods`, body `0 pods in namespace <ns>.` (ui-shell §7 `empty:no-object`; ns comes from an optional `namespace` prop the App passes from `ClusterDto.defaultNamespace`). The "change namespace / all-namespaces" button of ui-shell §7 requires the ns switcher → **out of scope → CS-06** (ui-shell §5.1/§6.3: `resource_list_pods` frozen takes a single ns; `workbench.switchNamespace` → CS-06/16). → test: `PodsTable.test.tsx::"shows an empty state when there are no pods"`
- **B23.** Given an IPC call rejects with an `IpcError`, when the error state renders (`data-testid="error-state"`), then it shows the exact wording catalog (§6): `kind:"k8s"` renders code + reason + the `hint` **verbatim** (D7; design.md "hiển thị IpcError.hint/message nguyên văn") — e.g. a 403 shows `403` and `check RBAC…`; other kinds per §6; an unknown future `kind` hits a default branch and still renders without crashing (ipc-contract §3.5 rule 5). Never the generic "Error occurred" (tasks.md DoD). A `Retry` button re-issues the failed call with the same pinned args. → test: `App.test.tsx::"renders the actionable hint when the api fails"` (k8s/403 path); other kinds: exact strings in §6, visual: **EVD-cs-05-2** supplement (see ui-ux.md §8)
- **B24.** While `connect`/`listPods` are in flight the main area shows a **content-shaped skeleton** (table silhouette), not a full-screen spinner (ui-shell §7 `loading`), and the banner shows `Connecting <ctx>…` during connect (ui-shell §4.2). → test: none (mock resolves immediately) → evidence: **EVD-cs-05-1** (video frame)
- **B25.** A **Refresh** button above the table re-runs `listPods` with the pinned args; while connected, the table **auto-polls every 30 s** (design.md frozen — real watch/`watch-batch` events → CS-06). Polling pauses in the error state and resumes after a successful `Retry`. The "updated Xs ago" freshness indicator → **CS-06** (UXR-19, ui-shell §5.3). → test: none → evidence: **EVD-cs-05-1** (refresh click)
- **B26.** In fixture mode the statusbar shows a `mock data` chip so fixture data is never mistaken for a real cluster (D4 "always know where you are"; design.md threat model "Mock mode dev-only"). Mock mode runs with plain `pnpm dev` (tasks.md DoD). → test: `api.test.ts` proves fixture-mode resolution (jsdom, no network); chip visual: **EVD-cs-05-3** (ui-check green = fixture mode exercised) + PR screenshot supplement

### 3.1 Acceptance-test → B-item index (all 19 committed tests, commit `74a4363`)

| # | Test (file::name) | B-item(s) |
|---|---|---|
| 1 | `wire.rs::probe_link_k8x_app` | B5 |
| 2 | `wire.rs::context_info_specta_shape` | B1 |
| 3 | `wire.rs::pod_row_wire_shape_is_camel_case` | B2 |
| 4 | `wire.rs::ipc_error_serializes_tagged` | B3 |
| 5 | `wire.rs::ipc_error_maps_k8x_error_taxonomy` | B4 |
| 6 | `api.test.ts::detects a non-Tauri environment` | B13, B14 |
| 7 | `api.test.ts::listContexts returns fixture contexts with one marked current` | B7, B14, B15 |
| 8 | `api.test.ts::listPods returns PodRow fixtures in the camelCase wire shape` | B2, B11, B14, B15 |
| 9 | `api.test.ts::connect resolves a ClusterDto for a fixture context` | B8, B15 |
| 10 | `api.test.ts::connect without a context picks the current one` | B8, B15 |
| 11 | `api.test.ts::disconnect resolves in mock mode` | B9, B15 |
| 12 | `PodsTable.test.tsx::renders kubectl-style columns and one row per pod` | B15, B19 |
| 13 | `PodsTable.test.tsx::status chip carries text, not only color (D3)` | B20 |
| 14 | `PodsTable.test.tsx::flags the CrashLoopBackOff row with an err class` | B21 |
| 15 | `PodsTable.test.tsx::shows an empty state when there are no pods` | B22 |
| 16 | `App.test.tsx::keeps the k8x titlebar` | B16 |
| 17 | `App.test.tsx::loads contexts into the picker on mount` | B17 |
| 18 | `App.test.tsx::connects on context select and shows the pods table` | B18, B19 |
| 19 | `App.test.tsx::renders the actionable hint when the api fails` | B23 |

B-items without an automated test (B6, B7-real, B9-real, B10, B11-console, B12, B19-IP-column, B24, B25, B26) map to evidence `EVD-cs-05-1/2/3` as annotated above (capture script in §4.4 and ui-ux.md §8).

## 4. Flows

### 4.1 Main flow (happy path)

```mermaid
sequenceDiagram
  participant U as User
  participant App as App.tsx
  participant API as lib/api.ts (adapter, B13)
  participant CMD as k8x-app commands.rs
  participant K as k8x-kube → K8s API

  U->>App: launch app
  App->>API: listContexts()
  API->>CMD: cluster_list_contexts
  CMD->>K: read merged kubeconfig (CS-01)
  K-->>App: ContextInfo[] → ContextPicker filled, banner "No cluster"
  U->>App: select "prod-eu-west" in ContextPicker
  App->>API: connect("prod-eu-west")  · banner "Connecting prod-eu-west…" · main = skeleton (B24)
  API->>CMD: cluster_connect {context}
  CMD->>K: build Client (CS-02)
  K-->>App: ClusterDto {id, contextName, defaultNamespace:"checkout"}
  App->>API: listPods("prod-eu-west", "checkout")
  API->>CMD: resource_list_pods {clusterId, namespace}
  CMD->>K: LIST pods (ns pinned, selector push-down)
  K-->>App: PodRow[] → PodsTable rendered · banner "prod-eu-west · PROD · connected"
  loop auto-poll every 30 s (B25) or Refresh click
    App->>API: listPods(same pinned args)
  end
```

### 4.2 Alternative flows

1. **Connect fails (auth/config):** `cluster_connect` rejects → banner `Disconnected` + reason (ui-shell §4.2 `Connecting → Disconnected`), main area shows the §6 connect-error wording with `Retry` (= re-issue `cluster_connect` for the same context) or re-pick another context.
2. **List fails (e.g. 403):** view-level error — banner stays `connected` (403 is *not* a banner state — ui-shell §4.2 note, §7 `forbidden`); main area = `error-state` with code + reason + hint verbatim + `Retry`; auto-poll paused until `Retry` succeeds (B23/B25).
3. **`notFound` (cluster_id not connected):** can only occur from a stale/manual call (UI always connects first); render §6 `notFound` wording; the app **never auto-connects** (design.md threat model); action = pick a context.
4. **No kubeconfig / 0 contexts:** `listContexts()` → `[]` → picker has only the placeholder; main = `empty:no-context` wording (§6; ui-shell §7). Unreadable kubeconfig → `error:config` (`empty:no-kubeconfig` row).
5. **Switch context:** pick another option → flow 4.1 from `connect` (old table replaced by skeleton — B18); the previous connection stays in `AppState.connections` (keyed map — design.md); no kubeconfig is ever written, `current-context` never changes (DECISIONS #29; ui-shell §4.1).
6. **Cancel / Ctrl+C:** no cancellable long-running UI operation exists in CS-05 (single LIST calls; `auth-wait` Cancel button → CS-06, UXR-20). Closing the window exits the app (ui-shell §6.4 — no sessions exist yet); `AppState` is in-memory and dropped.
7. **Reconnect:** from banner `Disconnected`, `Reconnect` re-issues `cluster_connect(lastContext)`; on success the main flow resumes from `listPods`.
8. **Retry after error:** `Retry` re-issues exactly the failed call with the same pinned args (B23).

### 4.3 Fixture (mock) flow

Identical UI flow, but `api.ts` resolves from `MOCK_CONTEXTS`/`MOCK_PODS` (B14/B15): launch (`pnpm dev` in a browser, or `VITE_K8X_MOCK=1`) → picker shows `kind-k8x-test (current)` + `prod-eu-west` → select `prod-eu-west` → 10 fixture pods (ns `checkout`) → statusbar shows the `mock data` chip (B26). No network is ever touched.

### 4.4 Evidence capture script (manual, real app — EVD-cs-05-1 video ≤ 90 s)

Prerequisite: `just kind-up` (fixture kubeconfig `./.tmp/kubeconfig` only). Because the frozen UI lists **`ClusterDto.defaultNamespace`** and a fresh kind context defaults to ns `default` (0 pods), the capture must make pods visible in the default namespace — see §9 question Q1 (design.md EVD-1 wording says "kube-system"). Steps: open app → ContextPicker shows `kind-k8x-test` → select it → banner `Connecting…` → pods table → click Refresh → webview devtools console: `commands.clusterList()` (shows 1 live connection), `commands.resourceListPods({clusterId:"", …})` (renders `invalid` naming the field — B12), `commands.clusterDisconnect({clusterId:"kind-k8x-test"})` then `clusterList()` (empty — B9/B10) → table error/empty consequence visible. EVD-cs-05-2: dark-theme screenshot of the populated state (real app); empty/error/skeleton states are asserted by the committed vitest tests and may be attached as supplementary PR screenshots (no new EVD IDs — 04-evidence.md: IDs live in design.md).

## 5. States & data

UI render per state: wireframes in `ui-ux.md` §4 (citing ui-shell §7 matrix + §4.2 state machine — not redefined here). "IPC error" = the `IpcError` shape crossing the boundary; exit codes do not apply (UI surface, no CLI).

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| first-run / NoCluster | app launched, contexts loaded, nothing connected | banner `No cluster`; picker with placeholder; main: "Select a kubeconfig context…" (ui-shell §7 `first-run` — straight to picker, no account) | — |
| empty:no-context | `cluster_list_contexts` → `[]` | main: `No Kubernetes contexts found` + next step (§6) | — (empty list, kubectl parity) |
| empty:no-kubeconfig | kubeconfig unreadable | main: `Cannot read kubeconfig` + `path: message` verbatim + fix step | `{kind:"config", path, message}` |
| Connecting | `cluster_connect` in flight | banner `Connecting <ctx>…`; main = skeleton | — |
| loading (list) | `resource_list_pods` in flight | banner connected; main = table skeleton | — |
| ok / populated | list succeeded, ≥1 row | pods table, frozen 7 columns; banner `<ctx> · <env> · connected` | — |
| empty:no-object | list succeeded, 0 rows | `No pods` / `0 pods in namespace <ns>.` | — |
| error:k8s (incl. 403 forbidden) | LIST/connect rejected by API | `Cannot load pods` + `Kubernetes API error <code> · <reason>` + hint verbatim + Retry; banner unchanged (view-level) | `{kind:"k8s", code, reason, hint}` |
| error:auth | connect/list auth failure | `Cannot connect to <ctx>` / `Authentication failed` + message verbatim + next step; banner `Disconnected` + Reconnect | `{kind:"auth", message}` |
| error:config | config file problem | `Config error` + `path: message` verbatim | `{kind:"config", path, message}` |
| error:notFound | stale `clusterId` | `Cluster not connected` + message + "pick a context" — never auto-connect | `{kind:"notFound", message}` |
| error:invalid | boundary validation fail | `Invalid request` + message naming the field | `{kind:"invalid", message}` |
| error:unknown kind | future Rust variant (defensive) | `Unexpected error` + `kind: <kind>` (+ `message` if present) — renders, never crashes (ipc-contract §3.5) | new variant |
| Disconnected | connect failed / poll failed with connection-level error | banner red `Disconnected` + reason + `Reconnect`; main = error view | per cause |
| mock mode | `!isTauri() \|\| VITE_K8X_MOCK` | identical UI + statusbar chip `mock data`; fixture contexts/pods | — (fixtures only) |

Data notes: table data = `PodRow[]` snapshot (static; no watch). `ageSecs` formatted kubectl-style (`42s/14m/4h/3d`; `null` → `—`); `ip`/`node` `null` → `—` (ui-ux.md §4 "populated"). Long data: static non-virtualized table (design.md — virtualization + `limit/continue` + 2000-object threshold → CS-06; default-namespace scoping keeps CS-05 lists bounded — UXR-10).

## 6. Errors & messages

Mapping `K8xError` → `IpcError` (B4) → exact English UI wording. Rule: render `IpcError` `message`/`hint`/`path`/`reason` **verbatim** as text (D7; design.md); prefix/suffix chrome per template *what broke + why + next step*. Never echo secrets, tokens, request bodies, or raw apiserver bodies (ipc-contract §8.1/§8.2; `IpcError` carries none by construction — B3/B4).

| IpcError | Surface | Heading | Body (exact) | Action |
|---|---|---|---|---|
| `k8s` | pods load | `Cannot load pods` | `Kubernetes API error <code> · <reason>` + newline + `<hint>` verbatim (e.g. `check RBAC: your user needs \`list\` on \`pods\` — verify with \`kubectl auth can-i list pods\``) | `Retry` |
| `k8s` | connect | `Cannot connect to <ctx>` | same body | `Retry` (banner `Disconnected`) |
| `auth` | connect/list | `Cannot connect to <ctx>` / `Authentication failed` | `<message>` verbatim + `Refresh your kubeconfig credentials (token/exec plugin), then try again.` | `Retry` (banner `Disconnected`) |
| `config` | contexts load | `Cannot read kubeconfig` | `<path>: <message>` verbatim + `Fix the file or point KUBECONFIG at a valid kubeconfig, then restart.` | — |
| `config` | connect | `Config error` | `<path>: <message>` verbatim | `Retry` |
| `notFound` | pods load | `Cluster not connected` | `<message>` verbatim + `Select a context in the title bar to connect.` | focus picker (no auto-connect) |
| `invalid` | any | `Invalid request` | `<message>` verbatim (names the field — D7) | — |
| unknown `kind` | any | `Unexpected error` | `kind: <kind>` + `message` field if present | `Retry` |

Empty states (not errors): `No Kubernetes contexts found` — `Add a kubeconfig or set the KUBECONFIG environment variable, then restart k8x.` · `No pods` — `0 pods in namespace <ns>.` · NoCluster — `No cluster connected` — `Select a kubeconfig context in the title bar to see its pods.`

Forbidden (403) specifics: the `hint` produced by `k8x-kube::map_kube_error` names the missing verb/resource (ui-shell §7 `forbidden` row — "hiện verb/resource thiếu"); the table view shows it verbatim; no action buttons exist yet in CS-05 to disable (D6 applies from CS-08 row actions).

## 7. Security & privacy notes

- **Untrusted IPC args:** every command validates at the Rust boundary (B12; design.md threat model; ipc-contract §8.3): non-empty checks, ≤253-char names, ≤4 KB selector; unknown `clusterId` → `notFound`, **never auto-connect**.
- **Untrusted cluster output:** `ContextInfo`/`PodRow` fields render as **text only** (ui-shell §9 — cited in ui-ux.md §7); no `dangerouslySetInnerHTML` (ESLint-enforced); CSP unchanged (`img-src 'self' data: blob:`); no remote images.
- **No credentials cross IPC:** `ContextInfo` carries names/URLs only (B1; `kubeconfig/mod.rs`); `IpcError` never carries request bodies/auth headers/tokens (ipc-contract §8.2); no Secret data exists on this surface.
- **No kubeconfig writes:** the product never writes kubeconfig or `current-context` (DECISIONS #29 — connect/select is in-app state only; §4.2 flow 5).
- **Mock mode is dev-only:** fixtures contain no real secrets/hostnames; fixture mode never performs network I/O (design.md threat model; ipc-contract §8.7).
- **Zone A:** the `specta::Type` derives are already landed — `ContextInfo` (commit `dca2162`, Zone A) and `PodRow` (commit `74a4363`); derive-only, no logic change. PR must record a `security-reviewer` run (tasks.md step 2, design.md "Zone A touch"). No `tauri.conf.json`/`capabilities/**` changes (tasks.md FORBIDDEN); `core:default` capability suffices.
- **Limits/timeouts:** single LIST per fetch, scoped to one namespace (B11); no streaming, no buffers; kube client timeouts are CS-02 behaviour, unchanged.

## 8. Out of scope (implementer MUST NOT build these)

- Live watch / `watch-batch` events, virtualization (TanStack), filter bar (kubectl grammar), `fieldSelector/sortBy/limit/continue` params, all-namespaces mode + `Namespace` column, large-list threshold (2000) + "load more", freshness "updated Xs ago" → **CS-06** (ui-shell §5.2/§5.3, §13.10; ipc-contract §6.3).
- `auth-wait` interactive sub-state (browser-login/MFA visibility, Cancel button, timeout — UXR-20) beyond the plain `Connecting <ctx>…` banner → **CS-06** (ui-shell §4.2: "phần vượt frozen → CS-06"); frozen IPC has no cancel command.
- Banner server-version segment (`vX.Y.Z`) → **CS-06** (needs additive `ClusterDto` field or new command — ipc-contract §3; frozen `ClusterDto` has no version).
- Namespace switcher/picker, multi-ns selection (UXR-12), `workbench.switchNamespace` → **CS-06/CS-16** (ui-shell §5.1/§6.3).
- Column resize/hide → **CS-06**; column/layout persistence (`layout.json`, settings) → **CS-07** (ui-shell §5.3 UXR-11).
- Command palette, command registry, all default keybindings incl. `workbench.switchContext` `Ctrl+Shift+K`, `workbench.quickOpen` `Ctrl+P`, `?` cheat-sheet → **CS-16** (ui-shell §6.1/§6.3, §13.9/§13.11); CS-05 ships keyboard-operable native controls only.
- Row selection model, row actions/context menu, single-letter row keys (`Enter/d/l/s/y/Shift+F`), Inspector/Describe → **CS-06/CS-08** (ui-shell §6.3 UXR-5).
- Activity/tab model (tab strips, per-tab `clusterId` pins, `stale` labels, history) → **CS-18** (ui-shell §3, §13.3); CS-05 keeps the single implicit main view.
- CPU/MEM metrics columns, requests/limits display → **CS-17** (usage) / **CS-08** (declarations) (ui-shell §5.2/§5.3, DECISIONS #30); frozen `PodRow` has no metrics.
- Light theme / theme engine / density toggle → **CS-07** (ui-shell §8; scaffold ships `k8x-dark` tokens only) — evidence is dark-only in CS-05.
- Terminal/logs/port-forward/mutations/YAML/overview/topology/AI → CS-09..CS-12/CS-15/P2/P3 (ui-shell §5.2).
- CLI (`k8x` binary) changes: none. Multi-window/fleet: none (P2+).
- New dependencies (Cargo or pnpm): forbidden (tasks.md; 00-rules.md).

## 9. Spec conflicts / open questions

- **Q1 (gap — evidence script vs frozen behaviour).** design.md §Evidence plan EVD-cs-05-1 says the video shows "bảng pods **kube-system** hiện" after connecting `kind-k8x-test`, but the frozen flow lists only `ClusterDto.defaultNamespace` (B11/B18; design.md App.tsx: "listPods(default ns)"), there is no namespace-switch UI in CS-05 (§8), and a fresh `just kind-up` context has no namespace pinned → `default_namespace()` falls back to `"default"` (`crates/k8x-kube/src/client.rs`), which has 0 pods on a fresh kind cluster. The video as scripted would show the empty state, not a pods table. Candidate resolutions (not chosen here — reviewer/planner decides; none touches frozen interfaces or tests):
  (a) capture-script step: pin the **fixture** context namespace — `kubectl --kubeconfig ./.tmp/kubeconfig config set-context kind-k8x-test --namespace=kube-system` — before recording (modifies only the allowed test fixture, never `~/.kube`; not a product write, DECISIONS #29 unaffected);
  (b) capture-script step: seed a couple of sample pods into ns `default` (`kubectl run …`) before recording;
  (c) amend the EVD-1 wording in design.md.
- No other conflicts found: proposal.md command names already match design.md snake_case (ipc-contract §11.3 ruling applied); `IpcError` placement in `k8x-app` is explicitly ruled non-issue (ipc-contract §4 "Nơi đặt wire types"); the demo HTML's extra table columns (CPU/Mem/checkbox/Actions) are superseded by ui-shell §5.3 frozen columns per ui-shell §1 precedence and the CS-05 review directive.
