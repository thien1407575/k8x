# cs-06-live-table — Feature description

- Surfaces: **UI** (Tauri desktop app) + its **IPC surface** (2 new commands `resource_watch_pods` / `resource_unwatch`, 1 new event `watch-batch`) + Rust domain crates (`k8x-kube`, `k8x-core`, `k8x-app`). **No `k8x` CLI behaviour change**: `resource_list_pods` (frozen CS-05) and `watch_pods` (CS-03) stay untouched; the App simply stops calling `resource_list_pods`.
- Depends on: **CS-01** (kubeconfig contexts), **CS-02** (connect + `PodRow` DTO), **CS-03** (`kube::runtime::watcher`, error classification `fatal_watch_error` / `map_kube_error` — reused, `fatal_watch_error` visibility → `pub(crate)`), **CS-05** (frozen IPC surface, workbench UI, error-wording catalog, `PodsTable` columns) — all merged on this branch's base.
- Source of truth:
  - `openspec/changes/cs-06-live-table/proposal.md`, `design.md` (**frozen interfaces**), `tasks.md`, `specs/live-pods-table/spec.md` (delta).
  - `docs/vi/design/ui-shell.md` **v1.0 APPROVED** — §4.2 (connection state machine + freshness), §5.3 (resource table + filter bar), §6.3 (keybindings `/`, `Esc`, `r`), §7 (state matrix), §9 (untrusted content), §10 (a11y), §13.10 (2000-object threshold ruling).
  - `docs/vi/design/ipc-contract.md` **v1.0 APPROVED** — §6.3 (frozen CS-06 commands), §6.4 (`watch-batch` event), §7.1 (watch lifecycle ruling), §8 (security rules), **§12 (CS-06 update — deliberate deviations 1–5)**.
  - `docs/vi/research/user-habits.md` — UXR-4 (`/` filter), UXR-10 (large-cluster safety), UXR-19 (freshness), UXR-29 (kubectl-language filter bar; CS-06 = slice 1).
  - Committed acceptance tests — commit `a889ae6` `test(cs-06): live pods table + kubectl filter acceptance tests and stubs [red]` (+ design freeze `5f8fdcd`): `crates/k8x-core/tests/subscriptions.rs` (5), `crates/k8x-core/tests/wire_watch.rs` (4), `crates/k8x-kube/tests/pod_table.rs` (18 — see §9 Q1), `crates/k8x-kube/tests/pod_table_watch.rs` (4, kind e2e, `K8X_E2E`), `ui/src/lib/filter/regex.test.ts` (10), `parse.test.ts` (23), `apply.test.ts` (6), `ui/src/lib/liveStore.test.ts` (9), `ui/src/lib/api.watch.test.ts` (2), `ui/src/components/FilterBar.test.tsx` (5), `ui/src/components/PodsTable.live.test.tsx` (4), `ui/src/App.live.test.tsx` (12). **102 tests total. The frozen interfaces in `design.md` and these tests are immutable — this doc contradicts neither.**
  - Visual reference: `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: approved docs win on conflict). Per-change UI details: `ui-ux.md` (same directory).

## 1. Goal

After this change the pods table is **live**: a Rust-owned watcher (ADR-003) streams row deltas to the webview as coalesced `watch-batch` events, so pod changes (create → status change → delete, relist after 410 Gone, reconnect after transient loss) appear **without any reload or 30 s poll** (which is removed). The user can filter the table with a `/` filter bar that **speaks core kubectl** — free text, `!` negation and `/regex/` applied locally, `-l` / `--field-selector` / `-n` / `-A` pushed to the API server — with every condition shown as a chip marked `server` or `local`, syntax errors under the input (table never cleared), sanitized apiserver selector errors, a large-cluster size gate (2000) with "Load anyway", a virtualized table (5 000+ rows, < 100 DOM rows), a session density toggle, and visible freshness ("Live · updated Xs ago" + Refresh / `r`).

## 2. Users & entry points

- **Who:** cluster operators / developers using the k8x desktop app (maintainer-confirmed most frequent task: "xem trạng thái pod + filter" — user-habits §2.1, UXR-4/29, P0). Downstream: UI developers via mock mode (`pnpm -C ui dev`, no Tauri, no network).
- **UI entry points:**
  - Launch → ContextPicker (CS-05, frozen) → select context → connect → the pods view **automatically subscribes** (`watchPods`) for the pinned cluster + `ClusterDto.defaultNamespace` (never all-namespaces by default — UXR-10).
  - **FilterBar** (`ui/src/components/FilterBar.tsx`, `filter-input`): type a filter, `Enter` applies; `Esc` clears; `/` (with the table view focused) focuses the input (ui-shell §6.3 `table.filter`).
  - **Refresh** button (`refresh-pods`, CS-05) and key `r` (`workbench.refresh`) resubscribe with the same args; **density toggle** (`density-toggle`) switches compact/comfortable (session-only).
  - **Load anyway** button (`load-anyway`) inside the large-list warning (`large-list-warning`).
  - Keybindings `/`, `Esc`, `r` are hardwired in the view (command IDs `table.filter`, `table.filter.clear`, `workbench.refresh` reserved — registry/rebinding arrives with CS-16; tasks.md DoD).
- **IPC entry points (frozen — design.md, ipc-contract §6.3/§6.4):**
  - `resource_watch_pods {request: WatchPodsRequest{clusterId, namespace?, allNamespaces, labelSelector?, fieldSelector?, allowLarge}} → WatchHandle{subscriptionId}`
  - `resource_unwatch {subscriptionId} → ()` (idempotent)
  - event `watch-batch` → `WatchBatch{clusterId, subscriptionId, gvr:"v1/pods", seq, deltas: PodDelta[], status?: WatchStatus}`, `emit_to` the invoking window only.
- **Dev/e2e entry points:** mock mode (`!isTauri() || VITE_K8X_MOCK`); kind fixture cluster only (`just kind-up`, `./.tmp/kubeconfig`; `just it pod_table_watch`) — docs/agent/00-rules.md.

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item (§3.1 index, all 102); every B-item maps to a test or an evidence item (`EVD-cs-06-1…5` — design.md §Evidence plan). Spec-delta coverage (`specs/live-pods-table/spec.md`): *Live pods subscription* → B5–B8, B24, B29, B31–B34, B61–B67, B79–B81, B91 · *Bounded live data* → B9, B12–B18, B23, B30, B32, B75 · *Filter bar with kubectl syntax* → B38–B60, B70–B74, B82–B88 · *IPC boundary validation* → B19–B22, B31 · *Table density toggle* → B77, B89.

### Wire contract (Rust = single source; design.md §Frozen interfaces, ipc-contract §12)

- **B1.** The event name is exactly `watch-batch` (tauri-specta kebab-case, no dots — ipc-contract §2), and the `WatchBatch` envelope serializes camelCase: `{clusterId, subscriptionId, gvr:"v1/pods", seq, deltas[], status}` with `status` nullable; `PodDelta` entries inside are `op`-tagged (`resyncStart`, `delete{uid}`). → tests: `wire_watch.rs::watch_batch_event_name_is_kebab_case_without_dots`, `wire_watch.rs::watch_batch_wire_shape`
- **B2.** `WatchStatus` is internally tagged by `state` (camelCase): `syncing` · `live` · `reconnecting{attempt}` · `tooLarge{count, limit}` · `failed{error: IpcError}` (k8s error = `{kind:"k8s", code, reason, hint}`) · `stopped`. → test: `wire_watch.rs::watch_status_variants_are_state_tagged`
- **B3.** `WatchHandle` = `{subscriptionId}`; `WatchPodsRequest` deserializes from camelCase `{clusterId, namespace, allNamespaces, labelSelector, fieldSelector, allowLarge}` (one struct → additive evolution, ipc-contract §3/§12.4). → test: `wire_watch.rs::watch_handle_and_request_shapes`
- **B4.** `PodDelta` wire shape is `op`-tagged camelCase: `{op:"resyncStart"}` · `{op:"upsert", uid, resourceVersion, createdAt, row}` (`createdAt` = RFC 3339 or null; `row` = frozen CS-05 `PodRow`, camelCase `ageSecs`) · `{op:"delete", uid}` · `{op:"resyncDone"}`. `PodRow` itself gains **no** fields (identity lives in the envelope — design.md deviation 1, ipc-contract §12.1). → test: `pod_table.rs::pod_delta_wire_shape_is_op_tagged_camel_case`

### `PodTableSync` — watcher events → row deltas (`k8x-kube`, pure)

- **B5.** Initial sync: `Init` → `[Delta(ResyncStart)]`; each `InitApply(pod)` → `[Delta(Upsert)]` carrying `uid`, `resourceVersion`, `createdAt` (RFC 3339 `metadata.creationTimestamp`) and the safe `PodRow` (status/restarts/age from `resources::pod_row(pod, now)`); `InitDone` → `[Delta(ResyncDone), Live]`. `Init`/`InitApply` never emit `Live` before `InitDone`. → test: `pod_table.rs::initial_sync_emits_resync_markers_upserts_then_live`
- **B6.** Steady state: `Apply(pod)` → `[Delta(Upsert)]` (row reflects the new status); `Delete(pod)` → `[Delta(Delete{uid})]`. → test: `pod_table.rs::apply_and_delete_map_to_upsert_and_delete`
- **B7.** Relist after 410 Gone: the watcher's second `Init`/`InitApply*`/`InitDone` cycle is bracketed again by `ResyncStart`/`ResyncDone` so the UI can atomically swap the set and drop pods that vanished while the watch was down (kube-runtime does the relist/backoff — ADR-003). → test: `pod_table.rs::relist_after_gone_is_bracketed_so_ui_can_drop_vanished_rows`
- **B8.** `on_transient_error()` → `[Reconnecting{attempt}]` where attempt counts consecutive errors (1, 2, …); the next data signal prepends `Live` (then the delta) and resets the counter. → test: `pod_table.rs::transient_errors_report_reconnecting_then_live_on_recovery`
- **B9.** Hard cap: once the number of distinct uids (live or resync set) exceeds `max_rows`, the feed emits `[TooLarge{count, limit: max_rows}]` and becomes **stopped** — every later call returns `[]`. App-level cap = `HARD_MAX_ROWS` 50 000 (even after "Load anyway"). → test: `pod_table.rs::hard_cap_stops_the_subscription`
- **B10.** Pods without `metadata.uid` produce no delta (silently skipped). → test: `pod_table.rs::pods_without_uid_are_skipped`
- **B11.** Deltas never carry labels, annotations, container env or any other raw-object data — only the safe `PodRow` DTO + `uid`/`resourceVersion`/`createdAt` (fixture markers `SECRET-LABEL-MARKER` / `SECRET-ANNOTATION-MARKER` / `SECRET-ENV-MARKER` must not appear in the serialized delta). → test: `pod_table.rs::deltas_never_carry_labels_annotations_or_env`

### `DeltaCoalescer` — bounded batching (pure)

- **B12.** Between two markers, deltas with the same `uid` collapse to the **last value** at the **first position** (`upsert(rv1)`, `upsert(rv2)` → one `upsert(rv2)` in slot 1). → test: `pod_table.rs::coalescer_dedupes_by_uid_keeping_first_position_and_last_value`
- **B13.** `upsert` followed by `delete` for the same uid collapses to `delete`. → test: `pod_table.rs::coalescer_upsert_then_delete_collapses_to_delete`
- **B14.** Resync markers are never merged or reordered and deltas never cross them (order `upsert(a,1) · ResyncStart · upsert(a,2) · ResyncDone` is preserved exactly). → test: `pod_table.rs::coalescer_never_merges_across_resync_markers`
- **B15.** `drain_batch()` returns at most `max_batch` deltas in queue order; the remainder stays queued (app-level `max_batch` = `MAX_BATCH_DELTAS` 500). Pending memory is bounded by distinct uids (≤ `HARD_MAX_ROWS`) + markers. → test: `pod_table.rs::coalescer_batches_are_bounded`

### `size_gate` — UXR-10 large-cluster gate (pure; threshold default 2 000, ui-shell §13.10)

- **B16.** `DEFAULT_LARGE_LIST_THRESHOLD` = 2000. When the probe carries `remainingItemCount`: total = `returned + remaining`; total > threshold → `TooLarge{total}`; total == threshold → `Within`. → test: `pod_table.rs::size_gate_uses_remaining_item_count_when_present`
- **B17.** Without `remainingItemCount` (apiserver omits it when selectors are used): `returned > threshold` → `TooLarge{returned}`; `has_continue && returned ≤ threshold` → `Undetermined` (the caller re-probes with `limit = threshold + 1`); otherwise `Within`; exactly the threshold = `Within`. → test: `pod_table.rs::size_gate_without_remaining_count`
- **B18.** Count arithmetic saturates at `u32::MAX` (huge `remaining` never overflows). → test: `pod_table.rs::size_gate_saturates_huge_counts`

### Selector validation + sanitized selector errors (`k8x-kube`)

- **B19.** `validate_selector` accepts kubectl-style equality and set-based selectors (`app=web,tier!=db`, `env in (prod,stg)`, `!canary`, `status.phase!=Running`) up to exactly `MAX_SELECTOR_LEN` = 4096 bytes. → test: `pod_table.rs::selector_validation_accepts_kubectl_selectors`
- **B20.** It rejects blank/whitespace-only, > 4096-byte, and control-character-containing values with `K8xError::IpcValidation` whose message **names the field** and **never echoes the raw value** (ipc-contract §8.3, D7). → test: `pod_table.rs::selector_validation_rejects_blank_oversized_and_control_chars`
- **B21.** `refine_selector_error`: only a `K8s` error with `reason == "BadRequest"` is touched — `code`/`reason` stay, the `hint` is replaced by the static selector sentence (must contain "selector", §6); every other error (e.g. `Forbidden` + "check RBAC") passes through byte-identical. `Status.message`/response body is never inserted (`map_kube_error` invariant, CS-02/03). → test: `pod_table.rs::bad_request_gets_a_selector_hint_other_errors_untouched`

### `watch_pod_table` — async feed (kind e2e, `K8X_E2E` via `just it pod_table_watch`)

- **B22.** Before **any** network request: `effective_ns` resolved as in `list_pod_rows`, then `validate_namespace` (path-injection namespace like `default/secrets?` → error whose display contains `invalid namespace`, no API call) and `validate_selector` for both selectors. → test: `pod_table_watch.rs::pod_table_watch_rejects_invalid_namespace_without_network`
- **B23.** Unless `allow_large`: cheap `list_metadata(limit=1)` probe → `size_gate`; `Undetermined` → re-probe `limit=threshold+1`. `TooLarge{count}` → send `PodWatchUpdate::TooLarge{count, limit: threshold}` and return `Ok(())` — **no watcher is started**; the size gate is not an error. → test: `pod_table_watch.rs::pod_table_watch_size_gate_stops_before_watching`
- **B24.** Happy path on a real (kind) cluster: `ResyncStart` → one `Upsert` per existing pod (non-empty uid, correct namespace) → `ResyncDone` → `Live`. Dropping the receiver ends the task **cleanly within 5 s** (`Ok(())`, no task leak — `tokio::select!` on `out.closed()`, as CS-03). → test: `pod_table_watch.rs::pod_table_watch_initial_sync_then_live_and_clean_stop`
- **B25.** An apiserver-rejected selector (e.g. `spec.notAField=x`) is **fatal** (400 ∈ CS-03 fatal classes — no infinite retry): returns `Err(K8xError::K8s{reason:"BadRequest", hint contains "selector"})` and the error's `to_string()` does **not** echo the selector or any response body. → test: `pod_table_watch.rs::pod_table_watch_bad_selector_is_fatal_and_sanitized`

### `SubscriptionRegistry<H>` (`k8x-core`, pure; app cap = 8 per cluster)

- **B26.** `insert(cluster_id, handle)` returns a unique, non-empty, opaque id (e.g. `w-1`, `w-2`); `cluster_of` maps id → cluster; `len` counts live entries. → test: `subscriptions.rs::insert_returns_unique_non_empty_ids`
- **B27.** Ids are **never reused** after removal — a late `unwatch` of a stale id can never hit a newer subscription. → test: `subscriptions.rs::ids_are_never_reused_after_removal`
- **B28.** `remove` is idempotent: first call returns the handle, later calls (and unknown ids) return `None`; `cluster_of` of a removed id → `None`. → test: `subscriptions.rs::remove_is_idempotent`
- **B29.** `remove_by_cluster` returns exactly that cluster's handles (second call → empty); other clusters untouched. → test: `subscriptions.rs::remove_by_cluster_returns_only_that_clusters_handles`
- **B30.** Over the per-cluster cap, `insert` fails with `K8xError::IpcValidation` whose message **names the cluster and the cap**; other clusters can still insert. → test: `subscriptions.rs::per_cluster_cap_is_enforced_with_actionable_error`

### `k8x-app` commands + pump (no test targets — tauri#14580; behaviour evidenced manually)

- **B31.** `resource_watch_pods(window, state, request)` validates at the boundary **before** locking/spawning: `cluster_id` (`validate_arg`, ≤ 253), `namespace` via `resources::validate_namespace`, `namespace.is_some() && all_namespaces` → `invalid`, selectors via `pod_table::validate_selector` (mapped to `IpcError`). Cluster not connected → `notFound` (**never auto-connect**). Registry over cap (8/cluster) → `invalid`. On success: clone `Arc<ClusterConnection>`, release the state lock, `registry.insert`, spawn the pump, return `{subscriptionId}`. → evidence: **EVD-cs-06-1** console step (§4.5) + **EVD-cs-06-5**
- **B32.** Pump task: `mpsc::channel(256)` fed by `watch_pod_table(conn, req, PodWatchOptions{threshold: 2000, allow_large}, tx)` (`send().await` = backpressure to the watcher); `DeltaCoalescer::new(500)`; `tokio::time::interval(50 ms)` (MissedTickBehavior::Delay); each tick with pending deltas or a status change emits `WatchBatch{seq += 1, …}` via `emit_to(invoking window label)`. The **first batch carries `status: syncing`** (deltas may be empty). `Live`/`Reconnecting`/`TooLarge` map to the corresponding `status` (pending deltas flushed first). `watch_pod_table` → `Err(e)`: flush, then one batch `status: failed{error: IpcError::from(refined e)}`. `Ok(())` after `TooLarge`: end. Pump end → `registry.remove(id)`; emit error (window closed) → stop + remove. Payloads are never logged. → evidence: **EVD-cs-06-1** (video: rows change with no reload) + **EVD-cs-06-5**
- **B33.** `resource_unwatch(subscription_id)`: `validate_arg` (≤ 64); `registry.remove` → `abort()` the task; unknown/ended id → `Ok(())` (idempotent). After it returns, no batch is emitted for that id except at most one already queued in the event bus — the UI ignores unknown subscription ids (B64). → evidence: **EVD-cs-06-1** (tasks.md DoD: "không còn batch sau unwatch")
- **B34.** `cluster_disconnect` (body change only, signature frozen CS-05): `registry.remove_by_cluster(cluster_id)` → abort every watch of that cluster. → registry level: B29 test; app level: evidence **EVD-cs-06-1** (§4.5 step)

### UI adapter `watchPods` (`ui/src/lib/api.ts` — the only module touching Tauri, DECISIONS #14)

- **B35.** Mock mode: resolves `{subscriptionId: "mock-<n>"}` and then (asynchronously) delivers exactly **one** batch — `seq: 1`, `status: {state:"live"}`, deltas `resyncStart`, one `upsert` per `MOCK_PODS` row (`uid: "mock-<name>"`, `createdAt: null`), `resyncDone`; selectors/scope ignored; **no network, ever**. → test: `api.watch.test.ts::delivers one resync batch with every fixture pod, then live`
- **B36.** Each subscription gets a distinct id; `unwatch()` stops delivery to `onBatch` immediately and is idempotent (double call is safe). → test: `api.watch.test.ts::each subscription gets a distinct id; unwatch stops delivery and is idempotent`
- **B37.** Tauri mode: listen to `events.watchBatch` on the **current window first**, then invoke `commands.resourceWatchPods`; batches arriving before the id is known are buffered and replayed once it is; only batches whose `subscriptionId` matches reach `onBatch` (clusterId mismatch dropped by the reducer — B64, ipc-contract §8.4). `unwatch` = unlisten + `resourceUnwatch`. A synchronous command failure rejects with the `IpcError`. → evidence: **EVD-cs-06-1** (real app)

### `compileSafeRegex` (ReDoS guard, `ui/src/lib/filter/regex.ts`)

- **B38.** Ordinary patterns compile: case-insensitive (flag `i`), never `global`/`sticky` (`^api-.*-v2` matches `API-checkout-v2`; `nginx|redis`, `Crash.*Off` ok). → test: `regex.test.ts::compiles ordinary patterns case-insensitively`
- **B39.** Catastrophic-backtracking shapes are rejected with a non-empty message: nested unbounded quantifiers (`(a+)+$`, `(a*)*`, `(\w+\s?)+$`, `([a-z]+){2,}`) and alternation groups followed by an unbounded quantifier (`(a|aa)+`, `(x|y)*z`). → tests: `regex.test.ts::rejects catastrophic-backtracking shape …` (6 `it.each` cases)
- **B40.** Backreferences (`\1`–`\9`) are rejected. → test: `regex.test.ts::rejects backreferences`
- **B41.** Length cap: `MAX_REGEX_LENGTH` = 256; exactly 256 chars compiles; 257 is rejected with a message containing "256". Regex syntax errors are **reported, never thrown** (`[abc` → `{ok:false}`). → tests: `regex.test.ts::enforces the length cap`, `regex.test.ts::reports syntax errors instead of throwing`

### `parseFilter` — frozen CS-06 grammar (`ui/src/lib/filter/parse.ts`; design.md §Filter grammar)

- **B42.** Empty/blank input → `EMPTY_FILTER`. Terms: `nginx` → text; `!nginx` → negated text; `/^api-.*-v2/` → regex; `!/crash/` → negated regex. Multiple terms keep input order (AND semantics). `'…'`/`"…"` quotes keep spaces inside one text term (quotes stripped). → tests: `parse.test.ts::empty / blank input is the empty filter`, `::free text, negation and regex`, `::multiple terms are kept in order (AND)`, `::quotes keep spaces inside one text term`
- **B43.** `-l`/`--selector` in both spellings (`-l SEL`, `-l=SEL`). SEL consumption: the next token, then keeps consuming while parentheses are unbalanced OR the last consumed token is `in`/`notin` OR the next token is `in`/`notin`, joined with single spaces (`-l env in (prod, stg) nginx` → selector `env in (prod, stg)` + text term `nginx`; `-l env notin (dev)` ok). `!` directly after `-l` is part of the selector (label non-existence `!canary`), not text negation. → tests: `parse.test.ts::-l / --selector in both spellings`, `::-l consumes tokens until parentheses balance`, `::! right after -l is label non-existence, not text negation`
- **B44.** Repeated `-l` / `--field-selector` are AND-merged with `,` in input order. → test: `parse.test.ts::repeated -l and --field-selector are AND-merged with commas`
- **B45.** Scope: `-n NS` / `--namespace=NS` → `{kind:"namespace"}`; `-A` / `--all-namespaces` → `{kind:"all"}`. `hasServerPart` is true for `-A`/`-l`/`--field-selector`/`-n`, false for local-only filters. Flags and terms mix in any order. → tests: `parse.test.ts::namespace scope: -n / --namespace / -A / --all-namespaces`, `::flags and terms mix in any order`, `::local-only filters have no server part`
- **B46.** Errors carry `[start, end)` offsets into the input. A flag with a missing value errors at the flag's offset with a message naming the flag (`nginx -l` → start 6, end 8, message contains `-l`). → test: `parse.test.ts::missing flag value`
- **B47.** Unbalanced parentheses in a label selector error with a message containing "parenthes" (`-l env in (prod`). → test: `parse.test.ts::unbalanced parentheses in a label selector`
- **B48.** Light client-side syntax check (server stays the referee): malformed label requirements (`=web`, empty requirement `a=b,,x=y`) and malformed field selectors (no operator, `status.phase`) are errors with non-empty messages. → tests: `parse.test.ts::malformed label selector requirement`, `::malformed field selector`
- **B49.** Invalid namespace name (`-n Bad_NS`) errors at the value's offset (start 3) with a message containing "namespace" (RFC 1123 label, same rules as Rust). Conflicting scope: `-n web -A` errors with a message matching `-A`/all; `-n a -n b` errors. → tests: `parse.test.ts::invalid namespace name`, `::conflicting scope`
- **B50.** Any other flag (`--sort-by=…`, `-L`, `-o`, `--show-labels`, `-w`, …) → "unsupported flag" error **naming the flag** at its offset, with a pointer to the supported set (CS-06b adds sorting/columns). Filter text is pure data — **never executed, never passed to a shell**. → test: `parse.test.ts::unsupported kubectl flags name the flag (CS-06b scope)`
- **B51.** An unsafe regex inside `/…/` is a **parse error spanning the token** (`/(a+)+$/` → start 0, end 8) — it never reaches `RegExp`. → test: `parse.test.ts::unsafe regex is a parse error, not a throw`
- **B52.** Empty regex `//` and a bare `!` are errors. → test: `parse.test.ts::empty regex and bare ! are errors`
- **B53.** `MAX_SELECTOR_LENGTH` = 4096 (mirrors the Rust boundary); a selector longer than that is rejected client-side with a message containing "4096". → test: `parse.test.ts::selectors over the 4 KB cap are rejected client-side`
- **B54.** `filterChips(ast)`: one chip per active condition, order scope → `-l` → `--field-selector` → terms (input order); kubectl-style labels (`-n web`, `-A`, `-l app=api`, `--field-selector status.phase!=Running`, `api`, `!/old/`); `source` = `server` for scope/selectors, `local` for terms; keys unique; `EMPTY_FILTER` → no chips. → tests: `parse.test.ts::one chip per condition, marked server or local`, `::-A chip is server-side; empty filter has no chips`

### `applyLocalFilter` (`ui/src/lib/filter/apply.ts`)

- **B55.** No terms → all rows, unchanged order. → test: `apply.test.ts::no terms → all rows, same order`
- **B56.** A text term matches when **any visible column** contains it as a case-insensitive substring — status, name, namespace, ready, restarts, node, ip, age (as displayed by `formatAge`). → test: `apply.test.ts::text is a case-insensitive substring over any visible column`
- **B57.** `negate: true` excludes matching rows (`!Running` hides every Running row). → test: `apply.test.ts::negation excludes matches`
- **B58.** Regex terms (compiled via `compileSafeRegex`, once per call — never per row) match the same visible columns and can be negated. → test: `apply.test.ts::regex terms match visible columns`
- **B59.** Multiple terms are AND-ed. → test: `apply.test.ts::terms are AND-ed`
- **B60.** An unsafe regex term never throws and matches **nothing** (defence in depth behind B51). → test: `apply.test.ts::an unsafe regex never throws and matches nothing`

### `liveStore` — reducer over `watch-batch` (`ui/src/lib/liveStore.ts`)

- **B61.** Resync buffering: after `subscribe`, upserts between `resyncStart` and `resyncDone` go to a **staging** set; committed rows stay `[]`/unchanged until `resyncDone`, which commits staging sorted by `(namespace, name)`; `synced` flips true; `status`/`lastUpdate` follow the batch. → test: `liveStore.test.ts::initial sync commits rows on resyncDone, sorted by namespace/name`
- **B62.** Outside a resync: `upsert` patches the entry by `uid` (status change visible), `delete` removes it; a `delete` for an unknown uid is a no-op. → test: `liveStore.test.ts::live upserts patch by uid and deletes remove`
- **B63.** Relist swap: during an open resync the **old rows stay visible**; `resyncDone` replaces the whole committed set with staging — rows that vanished during a 410 disappear. → test: `liveStore.test.ts::relist swaps the whole set: rows gone during a 410 disappear`
- **B64.** Batches whose `clusterId` or `subscriptionId` do not match the current subscription, or whose `seq` ≤ `lastSeq`, are ignored (ipc-contract §8.4 — routing is not a security boundary). → test: `liveStore.test.ts::ignores batches for another cluster, another subscription, or stale seq`
- **B65.** Status-only batches (empty deltas) update `status` and keep rows (reconnecting → rows kept, marked stale in the UI). → test: `liveStore.test.ts::status-only batches update status and keep rows (reconnecting → stale)`
- **B66.** `subscribe` on the **same cluster** (resubscribe: filter change, Refresh) keeps committed rows until the new subscription's first `resyncDone` — the table never blanks; batches of the old subscription are ignored from then on; `lastSeq` resets. → test: `liveStore.test.ts::resubscribing on the same cluster keeps rows until the new sync completes`
- **B67.** `subscribe` on a **different cluster** clears all rows immediately (UXR-1: never show cluster A's rows under cluster B). → test: `liveStore.test.ts::subscribing to another cluster clears rows (UXR-1)`
- **B68.** The reducer is pure — it never mutates the previous state. → test: `liveStore.test.ts::never mutates the previous state`
- **B69.** `liveAgeSecs(entry, now)`: age from `createdAt` when present; else `row.ageSecs` + seconds elapsed since `receivedAt`; `null` when neither (ipc-contract §11.9 fallback ruling). → test: `liveStore.test.ts::liveAgeSecs prefers createdAt, falls back to ageSecs + elapsed`

### `FilterBar` component (`ui/src/components/FilterBar.tsx`)

- **B70.** Input `filter-input` has `aria-label` "Filter pods"; `Enter` parses the text: on success `onApply(ast, text)` fires exactly once with the parsed AST and the raw text; no `filter-error` is shown. → test: `FilterBar.test.tsx::applies a valid filter on Enter with the parsed AST`
- **B71.** On a parse error: `filter-error` (`role="alert"`) appears **under the input** showing the message and the 1-based column (`col <start+1>` — `nginx -l` → "col 7"); the input gets `aria-invalid="true"`; `onApply` is **not** called — a typo never clears or changes the table. → test: `FilterBar.test.tsx::shows a positioned syntax error under the input and does not apply`
- **B72.** Chips render from the **applied** filter (`appliedText` prop): one `filter-chip` per condition, each showing its kubectl label and a literal `server` / `local` badge. → test: `FilterBar.test.tsx::renders one chip per applied condition marked server or local`
- **B73.** `Escape` in the input clears text and error and calls `onClear()` exactly once. → test: `FilterBar.test.tsx::Esc clears the text and the filter`
- **B74.** The `serverError` prop (sanitized apiserver message — never a response body) renders under the input as `filter-server-error`. → test: `FilterBar.test.tsx::shows the sanitized server error under the input`

### `PodsTable` — virtualized (TanStack Virtual, ADR-007; additive props only)

- **B75.** 5 000 rows with a 600 px viewport: more than 0 and **fewer than 100** row elements in the DOM; the first row is rendered, the last is not; `pods-table` carries `aria-rowcount="5001"` (rows + header) so the total is announced despite virtualization. Implementation must use the frozen jsdom `observeElementRect` seam (design.md §PodsTable) so CS-05 tests keep passing. → test: `PodsTable.live.test.tsx::virtualizes large lists: only a window of rows is in the DOM`
- **B76.** Small lists still render every row (CS-05 fixture behaviour preserved). → test: `PodsTable.live.test.tsx::small lists still render every row`
- **B77.** `data-density` defaults to `compact` (row ≈ 30 px) and switches to `comfortable` (≈ 38 px) via prop; **not persisted** (CS-05 design-review OQ-2 → persist in CS-07). → test: `PodsTable.live.test.tsx::density defaults to compact and can be comfortable`
- **B78.** `showNamespace` adds a `Namespace` column header (after `Name`, ui-shell §5.1); without it the column is absent. → test: `PodsTable.live.test.tsx::shows a Namespace column only for all-namespaces views`

### App wiring (`ui/src/App.tsx` — replaces the CS-05 30 s poll)

- **B79.** After a successful connect the App calls `watchPods({clusterId: pinned, namespace: defaultNamespace, allNamespaces: false, allowLarge: false})` — empty selectors are never sent; synced rows render; the statusline `live-status` reads "Live · updated Xs ago" (contains "Live" + "updated", ticks every 1 s). → test: `App.live.test.tsx::subscribes for the pinned cluster + default namespace and renders the synced rows`
- **B80.** Live `upsert`/`delete` batches patch the visible table in place (status change, row removal) **without reload and without a new subscription**; the CS-05 30 s poll is removed. → test: `App.live.test.tsx::applies live upserts and deletes without reloading`; poll removal: evidence **EVD-cs-06-1**
- **B81.** `reconnecting{attempt:N}`: rows are kept, `stale-label` ("stale since <hh:mm:ss>") appears, `live-status` reads "Reconnecting… (retry N)", and the titlebar `banner-pill` shows `Reconnecting… (retry N)` (ui-shell §4.2/§7 — connection problems always surface on the banner). → test: `App.live.test.tsx::reconnecting keeps rows, marks them stale and shows retry count on the banner`; recovery video: **EVD-cs-06-4**
- **B82.** `/` keydown **whose target is `pods-view` itself** focuses `filter-input` (never while typing in an input — typing "redis" must not trigger commands; design.md key-scoping freeze). Applying a local-only filter (`!crashloop`) hides matching rows **without resubscribing** and shows a `local` chip. → test: `App.live.test.tsx::'/' on the table focuses the filter; local terms filter without resubscribing`
- **B83.** Applying a filter whose **server parameters differ from the current subscription** (scope, `-l`, `--field-selector`) unwatches the old subscription and calls `watchPods` with the new selectors (pinned namespace kept when no `-n`/`-A`); old rows stay visible until the new subscription syncs; all chips read `server`. → test: `App.live.test.tsx::server filters resubscribe with selectors and unwatch the previous subscription`
- **B84.** A filter syntax error surfaces under the input (`filter-error`) and leaves the table **and** the subscription untouched. → test: `App.live.test.tsx::a syntax error is shown under the input and leaves table and subscription alone`
- **B85.** `Esc` clears an applied filter (chips → none); if the cleared filter had a server part, the view **resubscribes without selectors** (`labelSelector` undefined). → test: `App.live.test.tsx::Esc clears a server filter and resubscribes without selectors`
- **B86.** `failed{error}` **while a filter with a server part is applied** → the sanitized hint renders as `filter-server-error` under the input and the previous rows remain visible (stale); no table-replacing error state. → test: `App.live.test.tsx::apiserver selector errors appear under the filter, sanitized, rows kept`
- **B87.** `-A` → resubscribe `{allNamespaces: true, namespace: undefined}`. Status `tooLarge{count, limit}` → `large-list-warning` naming **both** numbers (5000 / 2000) with narrowing suggestions (`-n` / `-l` / `--field-selector`) and a `load-anyway` button; clicking it resubscribes the same scope with `allowLarge: true`; after sync the `Namespace` column is shown. → test: `App.live.test.tsx::-A over the large-list threshold warns and offers Load anyway (UXR-10)`; real-cluster capture: **EVD-cs-06-3**
- **B88.** The Refresh button (`refresh-pods`) and the `r` key (target = `pods-view`) both resubscribe with **exactly the same args** (unwatch old first). → test: `App.live.test.tsx::Refresh and 'r' resubscribe with the same arguments`
- **B89.** `density-toggle` click switches the table between `compact` and `comfortable` for the current session only (React state; no storage). → test: `App.live.test.tsx::density toggle switches the table between compact and comfortable`
- **B90.** `failed{error}` **without a server-part filter** renders the existing CS-05 `error-state` (heading `Cannot load pods`, `Kubernetes API error <code> · <reason>`, hint verbatim — e.g. 403 + "check RBAC…"); 401/`auth` additionally flips the banner to `Disconnected` exactly as CS-05. The superseded CS-05 test now injects the same failure into `watchPods` (assertions unchanged). → tests: `App.live.test.tsx::a fatal error without server filter renders the error state with the hint`, `App.test.tsx::renders the actionable hint when the api fails` (kept green)
- **B91.** `stopped` → the UI does nothing (normally self-inflicted by the UI's own unwatch). Context switch or unmount → `unwatch` the active subscription; rows clear per B67. → evidence: **EVD-cs-06-1** (§4.5 steps; no automated test — jsdom cannot exercise the Tauri event path)

### 3.1 Acceptance-test → B-item index (all 102 committed tests, commit `a889ae6`)

| # | Test (file::name) | B-item(s) |
|---|---|---|
| 1 | `subscriptions.rs::insert_returns_unique_non_empty_ids` | B26 |
| 2 | `subscriptions.rs::ids_are_never_reused_after_removal` | B27 |
| 3 | `subscriptions.rs::remove_is_idempotent` | B28 |
| 4 | `subscriptions.rs::remove_by_cluster_returns_only_that_clusters_handles` | B29, B34 |
| 5 | `subscriptions.rs::per_cluster_cap_is_enforced_with_actionable_error` | B30, B31 |
| 6 | `wire_watch.rs::watch_batch_event_name_is_kebab_case_without_dots` | B1 |
| 7 | `wire_watch.rs::watch_batch_wire_shape` | B1 |
| 8 | `wire_watch.rs::watch_status_variants_are_state_tagged` | B2 |
| 9 | `wire_watch.rs::watch_handle_and_request_shapes` | B3 |
| 10 | `pod_table.rs::initial_sync_emits_resync_markers_upserts_then_live` | B5 |
| 11 | `pod_table.rs::apply_and_delete_map_to_upsert_and_delete` | B6 |
| 12 | `pod_table.rs::relist_after_gone_is_bracketed_so_ui_can_drop_vanished_rows` | B7 |
| 13 | `pod_table.rs::transient_errors_report_reconnecting_then_live_on_recovery` | B8 |
| 14 | `pod_table.rs::hard_cap_stops_the_subscription` | B9 |
| 15 | `pod_table.rs::pods_without_uid_are_skipped` | B10 |
| 16 | `pod_table.rs::deltas_never_carry_labels_annotations_or_env` | B11 |
| 17 | `pod_table.rs::pod_delta_wire_shape_is_op_tagged_camel_case` | B4 |
| 18 | `pod_table.rs::coalescer_dedupes_by_uid_keeping_first_position_and_last_value` | B12 |
| 19 | `pod_table.rs::coalescer_upsert_then_delete_collapses_to_delete` | B13 |
| 20 | `pod_table.rs::coalescer_never_merges_across_resync_markers` | B14 |
| 21 | `pod_table.rs::coalescer_batches_are_bounded` | B15 |
| 22 | `pod_table.rs::size_gate_uses_remaining_item_count_when_present` | B16 |
| 23 | `pod_table.rs::size_gate_without_remaining_count` | B17 |
| 24 | `pod_table.rs::size_gate_saturates_huge_counts` | B18 |
| 25 | `pod_table.rs::selector_validation_accepts_kubectl_selectors` | B19 |
| 26 | `pod_table.rs::selector_validation_rejects_blank_oversized_and_control_chars` | B20 |
| 27 | `pod_table.rs::bad_request_gets_a_selector_hint_other_errors_untouched` | B21 |
| 28 | `pod_table_watch.rs::pod_table_watch_initial_sync_then_live_and_clean_stop` (e2e) | B24 |
| 29 | `pod_table_watch.rs::pod_table_watch_size_gate_stops_before_watching` (e2e) | B23 |
| 30 | `pod_table_watch.rs::pod_table_watch_bad_selector_is_fatal_and_sanitized` (e2e) | B21, B25 |
| 31 | `pod_table_watch.rs::pod_table_watch_rejects_invalid_namespace_without_network` (e2e) | B22 |
| 32 | `regex.test.ts::compiles ordinary patterns case-insensitively` | B38 |
| 33 | `regex.test.ts::rejects catastrophic-backtracking shape (a+)+$` | B39 |
| 34 | `regex.test.ts::rejects catastrophic-backtracking shape (a*)*` | B39 |
| 35 | `regex.test.ts::rejects catastrophic-backtracking shape (\w+\s?)+$` | B39 |
| 36 | `regex.test.ts::rejects catastrophic-backtracking shape (a\|aa)+` | B39 |
| 37 | `regex.test.ts::rejects catastrophic-backtracking shape (x\|y)*z` | B39 |
| 38 | `regex.test.ts::rejects catastrophic-backtracking shape ([a-z]+){2,}` | B39 |
| 39 | `regex.test.ts::rejects backreferences` | B40 |
| 40 | `regex.test.ts::enforces the length cap` | B41 |
| 41 | `regex.test.ts::reports syntax errors instead of throwing` | B41 |
| 42 | `parse.test.ts::empty / blank input is the empty filter` | B42 |
| 43 | `parse.test.ts::free text, negation and regex` | B42 |
| 44 | `parse.test.ts::multiple terms are kept in order (AND)` | B42 |
| 45 | `parse.test.ts::quotes keep spaces inside one text term` | B42 |
| 46 | `parse.test.ts::local-only filters have no server part` | B45 |
| 47 | `parse.test.ts::-l / --selector in both spellings` | B43 |
| 48 | `parse.test.ts::-l consumes tokens until parentheses balance` | B43 |
| 49 | `parse.test.ts::! right after -l is label non-existence, not text negation` | B43 |
| 50 | `parse.test.ts::repeated -l and --field-selector are AND-merged with commas` | B44 |
| 51 | `parse.test.ts::namespace scope: -n / --namespace / -A / --all-namespaces` | B45 |
| 52 | `parse.test.ts::flags and terms mix in any order` | B45 |
| 53 | `parse.test.ts::missing flag value` | B46 |
| 54 | `parse.test.ts::unbalanced parentheses in a label selector` | B47 |
| 55 | `parse.test.ts::malformed label selector requirement` | B48 |
| 56 | `parse.test.ts::malformed field selector` | B48 |
| 57 | `parse.test.ts::invalid namespace name` | B49 |
| 58 | `parse.test.ts::conflicting scope` | B49 |
| 59 | `parse.test.ts::unsupported kubectl flags name the flag (CS-06b scope)` | B50 |
| 60 | `parse.test.ts::unsafe regex is a parse error, not a throw` | B51 |
| 61 | `parse.test.ts::empty regex and bare ! are errors` | B52 |
| 62 | `parse.test.ts::selectors over the 4 KB cap are rejected client-side` | B53 |
| 63 | `parse.test.ts::one chip per condition, marked server or local` | B54 |
| 64 | `parse.test.ts::-A chip is server-side; empty filter has no chips` | B54 |
| 65 | `apply.test.ts::no terms → all rows, same order` | B55 |
| 66 | `apply.test.ts::text is a case-insensitive substring over any visible column` | B56 |
| 67 | `apply.test.ts::negation excludes matches` | B57 |
| 68 | `apply.test.ts::regex terms match visible columns` | B58 |
| 69 | `apply.test.ts::terms are AND-ed` | B59 |
| 70 | `apply.test.ts::an unsafe regex never throws and matches nothing` | B60 |
| 71 | `liveStore.test.ts::initial sync commits rows on resyncDone, sorted by namespace/name` | B61 |
| 72 | `liveStore.test.ts::live upserts patch by uid and deletes remove` | B62 |
| 73 | `liveStore.test.ts::relist swaps the whole set: rows gone during a 410 disappear` | B63 |
| 74 | `liveStore.test.ts::ignores batches for another cluster, another subscription, or stale seq` | B64 |
| 75 | `liveStore.test.ts::status-only batches update status and keep rows (reconnecting → stale)` | B65 |
| 76 | `liveStore.test.ts::resubscribing on the same cluster keeps rows until the new sync completes` | B66 |
| 77 | `liveStore.test.ts::subscribing to another cluster clears rows (UXR-1)` | B67 |
| 78 | `liveStore.test.ts::never mutates the previous state` | B68 |
| 79 | `liveStore.test.ts::liveAgeSecs prefers createdAt, falls back to ageSecs + elapsed` | B69 |
| 80 | `api.watch.test.ts::delivers one resync batch with every fixture pod, then live` | B35 |
| 81 | `api.watch.test.ts::each subscription gets a distinct id; unwatch stops delivery and is idempotent` | B36 |
| 82 | `FilterBar.test.tsx::applies a valid filter on Enter with the parsed AST` | B70 |
| 83 | `FilterBar.test.tsx::shows a positioned syntax error under the input and does not apply` | B71 |
| 84 | `FilterBar.test.tsx::renders one chip per applied condition marked server or local` | B72 |
| 85 | `FilterBar.test.tsx::Esc clears the text and the filter` | B73 |
| 86 | `FilterBar.test.tsx::shows the sanitized server error under the input` | B74 |
| 87 | `PodsTable.live.test.tsx::virtualizes large lists: only a window of rows is in the DOM` | B75 |
| 88 | `PodsTable.live.test.tsx::small lists still render every row` | B76 |
| 89 | `PodsTable.live.test.tsx::density defaults to compact and can be comfortable` | B77 |
| 90 | `PodsTable.live.test.tsx::shows a Namespace column only for all-namespaces views` | B78 |
| 91 | `App.live.test.tsx::subscribes for the pinned cluster + default namespace and renders the synced rows` | B79 |
| 92 | `App.live.test.tsx::applies live upserts and deletes without reloading` | B80 |
| 93 | `App.live.test.tsx::reconnecting keeps rows, marks them stale and shows retry count on the banner` | B81 |
| 94 | `App.live.test.tsx::'/' on the table focuses the filter; local terms filter without resubscribing` | B82 |
| 95 | `App.live.test.tsx::server filters resubscribe with selectors and unwatch the previous subscription` | B83 |
| 96 | `App.live.test.tsx::a syntax error is shown under the input and leaves table and subscription alone` | B84 |
| 97 | `App.live.test.tsx::Esc clears a server filter and resubscribes without selectors` | B85 |
| 98 | `App.live.test.tsx::apiserver selector errors appear under the filter, sanitized, rows kept` | B86 |
| 99 | `App.live.test.tsx::-A over the large-list threshold warns and offers Load anyway (UXR-10)` | B87 |
| 100 | `App.live.test.tsx::Refresh and 'r' resubscribe with the same arguments` | B88 |
| 101 | `App.live.test.tsx::density toggle switches the table between compact and comfortable` | B89 |
| 102 | `App.live.test.tsx::a fatal error without server filter renders the error state with the hint` | B90 |

B-items without an automated test (B31–B34, B37, B80-poll-removal, B91) map to evidence **EVD-cs-06-1/3/5** as annotated (capture script §4.5; design.md §Evidence plan).

**Kept-green CS-05 tests** (not CS-06 acceptance, must not regress — tasks.md): `wire.rs` (5 → CS-05 feature B1–B5; `PodRow` literal construction is why B4 adds no `PodRow` field), `api.test.ts` (6 → CS-05 B13–B15), `PodsTable.test.tsx` (4 → CS-05 B19–B22; columns/status chip/err class/empty state unchanged), `App.test.tsx` (4 → CS-05 B16–B18/B23; **superseded-test note**: planner added the same 403 failure injection to `watchPods`, assertions unchanged — design.md §Superseded tests).

## 4. Flows

### 4.1 Main flow (connect → live)

```mermaid
sequenceDiagram
  participant U as User
  participant App as App.tsx + liveStore
  participant API as lib/api.ts watchPods (B35-B37)
  participant CMD as k8x-app resource_watch_pods + pump (B31-B32)
  participant K as k8x-kube watch_pod_table (B22-B25)
  participant S as K8s API

  U->>App: select context (CS-05 picker)
  App->>API: connect(ctx) → ClusterDto (CS-05)
  App->>API: watchPods({clusterId, namespace: defaultNamespace, allNamespaces:false, allowLarge:false})
  API->>CMD: listen watch-batch (current window) → invoke resource_watch_pods
  CMD->>CMD: validate args (B31) → registry.insert (cap 8) → spawn pump
  CMD-->>API: {subscriptionId}
  CMD->>K: watch_pod_table(conn, req, {threshold:2000, allow_large:false}, tx)
  K->>S: list_metadata probe → size_gate (B23)
  K->>S: watcher LIST+WATCH (kube-runtime, ADR-003)
  K-->>CMD: ResyncStart / Upsert* / ResyncDone / Live (mpsc 256)
  CMD-->>API: watch-batch {seq:1, status:syncing} … {status:live} (≤1/50ms, ≤500 deltas)
  API-->>App: onBatch → liveStore.applyBatch (B61-B65)
  App-->>U: skeleton → rows · "Live · updated Xs ago"
  S-->>K: pod added/changed/deleted
  K-->>App: upsert/delete deltas → rows patch in place (B80)
  U->>App: close view / switch context / unmount
  App->>API: unwatch() → resource_unwatch (B33) → task aborted, registry cleaned
```

### 4.2 Alternative flows

1. **410 Gone relist:** watcher relists (kube-runtime); UI receives `resyncStart … resyncDone` — old rows stay visible mid-resync, then the whole set swaps; pods that vanished during the outage disappear (B7, B63). No user action.
2. **Transient loss (apiserver down/route drop):** non-fatal watch error → `Reconnecting{attempt:N}` batches (B8); UI keeps rows + `stale-label` + banner `Reconnecting… (retry N)` (B81); on recovery the next data signal prepends `Live` and the counter resets (B8) — banner returns to `connected`. Evidence **EVD-cs-06-4**.
3. **Too large (UXR-10):** probe/hard cap → `tooLarge{count, limit}` (B23/B9); no watch runs; UI shows `large-list-warning` + `Load anyway` (B87). "Load anyway" resubscribes `allowLarge: true` — the size gate is skipped but the **50 000 hard cap still applies** (B9); tripping it mid-watch ends the subscription with a final `tooLarge` status.
4. **Fatal error, filter has server part** (e.g. apiserver rejects the selector, 403 on watch): `failed{error}` → sanitized hint under the filter input, previous rows kept stale (B86, B21, B25). Retry = fix the filter (`Esc`) or `r`.
5. **Fatal error, no server part:** `failed{error}` → CS-05 `error-state` with code + reason + hint verbatim (B90); `auth`/401 additionally flips the banner to `Disconnected` + `Reconnect` (CS-05 rules unchanged).
6. **Filter apply — local only:** parse ok, `hasServerPart` false → no resubscribe; rows filtered client-side over the loaded set (B82, B55–B60).
7. **Filter apply — server part changed:** unwatch old → watchPods new (B83); old rows remain until the new `resyncDone` (B66); failure paths 4/5 apply to the new subscription.
8. **Syntax error:** nothing changes except the inline error (B71/B84) — the table is never cleared by a typo.
9. **Esc:** clears text/error/chips; if a server part was active → resubscribe without selectors (B85).
10. **Refresh / `r`:** unwatch + resubscribe identical args (B88) — a manual freshness guarantee even while watching (UXR-19).
11. **Cancel:** there is no long-running cancellable UI operation; `unwatch` **is** the cancel — idempotent, stops delivery immediately client-side (B36) and aborts the Rust task (B33); receiver drop alone also ends the feed cleanly (B24). Closing the window stops the pump via emit failure → registry cleanup (B32).
12. **Disconnect:** `cluster_disconnect` aborts all watches of that cluster (B34); the UI clears rows on the next `subscribe` for another cluster (B67).
13. **Window closed while watching:** `emit_to` fails → pump stops + removes the subscription (B32); no leaked tasks.

### 4.3 Fixture (mock) flow

Identical UI flow; `watchPods` resolves from fixtures (B35): select `prod-eu-west` → one live resync batch with the 10 `MOCK_PODS` rows → "Live · updated Xs ago". Local filters, chips, density, Refresh all work; server-side filters resubscribe and re-deliver the same fixtures (selectors ignored); statusbar keeps the `mock data` chip (CS-05 B26). No network is ever touched (`pnpm -C ui dev`).

### 4.4 Live behaviour on kind (EVD-cs-06-1/3/4)

Real Tauri app against `./.tmp/kubeconfig` (kind, `just kind-up`): connect → skeleton → live rows; from another terminal `kubectl run` / `kubectl delete pod` / `kubectl scale` → rows appear/change/disappear without reload; "Live · updated Xs ago" ticks. Reconnecting: stop the kind apiserver container ~20 s → banner + stale label → recovery. Large list: seed > 2000 pods or a temporary dev threshold (not committed) → warning + Load anyway; 5 000-row scroll in mock mode with < 100 DOM rows (DevTools).

### 4.5 Evidence capture script additions (manual console steps, EVD-cs-06-1)

Webview devtools console (fixture cluster only): `commands.resourceWatchPods({request:{clusterId:"", allNamespaces:false, allowLarge:false}})` → `invalid` rendered (B31); `{clusterId:"nope", …}` → `notFound`, no auto-connect (B31); valid watch → `{subscriptionId}` → `commands.resourceUnwatch({subscriptionId})` twice → both `Ok`, no further `watch-batch` in the log (B33, tasks DoD); `commands.clusterDisconnect` → no further batches for that cluster (B34).

## 5. States & data

UI wireframes per state: `ui-ux.md` §4 (cites ui-shell §7 matrix + §4.2 state machine — not redefined). Subscription status = `WatchStatus` on the wire (B2); `LiveStatus` adds `{state:"idle"}` before the first subscribe.

| State | Trigger | What user sees | Wire status / IPC error |
|---|---|---|---|
| idle / no cluster | app start, no connect | CS-05 unchanged: banner `No cluster`, picker, placeholder | — |
| syncing (first) | subscribe issued, no `resyncDone` yet | skeleton (`pods-skeleton`); statusline `Syncing…` | `{state:"syncing"}` (first batch, B32) |
| syncing (resubscribe) | filter/refresh resubscribe on same cluster | **old rows kept** + statusline `Syncing…` (never a blank table — B66) | `{state:"syncing"}` |
| live | first `resyncDone` received | rows; statusline `Live · updated Xs ago` (1 s tick; pod ages via `liveAgeSecs`) | `{state:"live"}` |
| empty:no-object | synced, 0 rows (or 0 after local filter) | `No pods` / `0 pods in namespace <ns>.` (CS-05 wording; chips stay visible when filtered) | `{state:"live"}` |
| reconnecting | transient watch errors | rows kept + `stale-label` "stale since hh:mm:ss"; statusline + banner `Reconnecting… (retry N)` (yellow) | `{state:"reconnecting", attempt}` |
| tooLarge (gate) | scope > 2000 and no "Load anyway" | `large-list-warning` (count + limit + narrowing hints) + `Load anyway` button; no watch running | `{state:"tooLarge", count, limit}` |
| tooLarge (hard cap) | > 50 000 uids mid-watch, even with `allowLarge` | same warning (limit 50000); subscription ended (stopped feed, B9) | `{state:"tooLarge", count, limit:50000}` |
| failed (selector) | fatal error while a server-part filter is applied | `filter-server-error` (sanitized hint) under the input; previous rows kept (stale) | `{state:"failed", error:{kind:"k8s",…}}` |
| failed (other) | fatal error, no server-part filter | CS-05 `error-state`: `Cannot load pods` + code · reason + hint verbatim + Retry; auth/401 → banner `Disconnected` | `{state:"failed", error}` (`auth`/`k8s`/…) |
| stopped | unwatch/disconnect ended the feed | **no UI change** (normally self-inflicted); rows stay until the next subscribe/clear | `{state:"stopped"}` (best effort, §9 Q4) |
| disconnected | CS-05 connection-level failure | CS-05 banner `Disconnected` + Reconnect; watches aborted via `cluster_disconnect` (B34) | per CS-05 |
| mock mode | `!isTauri() \|\| VITE_K8X_MOCK` | identical UI + `mock data` chip; one live resync batch of 10 fixtures | — (fixtures only) |

Data notes: row = frozen `PodRow` + envelope `{uid, resourceVersion, createdAt}` (B4); committed rows sorted `(namespace, name)` (B61); deltas coalesced per uid ≤ 500/batch, ≤ 1 batch/50 ms (B12–B15, B32); ages recompute from `createdAt` (fallback `ageSecs` + elapsed — B69) on the 1 s tick.

## 6. Errors & messages

Rules: `IpcError` `message`/`hint`/`reason` fields render **verbatim** (D7) — they are static, sanitized strings by construction (`map_kube_error` never takes `Status.message`; ipc-contract §8.2). Never echo secrets, tokens, request bodies, selectors in Rust boundary messages, or untrusted cluster text. All UI strings are English (CS-05 convention).

**Rust boundary (`K8xError::IpcValidation` → `IpcError::invalid`):**

| Case | Exact message |
|---|---|
| Selector blank / oversized / control chars (B20) | `` `<field>`: invalid selector — must be non-blank, at most 4096 bytes, and contain no control characters `` (names `label_selector`/`field_selector`; value never echoed) |
| Namespace invalid (B22, CS-05 `validate_namespace`) | contains `invalid namespace` + RFC 1123 explanation (wording frozen by CS-05) |
| `namespace` + `allNamespaces` (B31) | `namespace and allNamespaces are mutually exclusive` |
| Subscription cap (B30) | `subscription cap reached for cluster <clusterId> (max <cap>)` (names cluster + cap) |
| Empty/oversized arg (B31/B33) | CS-05 `validate_arg` wording (names the field) |
| Cluster not connected (B31) | `IpcError::notFound` — CS-05 wording, never auto-connect |

**Sanitized selector rejection (B21/B25 — `refine_selector_error`, exact hint):**
`the API server rejected the label/field selector — check the syntax (same as kubectl -l / --field-selector) and retry`
Shown under the filter input as `filter-server-error` (B74/B86). `code`/`reason` stay from `map_kube_error`; all other errors pass through unchanged.

**Filter parse errors (B46–B53; FilterBar renders `<message> (col <start+1>)` in `filter-error`, `role="alert"`):**

| Case | Exact message |
|---|---|
| Missing flag value | `missing value for <flag> — e.g. "<flag> <example>"` (`-l app=web`, `--field-selector status.phase=Running`, `-n <namespace>`) |
| Unbalanced parentheses | `unbalanced parentheses in label selector — expected "key in (v1, v2)"` |
| Malformed label requirement | `invalid label selector requirement "<req>" — expected key, !key, key=value, key!=value or key in (v1, v2)` |
| Empty requirement (`a=b,,c=d`) | `empty requirement in label selector — remove the extra ","` |
| Malformed field selector | `invalid field selector "<frag>" — expected path=value, path==value or path!=value` |
| Invalid namespace | `invalid namespace "<ns>" — must be an RFC 1123 label (lowercase letters, digits, "-")` |
| `-n` + `-A` | `cannot combine -n with -A (all namespaces) — pick one scope` |
| `-n` twice | `namespace given twice — use -n once` |
| Unsupported flag | `unsupported flag <flag> — supported here: -l, --field-selector, -n, -A, text, !text, /regex/ (sorting and column flags arrive in CS-06b)` |
| Empty regex `//` | `empty regex — put a pattern between the slashes` |
| Bare `!` | `nothing to negate after "!"` |
| Selector > 4096 | `label selector exceeds 4096 characters — shorten it` (field-selector variant names that flag) |

**`compileSafeRegex` messages (B39–B41; reused by the parser for `/…/` tokens):**
`unsafe pattern: unbounded quantifier inside a quantified group (ReDoS risk) — simplify it` · `unsafe pattern: alternation group with an unbounded quantifier (ReDoS risk) — simplify it` · `backreferences are not allowed` · `regex longer than 256 characters — shorten it` · `invalid regex syntax — <engine message>`.

**Status/warning copy (exact):** statusline `Live · updated <n>s ago` / `Syncing…` / `Reconnecting… (retry <N>)` / `Failed`; stale label `stale since <hh:mm:ss>` (local 24 h clock, moment the status left live); banner pill `Reconnecting… (retry <N>)` (yellow, ui-shell §4.2); large-list warning: `Too many pods — this scope has <count> pods, above the safe limit of <limit>.` + `Narrow it with -n <namespace>, -l <label-selector> or --field-selector … , or load everything (may be slow).` + button `Load anyway`. Fatal-no-filter errors reuse the CS-05 catalog verbatim (`Cannot load pods` / `Kubernetes API error <code> · <reason>` / hint; `Authentication failed`; etc. — cs-05 feature.md §6).

## 7. Security & privacy notes

- **Double validation of untrusted IPC args** (webview → Rust): at the command boundary (B31) **and** again inside `watch_pod_table` (B22) — namespace RFC 1123 (blocks path injection; CS-05 security fix), selectors non-blank ≤ 4096 bytes without control chars (B19/B20), `namespace`+`allNamespaces` conflict → `invalid`, cluster must be connected (never auto-connect), subscription id ≤ 64.
- **Resource bounds (DoS defence, design.md threat model):** size gate 2 000 default (UXR-10, all scopes — design.md OQ1 default) + hard cap 50 000 rows/subscription (even after "Load anyway"); mpsc bounded 256 (`send().await` backpressures the watcher); coalescing per uid, ≤ 500 deltas/batch, ≤ 1 batch/50 ms; 8 subscriptions/cluster cap; virtualized DOM (< 100 rows for 5 000).
- **Safe DTO only:** deltas carry `PodRow` + uid/rv/createdAt — never labels/annotations/env/raw objects (B11, `SECRET-*` marker test); UI renders cluster strings as **text only**, no `dangerouslySetInnerHTML` (ui-shell §9; ESLint-enforced).
- **Error hygiene:** `IpcError` never carries response bodies/auth headers/tokens (ipc-contract §8.2); `refine_selector_error` inserts only a static sentence (B21); e2e asserts no selector/body echo (B25); Rust validation messages name fields, never values (B20).
- **ReDoS:** user regex is length-capped (256), shape-rejected and try/catch-compiled (B38–B41); unsafe patterns also fail closed in `applyLocalFilter` (B60); matched data (column values) is short and itself bounded.
- **Subscription lifecycle hygiene:** ids never reused (B27); unwatch idempotent (B28/B33); `cluster_disconnect` aborts per cluster (B34); pump self-removes on end/emit failure (B32); receiver drop ends the feed cleanly (B24). No leaked watchers.
- **Event routing is not a security boundary** (ipc-contract §8.4): `emit_to(invoking window)` + `clusterId`/`subscriptionId` matching in the reducer (B64) is noise reduction only.
- **Zone A untouched:** no new capability — `core:default` ⊃ `core:event:default` (`allow-listen/unlisten/emit/emit-to`) verified in `crates/k8x-app/gen/schemas/desktop-schema.json` (design.md threat model); no `tauri.conf.json` change; kubeconfig never written, `current-context` never changed (DECISIONS #29).
- **Logging:** `tracing` fields limited to already-safe identifiers (subscription id, cluster id, counts); payloads/selectors/bodies never logged (tasks.md Constraints).
- **Dependencies:** exactly one new npm package `@tanstack/react-virtual@3.14.26` (pinned, approved in design.md); no new crates; mock mode never touches the network (ipc-contract §8.7).
- **Filter text is data:** nothing typed into the filter bar is ever executed or passed to a shell (B50; proposal §Split — even CS-06b's `kubectl get …` paste stays parse-only).

## 8. Out of scope (implementer MUST NOT build these)

- **All of CS-06b** (proposal §Split; TASKS.md row CS-06b): `--sort-by`; `-L`/`--show-labels`/`-o wide`; column filters (`restarts>3`, `age<10m`, `status:X`, `ready!=n/n`, `node:worker-2`); pasting whole `kubectl get …` commands; autocomplete (label keys/values, field paths, namespaces, columns); "Copy as kubectl"; named/pinned views; internal route params `?ns=&l=&fs=&sort=`; **column resize/hide (UXR-11)**; **namespace-subset selection (UXR-12)**. Unsupported flags must error (B50), not silently pass.
- Command registry, palette, `keybindings.json` rebinding, `?` cheat-sheet → **CS-16** (bindings `/`, `Esc`, `r` are hardwired in the view; only the IDs `table.filter`, `table.filter.clear`, `workbench.refresh` are reserved — tasks.md DoD).
- Persistence of any kind (density, threshold setting `resources.largeListThreshold`, views, layout) → **CS-07**; the threshold is the constant 2000 until then (design.md OQ3).
- Generic `resource_watch {gvr}` / other kinds → **CS-13a** (ipc-contract §11.6 ruling keeps `resource_watch_pods` pods-specific); `resource_list_pods` stays frozen and unused by the App.
- Row selection model, row actions/context menu, single-letter row keys (`Enter/d/l/s/y/Shift+F`), Inspector → **CS-08+** (see §9 Q2).
- CPU/MEM metrics columns → **CS-17**; requests/limits/QoS → **CS-08** (ui-shell §5.3, DECISIONS #30).
- `PodRow` field additions (`uid`/`resourceVersion`/`createdAt` live in the delta envelope only — design.md deviation 1); `WatchPodsRequest`/`WatchBatch` shape changes (frozen).
- Settings UI, themes engine, light theme → **CS-07** (scaffold ships `k8x-dark` tokens; evidence is dark-theme, see ui-ux.md §8).
- Multi-window/fleet, pop-out → P2/P3 (Zone A). CLI (`k8x` binary) changes: none.
- New dependencies beyond `@tanstack/react-virtual@3.14.26`; any Zone A file; `#[allow]`/test skips (tasks.md FORBIDDEN/Constraints).

## 9. Spec conflicts / open questions

Recorded, not resolved here (designer must not pick sides). Only Q2 needs a planner/Claude decision before archive; the rest are notes.

- **Q1 (doc-count mismatch — note).** `tasks.md` §"Trạng thái test lúc commit [red]" says `pod_table.rs` has **19** tests (16 red + 3 green); the committed file has **18** `#[test]` functions (the 3 named green guards are present, so 15 red). The test file is the source of truth; no interface impact. tasks.md should be corrected at the next tick (allowed file: `openspec/changes/cs-06-live-table/**`).
- **Q2 (scope gap — needs ruling).** CS-05 `feature.md` §8 deferred four items explicitly "→ CS-06": the `auth-wait` connecting sub-state (UXR-20 — browser-login/MFA message + Cancel + timeout), the banner **server-version** segment (`vX.Y.Z`), `workbench.switchNamespace` (`Ctrl+Shift+N` namespace switcher), and **row selection + single-letter row keys** ("→ CS-06/CS-08"). CS-06 proposal/design/tasks/tests include **none** of them, and TASKS.md does not list them under CS-06b either. This doc treats all four as **out of CS-06** (no frozen interface or test covers them); Claude/planner should re-target them (likely CS-07/CS-08/CS-16/CS-18).
- **Q3 (stale pointer — note).** ui-shell §5.3 says "resize + ẩn/hiện cột = **CS-06**", but TASKS.md moved column resize/hide (UXR-11) to **CS-06b** ("dời từ CS-06"). This doc follows TASKS.md (newer planner decision; ui-shell §5.3 pointer needs a future edit by its owner). Same pattern for UXR-12 (namespace subset → CS-06b).
- **Q4 (`stopped` emission — clarification).** design.md's unwatch rule ("abort; no batch after return except ≤1 queued") means a `stopped` status batch may never actually reach the UI, while the committed `k8x-app/src/watch.rs` module doc says "receiver/subscription removed → `status: stopped` (best effort), end". Not contradictory (best effort), and the UI behaviour is identical either way (`stopped` = no-op, B91) — Claude may confirm whether the pump should attempt a final `stopped` batch before removal.
- **Q5 (design OQ defaults — held).** design.md open questions 1–3 are non-blocking with chosen defaults, restated as binding here: the 2000 threshold applies to **every scope** (not just `-A`); `resource_watch_pods` stays pods-specific (generic watch → CS-13a); the threshold is a constant until CS-07 settings.
- **Wording defined here (no source conflict):** design.md freezes testids, "Live · updated Xs ago", "Reconnecting… (retry N)", "stale since <hh:mm:ss>" and requires count/limit + `-n`/`-l`/`--field-selector` hints in the warning, but leaves the full copy catalog open — §6 defines it (tests constrain only the fragments listed in §3). `live-status` text for `syncing` ("Syncing…") and `failed` ("Failed") is defined in ui-ux.md §4 the same way.
