# cs-06b-2a-ns-subset-labels — Feature description

- Surfaces: UI (pods filter bar + pods table) plus one additive field on the existing `resource_watch_pods` IPC request and the existing `watch-batch` pod upsert. No CLI command, no new IPC command/event, no capability change (proposal.md §What Changes: "Khong command/event moi"; design.md §Transport).
- Depends on (stacked on `ai/cc/p1-integration` @ `25be880`, design.md header): CS-06 (live pods table, `liveStore`, `watch_pod_table`), CS-06b-1 (filter grammar v2, Copy as kubectl, route codec), CS-H1/H1c (`sanitize_capped`), CS-08a (describe label/secret-key policy).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces and rulings), `tasks.md`, `specs/filter-ns-labels/spec.md`; frozen stub headers (`crates/k8x-kube/src/pod_table.rs`, `crates/k8x-app/src/{watch.rs,commands.rs}`, `ui/src/lib/{filter/parse.ts,liveMulti.ts,table/labels.ts,liveStore.ts,api.ts}`, `ui/src/components/PodsTable.tsx`); `docs/vi/design/ui-shell.md` §24; `docs/vi/design/ipc-contract.md` §25; DECISIONS #28 (design gate), #32 (GUI evidence deferred until the first demo), #34. Acceptance tests (READ-ONLY, committed at `c0ca0ea`), 12 Rust + 51 UI = 63:
  - R1 = `crates/k8x-kube/tests/pod_labels.rs` (9 tests)
  - R2 = `crates/k8x-kube/tests/pod_table_labels_watch.rs` (1 test, kind, gated by `K8X_E2E`)
  - R3 = `crates/k8x-core/tests/wire_watch_labels.rs` (2 tests)
  - U1 = `ui/src/lib/filter/parse.subset.test.ts` (13 tests)
  - U2 = `ui/src/lib/filter/kubectl.subset.test.ts` (4 tests)
  - U3 = `ui/src/lib/liveMulti.test.ts` (13 tests)
  - U4 = `ui/src/lib/liveStore.labels.test.ts` (2 tests)
  - U5 = `ui/src/lib/table/labels.test.ts` (4 tests)
  - U6 = `ui/src/lib/api.watch.labels.test.ts` (2 tests)
  - U7 = `ui/src/components/PodsTable.labels.test.tsx` (4 tests)
  - U8 = `ui/src/App.subset.test.tsx` (9 tests)

## 1. Goal

After CS-06b-1 the filter bar speaks kubectl but a pods view is still "one namespace or all namespaces", and label values never reach the UI. This change lets an operator (a) watch the pods of **several** namespaces at once with `-n web,api,jobs` (UXR-12) - including users whose RBAC is per-namespace and who cannot list cluster-wide - merged into one live table where one forbidden namespace does not break the others, and (b) show label values with kubectl's own habit, `-L app,tier` and `--show-labels`, as extra table columns.

## 2. Users & entry points

- Who: cluster operator / developer using the desktop UI. AI agents: no new agent surface (no MCP tool, no command added).
- Entry points (all existing surfaces, new grammar only):
  - Filter bar of a pods view: type `-n a,b,c`, `-L k1,k2`, `--label-columns=k`, `--show-labels` (design.md §Grammar). Enter applies; the applied AST drives the watch.
  - Paste mode: a pasted `kubectl get pods ...` command honours `-n a,b`, `-L`, `--label-columns`, `--show-labels` (U1 paste tests); other watch/output flags stay ignored.
  - Existing "Copy as kubectl" button of the filter bar (refuses a subset; emits `-L` / `--show-labels`).
  - Internal route codec (`ns=a,b,c`) used by deep links; `-L`/`--show-labels` are not route params in 2a (design.md deviation 6).
- IPC (additive only): `resource_watch_pods` request gains `includeLabels: boolean` (`#[serde(default)]`, absent means `false`); `watch-batch` pod `upsert` deltas gain optional `labels: { items: [{ key, value }], truncated }` present **only** on subscriptions that asked for it (ipc-contract.md §25). A subset is N ordinary `resource_watch_pods` calls (one per namespace); the per-cluster registry cap `WATCHES_PER_CLUSTER_CAP = 8` is unchanged.
- Not in 2a: titlebar multi-select namespace picker, resize/hide columns, header-click sort, autocomplete, named views, route params for `-L` (all CS-06b-2b).

## 3. Behaviour

Every acceptance test maps to at least one B-item; every B-item maps to a test or an evidence item. Notation: `Un › describe › it` or Rust `Rn › fn`. `it(...)` names are quoted verbatim from the committed files.

**Grammar - namespace subset (parse.ts)**

- B1. Given `-n web,api,web,jobs` or `--namespace=web,api`, when parsed, then the scope is `{ kind: "namespaces", namespaces: [...] }` in input order with duplicates dropped (first wins); a list that de-duplicates to one namespace (`-n web,web`) is the plain `{ kind: "namespace" }` scope; a value without a comma keeps the CS-06 AST byte-for-byte. -> U1 "namespace subset (-n a,b,c)" › "a comma list becomes a `namespaces` scope in input order, de-duplicated", "a list that de-duplicates to one namespace is a plain namespace scope".
- B2. A subset is a server part (`hasServerPart` true) and renders one chip `-n web,api` with source `server`; the remaining local term keeps its own chip. -> U1 › "is a server part with one `-n a,b` chip".
- B3. `MAX_NAMESPACE_SUBSET = 6`: six distinct namespaces parse; a seventh distinct one is an error whose message contains `6`; duplicates do not count against the cap. -> U1 › "rejects more than MAX_NAMESPACE_SUBSET distinct namespaces".
- B4. An element that is not an RFC 1123 label is an error naming the element (`Bad_NS`) and containing `namespace`; an empty element (`web,,api`, `web,`) is an error containing `empty`; a bad list never falls back to `-A`. -> U1 › "rejects an invalid or empty element, naming it - never `-A` as a fallback".
- B5. `-n a,b -n c`, `-n a,b -A` and `-A -n a,b` stay errors (existing conflict rules; `-A` errors mention `-A` or `all`). -> U1 › "still conflicts with a second -n and with -A".
- B6. Paste mode: `kubectl get pods -n web,api --context prod` yields the subset scope and `ignored = ["--context"]` (the view never leaves the activity's pinned context). -> U1 › "works in paste mode (scope only; the view never leaves the activity's context)".

**Grammar - label columns (parse.ts)**

- B7. `-L k1,k2` / `--label-columns=k` values are split on `,`, merged across repeats, de-duplicated, kept in input order into `labelColumns`; the field is **absent** at default. `MAX_LABEL_COLUMNS = 10`. -> U1 "label columns (-L) and --show-labels" › "-L keys are de-duplicated, merged across repeats, in input order".
- B8. `--show-labels` sets `showLabels: true` (idempotent when repeated); both fields are absent on an AST without them (`nginx -l app=web`). -> U1 › "--show-labels sets showLabels; both are absent by default".
- B9. `needsLabels(ast)` is true exactly when `-L` or `--show-labels` is present (false for `-n a,b -l app=web restarts>3 --sort-by=.metadata.name -o wide` and for `EMPTY_FILTER`). -> U1 › "needsLabels is true exactly when -L or --show-labels is present".
- B10. Chips: `-L app,tier` then `--show-labels`, both source `local`, placed after the `--sort-by` and `-o wide` chips; the server chip (`-l x=y`) is unchanged; label flags never make `hasServerPart` true. -> U1 › "label chips are local, after sort/output, -L before --show-labels".
- B11. Errors: `-L` with no value is an error containing `-L`; an invalid key (`'bad key!'`) is an error containing `-L`; an empty element (`app,,tier`) is an error containing `empty`; 11 keys is an error containing `10`. (`--show-labels=...` with a value is an error naming the flag, value not echoed - design.md §Grammar; no dedicated test, see B52.) -> U1 › "rejects a missing value, an invalid key and more than MAX_LABEL_COLUMNS keys".
- B12. Paste mode honours `-L` and `--show-labels` (no longer ignored): `kubectl get pods -A -L app --show-labels -w` yields `labelColumns ["app"]`, `showLabels true`, `ignored ["-w"]`. -> U1 › "a pasted kubectl command now honours -L / --show-labels (no longer ignored)".

**Watch path (App.tsx, serialized N-watch open/close)**

- B13. Given a connected pods view, when the user applies `-n web,api,jobs`, then the previous watch is closed before **any** new watch is requested (each new request sees `liveAtOpen` 0, 1, 2 - only its own predecessors in the same run), then one watch per namespace is opened in input order with args `{ clusterId, namespace, allNamespaces: false, allowLarge: false }` (no `includeLabels` key). The table shows the rows of all three namespaces (previous `home-1` row gone), `pods-scope` reads `Pods · namespaces: web, api, jobs`, a `Namespace` column header is present, and `live-status` contains `Live` once every namespace synced. -> U8 "App - namespace subset (UXR-12)" › "opens one watch per namespace, in order, only after the previous watch is closed".
- B14. Given `-n web,jobs,api` where `jobs` fails asynchronously with a 403, then `web` and `api` rows stay visible and live, `ns-failures` (`role="status"`) lists `jobs` with the 403 `hint`, `live-status` still contains `Live`, and `filter-server-error` is absent. -> U8 › "a 403 in one namespace is isolated: the others keep their rows and stay live"; U3 "liveMulti - per-namespace error isolation" › "a 403 in one namespace never breaks the others".
- B15. Given a subset where `watchPods` for one namespace is rejected synchronously (per-cluster cap: `too many live subscriptions for this cluster (max 8)`), then the other namespace still opens and shows rows, `ns-failures` lists the namespace and the message, and the whole-view `error-state` is absent. A synchronous rejection becomes a failed part (no subscription). -> U8 › "a synchronous rejection (per-cluster cap) is isolated the same way"; U3 › "a namespace whose watch was rejected synchronously (cap) is a failed part".
- B16. Given every namespace of the subset failed, then the view fails like a single watch (`live-status` contains `Failed`); the aggregate status is the **first** part's failure and `synced` is false. -> U8 › "every namespace failed -> the view fails like a single watch"; U3 › "every namespace failed -> the first failure is the view status".
- B17. UXR-10 over the merged set: when `web` delivers 1000 pods and `api` 1001, then `large-list-warning` shows `2001` and `2000`, every subset watch is closed (zero open), and "Load anyway" reopens **every** namespace, in order, with `allowLarge: true`. -> U8 › "UXR-10 over the merged set: warn, close every watch; Load anyway reopens all with allowLarge"; U3 "liveMulti - UXR-10 over the merged set" › "merged rows above the threshold -> tooLarge (each part alone is below it)", "a part that tripped Rust's gate makes the view tooLarge with a merged count", "defaults mirror Rust".
- B18. Given `-n web,api` is live, when the user applies `-n web`, then every subset watch is closed and exactly one watch (args `{ clusterId, namespace: "web", allNamespaces: false, allowLarge: false }`, `liveAtOpen` 0) is opened. -> U8 › "back to one namespace closes every subset watch and opens exactly one".
- B19. Given a subset is still opening (`web` requested, unresolved), when the user applies `-n jobs`, then after the pending call resolves exactly `jobs` is open, the `web` subscription is unwatched, and `api` is never left open (superseded token closes everything the run opened and stops requesting further namespaces). -> U8 › "a filter change while the subset is still opening never leaks a watch".

**Merge store (liveMulti.ts, pure)**

- B20. `subscribeMulti` creates one syncing part per opened namespace in order (nothing merged before a resync; aggregate `syncing`, `synced` false, no failures). `applyMultiBatch` routes each batch to the part with the matching `subscriptionId`; the merged rows are sorted by (namespace, name); aggregate is `live` and `synced` only when every non-failed part synced; `lastUpdate` is the max; the merged state has `subscriptionId: null`, `staging: null`. -> U3 "liveMulti - subscribe and route" › "one syncing part per namespace, in order; nothing merged before a resync", "routes each batch to its own part and merges sorted by (namespace, name)".
- B21. A batch of an unknown subscription or another cluster returns the **same state reference**. -> U3 › "ignores batches of an unknown subscription or another cluster (same reference)".
- B22. Rows with the same `uid` in two parts are de-duplicated, first part wins. -> U3 › "de-duplicates rows by uid across parts (first part wins)".
- B23. A resubscribe on the same cluster keeps each retained namespace's committed rows (shown stale, status `syncing`) until its own new `resyncDone`; a namespace no longer requested is dropped; a different cluster keeps nothing. -> U3 › "a resubscribe on the same cluster keeps each namespace's rows until its new resync".
- B24. Rows of a namespace that fails **after** syncing are dropped from the merge (and listed in `failures`). -> U3 "liveMulti - per-namespace error isolation" › "rows of a namespace that fails later are dropped from the merge".
- B25. Aggregate `reconnecting` carries the **max** `attempt` over parts. -> U3 › "aggregates reconnecting with the max attempt".

**Label transport (Rust + adapter + store)**

- B26. `pod_labels` returns labels in raw-key (BTreeMap) order; keys and values pass `sanitize_capped` (bidi/control characters become U+FFFD, newline in a key becomes a space). -> R1 `labels_are_sorted_by_key_and_sanitized`.
- B27. A pod with no labels yields `PodLabels::default()` (empty items, `truncated: false`). -> R1 `no_labels_is_the_empty_default`.
- B28. At most `MAX_ROW_LABELS = 32` labels are kept (first keys); exceeding sets `truncated`; exactly 32 is not truncated. -> R1 `count_cap_keeps_the_first_keys_and_flags_truncation`.
- B29. Key is capped at `MAX_ROW_LABEL_KEY_CHARS = 317` chars and value at `MAX_ROW_LABEL_VALUE_CHARS = 63`, each ending with `…` when cut; a per-field cut does not set `truncated`. -> R1 `key_and_value_are_char_capped_with_marker`.
- B30. The running sum of `key.len() + value.len()` never exceeds `MAX_ROW_LABELS_BYTES = 4096`; the rest are dropped and `truncated` is set (13 of 20 fixture labels). -> R1 `total_byte_cap_drops_the_rest`.
- B31. The value of a secret-looking key (`vault-token`, `db-password`, `example.com/api-key`) is `REDACTED`; the key stays visible; the raw value never appears in the serialized form. -> R1 `secret_looking_keys_have_their_value_redacted`.
- B32. The default sync (`PodTableSync::new`) never carries labels: `labels` is `None` and the field is **absent** (not `null`) in the JSON; a label value never reaches the default wire. -> R1 `default_sync_never_carries_labels_and_omits_the_field`.
- B33. `PodTableSync::with_labels` attaches labels to **every** upsert (init apply and later apply); a pod without labels carries `Some(PodLabels::default())` so the UI can tell "none" from "not requested". -> R1 `with_labels_sync_attaches_labels_to_every_upsert`.
- B34. Wire shape: `labels` is `{ "items": [{ "key", "value" }], "truncated": bool }` (camelCase). -> R1 `labels_wire_shape_is_camel_case_items_and_truncated`.
- B35. `WatchPodsRequest` without `includeLabels` still deserializes and `include_labels` is `false`; `"includeLabels": true` (camelCase) deserializes to `true`. -> R3 `watch_pods_request_without_include_labels_defaults_to_false`, `watch_pods_request_include_labels_true_is_camel_case`.
- B36. On a kind cluster, `watch_pod_table_with(..., include_labels = true, ...)` delivers `labels` with a non-empty `items` on every initial upsert of `kube-system`; with `false` no upsert carries labels; dropping the receiver ends the watch cleanly. -> R2 `pod_table_labels_watch_opt_in_carries_labels_default_does_not`; evidence EVD-cs-06b-2a-2.
- B37. `watchPods` (Tauri mode) sends `includeLabels: false` by default and `true` when asked, with the CS-06 request shape otherwise unchanged (`labelSelector: null`, `fieldSelector: null`, ...). -> U6 "watchPods - includeLabels" › "Tauri: sends includeLabels false by default and true when asked".
- B38. Fixture (mock) mode attaches `labels` only when `includeLabels` is true; value of key `app` = pod name without its last two `-` segments, `truncated: false`; without the flag no upsert has a `labels` key. -> U6 › "fixture mode: labels only with includeLabels, app = name without its last two segments".
- B39. `liveStore` stores `labels` on the entry when an upsert carries them; without them the entry has **no** `labels` key (CS-06 shape `{ uid, resourceVersion, createdAt, row, receivedAt }`). -> U4 "liveStore - labels (CS-06b-2a)" › "an upsert with labels stores them on the entry", "an upsert without labels yields an entry without the key (CS-06 shape)".

**Label columns (UI)**

- B40. Constants: `LABELS_HEADER = "Labels"`, `LABEL_MISSING = "—"`, `LABEL_TRUNCATED = "…"`. -> U5 "labels" › "constants".
- B41. `labelValue(labels, key)`: the value (a redacted value as delivered); `""` when the key is absent from known labels; `LABEL_MISSING` when labels are `undefined`. -> U5 › "labelValue: value, empty for an absent key, missing marker when unknown".
- B42. `labelsText(labels)`: `k=v` joined by `,` in delivered order; `<none>` for empty; `…` alone for empty-but-truncated; `,…` appended when truncated; `—` when `undefined`. -> U5 › "labelsText: kubectl k=v list, <none>, truncation marker, missing marker".
- B43. `labelIndex(entries)` maps `namespace/name` to labels for entries that carry labels only. -> U5 › "labelIndex keys by namespace/name and skips entries without labels".
- B44. `PodsTable` with no `labels` prop, or `keys: []` and `showAll: false`, renders exactly the frozen columns `Status, Name, Ready, Restarts, Node, IP, Age`. -> U7 "PodsTable label columns" › "absent or empty `labels` -> frozen columns only".
- B45. `-L` keys add one column each after `Age`, header text = key as typed with `title="label <key>"`; cell `pod-label-<pod name>-<key>`; an untrusted value renders as text (an `<img ...onerror...>` value shows literally, no `img` element) and the cell `title` equals the text; a row without known labels shows `—`. -> U7 › "-L keys -> one column each after Age, header = key, title names the label".
- B46. `--show-labels` adds one `Labels` column after the `-L` columns; cell `pod-labels-<pod name>` shows `app=checkout,example.com/team=<...>,…` for a truncated entry and `<none>` for a labelled-but-empty one. -> U7 › "--show-labels -> one Labels column after the -L columns".
- B47. Label columns sit before the CS-15 `Actions` column (`Labels` immediately after `Age`, `Actions` last). -> U7 › "label columns sit before the CS-15 actions column".
- B48. `-L app` on a live pods view resubscribes **once** (old watch unwatched, new args = old args plus `includeLabels: true`) and shows an `app` column with each pod's value; changing to `-L tier --show-labels` shows `tier` and `Labels` (`app=checkout,tier=web`) with **no** new watch; applying `-o wide` (labels no longer needed) resubscribes once more with args identical to the original (no `includeLabels` key) and the `Labels` header disappears. -> U8 "App - label columns (-L / --show-labels)" › "-L resubscribes once with includeLabels; other key sets do not; dropping it resubscribes without".
- B49. A subset with `--show-labels` asks **every** namespace watch for labels (`includeLabels: true` on each) and the `Labels` cell of a pod in the first namespace renders. -> U8 › "a subset with -L asks every namespace watch for labels".

**kubectl round-trip and route**

- B50. "Copy as kubectl" with a subset applied (`-n web,api -l app=x`) returns `ok: false` with a message containing `namespace` (case-insensitive) and **not** containing `-A`; nothing is copied. -> U2 "toKubectl - subset and labels" › "a namespace subset has no single kubectl form -> refused, never -A". The exact message text is not specified by the frozen contract.
- B51. `-L` keys and `--show-labels` are emitted after `-o wide`: `kubectl get pods --context kind-dev -n web -o wide -L app,example.com/team --show-labels` (`omitted: []`). -> U2 › "-L keys and --show-labels are emitted after -o wide, quoted".
- B52. Route codec: a subset encodes as `ns=a,b` and round-trips to an equal AST; an untrusted deep link `ns=a,b,c,d,e,f,g` (7) or `ns=web,Bad_NS` is rejected through the same caps/checks (the latter's message contains `namespace`). -> U2 "route codec - subset" › "encodes a subset as ns=a,b and round-trips it", "an untrusted subset deep link goes through the same caps and checks".

**Behaviours without a dedicated acceptance test (stated in design.md; verified by review / mock-mode check)**

- B53. Default watches carry no labels: with no label flag, the watch request has no `includeLabels` key and upserts have no `labels` (covered indirectly by B13, B18, B32, B37, B38, B39; plus the pre-existing `SECRET-LABEL-MARKER` test in `crates/k8x-kube/tests/pod_table.rs`).
- B54. Subset mode hides the CS-17 usage columns (`usageArgs = null`; never an all-namespaces metrics call for a subset) - design.md §App wiring 8. No acceptance test; review item.
- B55. In subset mode `liveRef` points at the merged view so the palette `loadObjects` (CS-16b) sees the rows the user sees - design.md §Sự thật 8, §App wiring 4. No acceptance test; review item.
- B56. If every `watchPods` call of a subset is rejected synchronously, the existing single-watch view-error path runs with the first error (design.md §DECISION, Error isolation). No dedicated App test (the all-failed aggregate is covered by B16 via async failures).
- B57. Merged hard cap: after "Load anyway" the merged committed set is capped at `MERGED_HARD_MAX_ROWS = 50 000` and the view becomes `tooLarge` with `limit` 50 000 (liveMulti rule 3). Only the constant and the tripped-part limit are tested (B17); the merged-rows-over-50 000 branch has no dedicated test.
- B58. A subset over the cap in the filter bar (7 distinct namespaces) is an inline error naming limit 6 and "no watch changes" (spec.md scenario "Too many namespaces"): the parse half is B3; the "no watch changes" half has no App-level test.
- B59. `--show-labels=value` is a parse error naming the flag without echoing the value (design.md §Grammar); not covered by U1.

Test coverage check (63 = 12 Rust + 51 UI): R1 9 tests -> B26-B34; R2 1 -> B36; R3 2 -> B35; U1 13 -> B1-B12 (B1 covers 2 tests); U2 4 -> B50-B52 (B52 covers 2); U3 13 -> B14-B17, B20-B25 (B14-B17 share tests with U8); U4 2 -> B39; U5 4 -> B40-B43; U6 2 -> B37, B38; U7 4 -> B44-B47; U8 9 -> B13-B19, B48, B49. Every `it`/`fn` appears in at least one B-item above.

## 4. Flows

Main flow - apply a subset (design.md §DECISION, open/close order):
1. User types `-n web,api,jobs` and presses Enter; `parseFilter` returns the `namespaces` scope; `serverKey` (scope, label selector, field selector, `needsLabels`) differs from the previous key, so the watch path runs.
2. `startWatch`, serialized on `watchChain`: unwatch every previous subscription (single or subset) and await each, **then** request `watchPods` for `web`, `api`, `jobs` sequentially in input order (same selectors on every namespace; `includeLabels: true` on each only when `needsLabels`).
3. After every await, if `watchToken` is superseded: unwatch every subscription opened by this run and stop (remaining namespaces never requested).
4. Each `NsOpen` result (`subscriptionId` or synchronous `error`) feeds `subscribeMulti`; batches flow through `applyMultiBatch`; the render state is `multiView(multi, { allowLarge }).live`.
5. Each namespace becomes live independently; the status line shows `Syncing…` until every non-failed namespace synced, then `Live · updated Ns ago`.

Alternative flows:
- Partial failure: a namespace fails (async 403/404, or synchronous cap rejection) -> its rows leave the merge, `ns-failures` lists `<namespace>: <sanitized hint>`, the others keep streaming. All failed -> single-watch failure view.
- Too large (merged > 2000, or any part tripped Rust's gate): the App unwatches **every** part once, shows `large-list-warning` with the merged count; "Load anyway" reopens every namespace with `allowLarge: true`; the merged set is still capped at 50 000.
- Leaving the subset: `-n web` (or clearing the filter) closes all subset watches and opens one.
- Rapid filter change during opening: superseded token closes the partial set (B19).
- Reconnect: per-namespace; aggregate shows `Reconnecting… (retry N)` with the max attempt; rows stay (stale styling) per CS-06 rules.
- Context switch / unmount: same teardown as CS-06 (all subscriptions unwatched; no subset-specific behaviour beyond "every part").
- Label flow: `-L app` -> `needsLabels` flips true -> one resubscribe with `includeLabels: true` -> upserts carry `labels` -> `labelIndex(entries)` feeds `PodsTable labels`. Changing which keys / toggling `--show-labels` while labels stay needed does **not** resubscribe; removing the last label flag resubscribes without `includeLabels`.
- Copy as kubectl: subset -> status line `copy-kubectl-status` shows the refusal; labels -> command includes `-L` / `--show-labels`.
- Cancel (Esc in the filter bar) and clipboard failure keep their CS-06b-1 behaviour (unchanged).

## 5. States & data

| State | Trigger | What user sees | Exit code / IPC error |
|---|---|---|---|
| subset syncing | subset applied, no namespace synced | skeleton / `Syncing…`; previous rows of retained namespaces stay stale (B23) | none |
| subset live | every non-failed namespace synced | merged table with `Namespace` column; `pods-scope` `Pods · namespaces: a, b, c`; `Live · updated Ns ago` | none |
| subset partial failure | >= 1 but not all namespaces failed | live merged table of the rest + `ns-failures` notice (`role="status"`) | per-namespace `IpcError` (`k8s` 403/404 -> hint; `invalid` cap -> message; `config` -> `path: message`) |
| subset all failed | every namespace failed | same failed view as a single watch (`live-status` `Failed`, `filter-server-error` path, first failure) | first part's `IpcError` |
| subset empty | all namespaces synced with 0 pods | existing empty state of the pods view (not changed by 2a) | none |
| subset too large | merged > 2000, or a part tripped the gate | `large-list-warning` with merged count/limit + `load-anyway`; every watch closed | `tooLarge { count, limit }` |
| subset too large after Load anyway | merged > 50 000 | same warning, limit 50000 | `tooLarge` |
| subset reconnecting | any non-failed part reconnecting | `Reconnecting… (retry N)` (max attempt) | none |
| filter error | 7 distinct namespaces, empty/invalid element, bad `-L` | inline filter error naming the limit/element; no watch change | parse error (no IPC) |
| labels not requested | no `-L`/`--show-labels` | frozen columns; no `labels` on the wire | none |
| labels loading | `-L` applied, resubscribe not yet synced | label cells show `—` (`LABEL_MISSING`) | none |
| labels present | upserts carry `labels` | value cells; `Labels` cell `k=v,...` / `<none>` / trailing `…` when truncated | none |
| key absent on a pod | `-L app` and the pod has no `app` | empty cell (`""`) | none |
| Copy refused | subset applied + click Copy as kubectl | `copy-kubectl-status`: refusal naming `namespace` | none |

## 6. Errors & messages

Exact strings (from committed stubs/tests; anything else is "not specified by the frozen contract"):
- Scope label: `Pods · namespaces: web, api, jobs` (comma + space).
- Chips: `-n web,api` (`server`), `-L app,tier` (`local`), `--show-labels` (`local`).
- Status line (existing): `Syncing…`, `Live · updated Ns ago`, `Reconnecting… (retry N)`, `Failed`.
- Large-list warning (existing copy, reused): `⚠ Too many pods — this scope has {count} pods, above the safe limit of {limit}.` and button `Load anyway`.
- `ns-failures` line: `<namespace>: <sanitized hint>` per failed namespace (design.md §App wiring 6). Hint source = `sanitizedHint(err)`: `k8s` -> `hint`; `config` -> `path: message`; otherwise `message`. Never a response body.
- Label table: header `Labels`; header `title` `label <key>`; markers `—` (missing), `…` (truncated), `<none>`, redacted value `***REDACTED***` (as delivered from Rust).
- Parse errors (substring contracts only): subset over cap contains `6`; invalid element: existing ``invalid namespace `<el>` — must be a lowercase RFC 1123 label`` (contains the element and `namespace`); empty element contains `empty`; `-L` problems contain `-L` (missing value / invalid key), `empty`, or `10`. Full wording not specified by the frozen contract beyond those substrings.
- Copy as kubectl refusal for a subset: must contain `namespace`, must not contain `-A`; exact wording not specified by the frozen contract (existing refusal messages use the pattern `cannot build a kubectl command — <reason>`).
- Rust: no new error text; invalid `includeLabels` cannot occur (bool); `validate_namespace` errors per namespace are unchanged.
- Never echoed: label values, namespace lists beyond the elements already shown in the filter bar, response bodies, tokens.

## 7. Security & privacy notes

Zone B (Rust label path, N watches) + C; Zone A not touched (redaction reuses `k8x_core::redact::{is_sensitive_key, REDACTED}` read-only through `describe::is_sensitive_name` made `pub(crate)`). Run `security-reviewer` before merge.
- Pod labels are untrusted (attacker-controlled in a shared cluster): opt-in per subscription (default wire bytes unchanged, `SECRET-LABEL-MARKER` test stays green); `sanitize_capped` on keys/values; caps 32 labels, key 317 chars, value 63 chars, 4096 bytes per pod with `truncated`; values of secret-looking keys redacted (key kept); never logged (no `tracing` of labels or namespace lists); rendered as text nodes with `title` only (`<img onerror>` fixture).
- Namespace lists from filter, paste or deep link are untrusted: RFC 1123 per element, <= 6 distinct, no empty elements; Rust re-validates each (`validate_namespace`); never widened to `-A`.
- Resource amplification: subset cap 6 < per-cluster cap 8 (leaves 2 slots for another window); unwatch-all-before-open; sequential open; superseded run unwatches its partial set; merged threshold 2000 and merged hard cap 50 000; a `tooLarge` view closes every watch. Label bytes worst case after "Load anyway": <= 50 000 rows x 4 KiB per watch.
- Residual (LOW, accepted): `multiView` counts committed rows only, so after "Load anyway" each of <= 6 watches may stage up to Rust `HARD_MAX_ROWS` (50 000) before the merged cap trips (about 300 000 transient rows; with labels on, about 1.2 GiB worst case). Recorded as a **security-review follow-up** (Q9).
- Copy as kubectl output goes to a shell: a subset is refused (no misleading `-A`); `-L` keys are shell-quoted like every value; control characters in any emitted value still refuse.
- RBAC errors per namespace are sanitized `IpcError` text only.
- No new capability/permission; `includeLabels` is a bool with `#[serde(default)]`.

## 8. Out of scope

- Titlebar multi-select namespace picker, column resize/hide (UXR-11), sort by clicking headers / descending, autocomplete from cache, named views, route params for `-L`/`--show-labels` (all CS-06b-2b).
- Per-namespace selectors (`-l`/`--field-selector` are the same for every namespace), per-namespace usage/metrics columns (usage hidden in subset mode), `--show-labels=true|false` forms, `-L` upper-casing of headers, one-command-per-namespace Copy as kubectl.
- Any new IPC command/event, any change to `WATCHES_PER_CLUSTER_CAP`, `PodWatchOptions`, `ListRequest`, `PodRow`, `state.rs`, `watch.rs`, `resources.rs`, `sanitize.rs`, `FilterBar.tsx`, `columns/sort/regex/apply.ts`.
- Label filtering/sorting on `-L` columns (columns are display-only in 2a).
- Labels in other views (inspector keeps its own CS-08a label policy).
- GUI evidence (deferred, see ui-ux.md §8).

## 9. Spec conflicts / open questions

**No open conflicts blocking approval.** Claude's review accepted design.md deviations 1-8 and the Q1-Q9 defaults; recorded here as RESOLVED:

Deviations (design.md §Deviations lists 1-7; item 8 below is the superseded-tests table from design.md §Superseded tests) - all RESOLVED (accepted by Claude):
1. RESOLVED - UXR-12 served by N existing per-namespace watches merged in the UI, **no new IPC** (replaces the ui-shell §5.1 / user-habits #6 expectation of an additive IPC param); RBAC-safe, per-namespace isolation.
2. RESOLVED - `-n a,b` is not valid kubectl: a k8x grammar extension; Copy as kubectl refuses a subset instead of emitting something misleading.
3. RESOLVED - values of secret-looking label keys are redacted (kubectl shows them raw), same policy as the CS-08a inspector.
4. RESOLVED - `liveStore.ts` gains an additive optional `labels` on `PodEntry`; single-subscription semantics untouched.
5. RESOLVED - `describe.rs` `is_sensitive_name` visibility `pub(crate)` only (no behaviour change).
6. RESOLVED - route codec does not carry `-L`/`--show-labels` until CS-06b-2b.
7. RESOLVED - `pod_table.rs` module doc "never labels" becomes "labels only when opted in".
8. RESOLVED - superseded tests S1-S4 (see below) are planner-edited in `[red]`; the implementer must not touch them.

Open questions (design.md §Open questions) - defaults accepted, all RESOLVED:
- Q1 RESOLVED - subset cap **6**, `WATCHES_PER_CLUSTER_CAP` stays 8 (no Zone B `state.rs` change).
- Q2 RESOLVED - rows of a namespace that fails after syncing are **dropped** from the merge, plus an `ns-failures` notice.
- Q3 RESOLVED - values of secret-looking label keys are redacted.
- Q4 RESOLVED - `-L` header text = key **as typed**.
- Q5 RESOLVED - Copy as kubectl **refuses** a subset.
- Q6 RESOLVED - bare `--show-labels` only (no `=true|false`).
- Q7 RESOLVED - `MAX_LABEL_COLUMNS = 10`.
- Q8 RESOLVED - the **same** selectors on every namespace.
- Q9 RESOLVED - the merged hard cap counts **committed rows only**; transient staging memory (about 300 000 rows worst case after "Load anyway") is a security-review follow-up, not a 2a blocker.

Superseded tests (recorded; implementer must not touch):
- S1 `ui/src/lib/filter/parse.test.ts` › "unsupported kubectl flags name the flag": `-L`, `--show-labels` replaced by `--watch-only`, `--no-headers`.
- S2 `ui/src/lib/filter/parse.kubectl.test.ts` › renamed "-w / --watch / --no-headers stay unsupported when typed" (`-L`/`--show-labels` lines replaced by `--watch`/`--no-headers`).
- S3 `ui/src/lib/filter/parse.kubectl.test.ts` › "drops watch/output/credential flags by NAME": pasted `--show-labels -L app` replaced by `--no-headers --show-kind`; `ignored` list updated.
- S4 `crates/k8x-kube/tests/pod_table.rs` `up()` helper: `labels: None` added to the `PodUpsert` literal.

Known gap (deferred to cs-06b-2b): `ui/src/lib/filter/route.ts` `q` guard does not yet reject `labelColumns` / `showLabels` arriving from a deep link. `route.ts` is not in 2a's allowed files and 2a does not encode these fields in the route (deviation 6). cs-06b-2b must add the rejection (or the param) together with the route param for `-L` / `--show-labels`.

Contract ambiguities / test notes found while writing this document (not blocking; none contradict a test):
- A1. Copy-refusal wording, `ns-failures` placement and `ns-failures` visual style are not specified by the frozen contract (tests pin only `role="status"` and text content). ui-ux.md proposes placement; the implementer may adjust within the constraints stated there.
- A2. Existing `large-list-warning` copy offers `Load anyway` even when the limit shown is the 50 000 hard cap (limit 50000 after Load anyway); pressing it would reopen with the same flags. This is existing CS-06 single-watch behaviour (hard max), unchanged; not specified for the subset. Noted for the security/UX review.
- A3. No acceptance test covers: merged rows over 50 000 (B57), synchronous rejection of **every** namespace (B56), usage columns hidden (B54), `liveRef` = merged view (B55), `--show-labels=value` error (B59), "no watch changes" after a 7-namespace error (B58). They remain contract text; reviewer/security review must verify them.
- A4. `labelValue` returns `""` for a key absent from known labels but `—` when the whole label object is unknown; consistent with kubectl (empty cell) and with U5/U7, but a user cannot distinguish "pod has no such label" from an empty-string label value.
- A5. In mock mode the fixture ignores scope, so `-n a,b` shows the same pod set from every namespace and relies on `uid` de-duplication (design.md §Verification); the subset merge is therefore only meaningfully exercised against kind (EVD-1, deferred).
