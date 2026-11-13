# CS-06b-2a — Design: namespace subset (UXR-12) + opt-in labels (`-L` / `--show-labels`)

- **Zone:** **B** (`crates/k8x-kube/src/pod_table.rs`, `crates/k8x-kube/src/describe.rs` — visibility only, `crates/k8x-app/src/watch.rs`, `crates/k8x-app/src/commands.rs`) + **C** (`ui/**`, docs). **Zone A: không chạm** (no capability, no `client.rs`, no `*redact*` file — redaction reuses `k8x_core::redact::{is_sensitive_key, REDACTED}` read-only).
- **Implementer đề xuất:** Claude **Sonnet** (`implementer`) for the Rust layer and `App.tsx` (Zone B + the serialized watch path: unwatch-all-before-open, superseded tokens); the pure layers (`parse.ts`, `liveMulti.ts`, `table/labels.ts`, `PodsTable.tsx`, `kubectl.ts`, `route.ts`, `liveStore.ts`, `api.ts`) can go to a cheap model. Layer order below. `security-reviewer` before merge (Zone B, untrusted labels, N watches).
- **Phụ thuộc:** CS-06 (live table), CS-06b-1 (grammar v2, Copy as kubectl, route codec), CS-H1/H1c (`sanitize_capped`), CS-08a (describe label policy) — all on `ai/cc/p1-integration` (`25be880`).
- **Deps mới:** none (crate or npm).
- **Design gate (DECISIONS #28):** touches `ui/` → `feature.md` + `ui-ux.md` (designer) + `design-review.md` `VERDICT: APPROVED` (Claude) before code. The planner does not write them.

## DECISION — UXR-12 namespace subset (architect ruling, binding)

**A namespace subset is served by N per-namespace pod subscriptions with a hard cap — never `-A` + a local filter.** Users with namespace-scoped RBAC cannot list pods across all namespaces; a subset must work for them.

| Item | Ruling |
|---|---|
| Entry | Filter grammar `-n a,b,c` (`--namespace=a,b,c`, also in paste mode) → `FilterScope { kind: "namespaces", namespaces }`. CLI-first; the titlebar multi-select picker is CS-06b-2b. |
| Cap | **`MAX_NAMESPACE_SUBSET = 6`** distinct namespaces (parse error above). Each subscription is an existing `resource_watch_pods` watch and counts against the **unchanged** per-cluster registry cap `WATCHES_PER_CLUSTER_CAP = 8` (`crates/k8x-app/src/state.rs:24`, shared by every window). 6 leaves 2 slots for another window's live tab on the same cluster (the architect's suggested 8 would leave 0 — a second window would fail with a cap error). See Open question 1. |
| Transport | **No new IPC.** One `watchPods(args)` per namespace with `{ clusterId, namespace: ns, allNamespaces: false, allowLarge, labelSelector?, fieldSelector?, includeLabels? }` — the same selectors on every namespace. Rust re-validates every namespace (`validate_namespace`) and size-gates each watch at 2000 on its own. |
| Open/close order | Serialized on the existing `watchChain`: **unwatch every previous subscription (single or subset) and await each before requesting any new one** (never 2N against the cap); open namespaces **sequentially in input order**; after every await, a superseded `watchToken` → unwatch every subscription opened by this run and stop (no leak, the remaining namespaces are never requested). |
| Merge / dedupe | `lib/liveMulti.ts`: one CS-06 `LiveState` per namespace, driven by the **unchanged** `subscribe`/`applyBatch`; merged rows = union of non-failed parts in part order, **dedupe by `uid`, first part wins**; render order unchanged (`rowsOf` → namespace, name). A resubscribe on the same cluster keeps each namespace's committed rows until its own new `resyncDone` (CS-06 rule per part). |
| Error isolation | A namespace that fails — async `status: failed` (403/404…) or a **synchronous** `watchPods` rejection (per-cluster cap, invalid) — becomes a **failed part**: its rows leave the merge, every other namespace keeps streaming, and `ns-failures` (`role="status"`) lists `<namespace>: <sanitized hint>`. Only when **every** namespace failed does the view fail like a single watch (`live-status` "Failed", existing `filter-server-error` path, first failure). If every `watchPods` call was rejected synchronously, the existing single-watch view-error path runs with the first error. |
| UXR-10 over the merged set | Rust gates each watch alone, so the UI gates the **merged** set: merged committed rows `> 2000` (`MERGED_LARGE_LIST_THRESHOLD`) and not `allowLarge` → view `tooLarge { count: merged, limit: 2000 }`; a part that tripped Rust's own gate → view `tooLarge` with `count` = Σ (part `count` or rows). On a `tooLarge` view the App **unwatches every part** (no watch keeps streaming). **"Load anyway"** reopens **every** namespace with `allowLarge: true`; even then the merged set is capped at `MERGED_HARD_MAX_ROWS = 50 000` (mirrors Rust `HARD_MAX_ROWS`) → `tooLarge`. |
| Status aggregation | `liveMulti.ts` header, rules 1–8 (tooLarge > merged threshold > merged hard cap > idle/all-failed > syncing > reconnecting (max attempt) > live > stopped). `synced` = every non-failed part synced. |

## Sự thật đã kiểm (code at `25be880`)

1. `WatchPodsRequest` has one `namespace: Option<String>`; `resource_watch_pods` = one watch (`crates/k8x-app/src/commands.rs:315`). Registry cap `WATCHES_PER_CLUSTER_CAP = 8` per cluster across windows (`state.rs:24`, `SubscriptionRegistry::new`); only `resource_watch_pods` inserts into `state.watches` (logs use their own registry).
2. `PodUpsert` = `{uid, resourceVersion, createdAt, row}`; `pod_table.rs` header promised "never labels"; old test `crates/k8x-kube/tests/pod_table.rs` asserts `SECRET-LABEL-MARKER` never reaches the wire on the default path ⇒ labels must be **opt-in** and the default bytes unchanged.
3. `PodUpsert { … }` is built literally in `crates/k8x-kube/tests/pod_table.rs:66` (one helper) ⇒ adding a field supersedes one line. `PodWatchOptions { threshold, allow_large }` is built literally in `tests/pod_table_watch.rs:74,103` ⇒ **not** extended; the label flag goes through the new `watch_pod_table_with(…, include_labels, …)` instead.
4. specta-serde 0.0.13 turns `#[serde(skip_serializing_if = "Option::is_none")]` into an optional TS field in the Serialize phase — verified by `just gen-types`: `PodUpsert_Serialize.labels?: PodLabels`, `WatchPodsRequest_Deserialize.includeLabels?: boolean`. Every existing UI upsert literal (10 App tests, `api.ts` mock) still type-checks.
5. `describe.rs` already has the label/annotation policy: `KeyValue {key, value}`, `MAX_LABELS = 64`, secret-looking keys → `REDACTED` via private `is_sensitive_name` (= `k8x_core::redact::is_sensitive_key` + `pass|pwd|jwt|dsn|_key|-key|.key|auth`). `sanitize::sanitize_capped(s, max_chars)` cuts with `…`.
6. UI: `liveStore.ts` is single-subscription (`applyBatch` drops other ids); `App.tsx` `startWatch` holds one `subRef`, serialized by `watchChain` + `watchToken` (CS-18a M1); `buildArgs`/`serverKey` decide resubscribe (`App.tsx:201–222`). `App.kubectl.test.tsx` compares watch args with `toEqual` ⇒ `includeLabels` must be **absent** unless true.
7. Frozen assertions touched: `parse.test.ts:138` (`-n a -n b` is an error — kept), `parse.test.ts:144`, `parse.kubectl.test.ts:115` and `:175–189` (`-L`/`--show-labels` unsupported/ignored — superseded), `route.test.ts` `ROUTE_PARAMS` `toEqual` (not touched: no new route param in 2a).
8. CS-16b palette `loadObjects` reads `rowsOf(liveRef.current)` when the live tab covers the request — in subset mode `liveRef` must point at the merged view (rows the user sees).

## Frozen interfaces (stubs committed in `[red]`)

### Rust — `crates/k8x-kube/src/pod_table.rs` (Zone B)

```rust
pub const MAX_ROW_LABELS: usize = 32;
pub const MAX_ROW_LABEL_KEY_CHARS: usize = 317;   // 253 prefix + '/' + 63
pub const MAX_ROW_LABEL_VALUE_CHARS: usize = 63;
pub const MAX_ROW_LABELS_BYTES: usize = 4096;      // Σ key.len() + value.len() per row

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodLabels { pub items: Vec<KeyValue /* describe::KeyValue */>, pub truncated: bool }

pub struct PodUpsert {
    pub uid: String, pub resource_version: String, pub created_at: Option<String>, pub row: PodRow,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub labels: Option<PodLabels>,                  // NEW, additive; None ⇒ omitted from the wire
}

#[must_use] pub fn pod_labels(pod: &Pod) -> PodLabels;
impl PodTableSync { #[must_use] pub fn with_labels(max_rows: u32) -> Self; }   // new() unchanged (no labels)
pub async fn watch_pod_table_with(
    conn: &ClusterConnection, req: &ListRequest, opts: PodWatchOptions,
    include_labels: bool, out: tokio::sync::mpsc::Sender<PodWatchUpdate>,
) -> Result<(), K8xError>;   // watch_pod_table(c,r,o,out) ≡ watch_pod_table_with(c,r,o,false,out)
```

### Label policy (frozen) — `pod_labels`

In `BTreeMap` (raw key) order: key → `sanitize_capped(key, 317)`; value → `REDACTED` when the **raw** key is secret-looking (`describe::is_sensitive_name`, made `pub(crate)`), else `sanitize_capped(value, 63)`; stop with `truncated = true` when 32 items are taken and more remain, or when adding the next entry would push `Σ key.len() + value.len()` over 4096 bytes; a per-field cut (`…`) is **not** `truncated`; no labels → `PodLabels::default()`. Never panics, never logs (no `tracing` of labels anywhere). With `with_labels`, **every** upsert carries `Some(..)` (a pod without labels → `Some(default)`, so the UI can tell "none" from "not requested").

### Rust — `crates/k8x-app` (Zone B)

```rust
pub struct WatchPodsRequest { …, pub allow_large: bool,
    #[serde(default)] pub include_labels: bool }        // NEW; absent ⇒ false
```
`resource_watch_pods` passes `request.include_labels` to `pod_table::watch_pod_table_with` (one-line change in the feed spawn). No other command/event change; `WATCHES_PER_CLUSTER_CAP` unchanged.

### UI — grammar (`ui/src/lib/filter/parse.ts`)

```ts
export type FilterScope =
  | { kind: "namespace"; namespace: string } | { kind: "all" }
  | { kind: "namespaces"; namespaces: string[] };          // NEW: 2..6 distinct, input order
export type FilterAst = { …CS-06b-1…; labelColumns?: string[]; showLabels?: true };  // absent at default
export const MAX_NAMESPACE_SUBSET = 6;
export const MAX_LABEL_COLUMNS = 10;
export function scopeNamespaces(scope: Exclude<FilterScope, { kind: "all" }>): string;  // "web" | "a,b"
export function needsLabels(ast: FilterAst): boolean;      // labelColumns non-empty || showLabels
```

- **`-n` / `--namespace` value with a `,`:** split on `,`; an empty element → error containing `empty`; each element must be an RFC 1123 label (existing message ``invalid namespace `<el>` — …``); de-duplicate (first wins); 1 distinct → `{kind:"namespace"}`; > 6 distinct → error containing `6`. Conflicts unchanged (`-n` twice, `-n` with `-A` → error). A value without `,` keeps the CS-06 path byte-for-byte.
- **`-L` / `--label-columns`:** value inline (`=`) or the next token; missing → error naming the flag as typed; split on `,`; empty element → error containing `empty`; every key must match the existing `LABEL_KEY_RE` (error contains `-L`); merged across repeats, de-duplicated, input order; > 10 → error containing `10`.
- **`--show-labels`:** bare only (idempotent); `--show-labels=…` → error naming the flag (value not echoed).
- **Paste mode:** `-L`, `--label-columns`, `--show-labels` move from the ignore sets to the supported set (same rules as typed). `-w`, `--watch`, `--no-headers`, `--show-kind`… stay ignored.
- **Chips:** … `sort` → `output` → `{key:"labelColumns", label:"-L " + keys.join(","), source:"local"}` → `{key:"showLabels", label:"--show-labels", source:"local"}`. Scope chip for a subset: `-n a,b` (`server`).
- `hasServerPart` unchanged (a subset is a scope ⇒ true; labels ⇒ no server part). `needsLabels` is **not** a server part but is part of the App's server key (toggling it resubscribes; changing which keys does not).

### UI — Copy as kubectl / route

- `toKubectl`: subset scope → `{ ok:false, message }` containing `namespace` (never `-A`, never one namespace). `-L <keys joined ",">` (shell-quoted) then `--show-labels`, after `-o wide`.
- `toRouteQuery`: subset → `ns=a,b,c` (decoded through `-n a,b,c`, same caps). `labelColumns`/`showLabels` are **not encoded** in 2a (route param = CS-06b-2b; the round-trip invariant excludes ASTs with label fields until then).

### UI — stores

- `liveStore.ts` (additive, otherwise frozen): `PodEntry.labels?: PodLabels`; an upsert with `labels` stores them, without → the key is **absent**.
- `liveMulti.ts` (new): `MERGED_LARGE_LIST_THRESHOLD = 2000`, `MERGED_HARD_MAX_ROWS = 50_000`, `NsOpen`, `NsPart`, `MultiLiveState`, `NsFailure`, `MultiView`, `MultiViewOptions`, `initialMultiState()`, `subscribeMulti(state, clusterId, opened)`, `applyMultiBatch(state, batch, now)`, `multiView(state, opts)` — full contract in the file header.

### UI — label columns

- `lib/table/labels.ts` (new): `LABELS_HEADER = "Labels"`, `LABEL_MISSING = "—"`, `LABEL_TRUNCATED = "…"`, `labelValue(labels, key)`, `labelsText(labels)`, `labelIndex(entries)` — contract in the file header.
- `PodsTable.tsx`: prop `labels?: PodsLabelColumns = { keys, showAll, index }` — after `Age`, before the CS-15 actions column; `-L` header = key as typed (`title="label <key>"`), cell `pod-label-<pod name>-<key>`; `--show-labels` header `Labels`, cell `pod-labels-<pod name>`; text + `title` only.

### UI — adapter (`api.ts`)

`WatchPodsArgs.includeLabels?: boolean` — callers omit it unless `true`; Tauri request sends `includeLabels: args.includeLabels === true`; mock mode attaches `labels: { items: [{ key: "app", value: <name minus its last two "-" segments> }], truncated: false }` only when `true`.

### UI — App wiring (`App.tsx`)

1. `buildArgs` → a **list** of args: subset → one per namespace (order kept); otherwise one (CS-06 rules). `includeLabels: true` is added to every args object **only** when `needsLabels(ast)`.
2. `serverKey(ast) = JSON.stringify([scope, labelSelector, fieldSelector, needsLabels(ast)])`.
3. `startWatch` → serialized N-watch open/close per §DECISION (unwatch all previous first; sequential open; superseded token unwatches every sub opened by the run; synchronous rejection of one namespace → `NsOpen { error }`; all rejected → existing view-error path with the first error).
4. Subset mode: reducer gains `subscribeMulti` / batch routing to `applyMultiBatch`; render state = `multiView(multi, { allowLarge }).live` (same derived-render code as CS-06: status line, skeleton, stale, `filter-server-error`, `large-list-warning` + `load-anyway`); `liveRef` = that merged state (palette cache, fact 8). A `tooLarge` merged view unwatches every part once.
5. `pods-scope` = `Pods · namespaces: a, b, c`; `Namespace` column shown for a subset.
6. `ns-failures` (`role="status"`): shown when ≥ 1 namespace failed and not all did; text `<namespace>: <sanitizedHint(error)>` per failure (React text only).
7. `PodsTable labels` = `needsLabels(appliedAst) ? { keys: labelColumns ?? [], showAll: showLabels === true, index: labelIndex(entries) } : undefined` — passed to `PodsUsageTable`, which already forwards every `PodsTable` prop (no edit there).
8. Subset mode: CS-17 `usageArgs = null` (usage columns hidden — one metrics list per namespace is a follow-up; never an all-namespaces metrics call for a subset).
9. `onBatch` may dispatch every batch to both the single store and the subset store — each drops batches of a subscription it does not own (liveStore §8.4 rule / `applyMultiBatch` same-reference rule).

### Test ids (new, frozen)

`ns-failures`, `pod-label-<pod>-<key>`, `pod-labels-<pod>`.

## Deviations (có chủ đích)

1. ui-shell §5.1 / user-habits #6 expected UXR-12 as an **additive IPC param** ("`resource_list_pods` frozen chỉ nhận 1 ns → thêm command/tham số"). Ruling instead: **no new IPC** — N existing watches merged in the UI (RBAC-safe, per-namespace isolation, zero Rust watch-loop change).
2. `-n a,b` is **not** valid kubectl — a k8x extension of the shared grammar; Copy as kubectl refuses it instead of emitting something kubectl would misread.
3. Label values of secret-looking keys are **redacted** (kubectl shows them raw) — same policy as the CS-08a inspector.
4. `liveStore.ts` (frozen CS-06) gains an **additive** optional `labels` on `PodEntry`; single-subscription semantics untouched.
5. `describe.rs` `is_sensitive_name` visibility → `pub(crate)` (no behaviour change).
6. Route codec does not carry `-L`/`--show-labels` until CS-06b-2b.
7. `pod_table.rs` module doc "never labels" → "labels only when opted in".

### Superseded tests (edited by the planner in `[red]`; implementer must not touch)

| File | Change | Why |
|---|---|---|
| `ui/src/lib/filter/parse.test.ts` › "unsupported kubectl flags name the flag" | list `-L`, `--show-labels` → `--watch-only`, `--no-headers` | both are supported now |
| `ui/src/lib/filter/parse.kubectl.test.ts` › "-L / --show-labels / -w stay unsupported when typed" | renamed "-w / --watch / --no-headers stay unsupported when typed"; `-L`/`--show-labels` lines → `--watch`/`--no-headers` | same |
| `ui/src/lib/filter/parse.kubectl.test.ts` › "drops watch/output/credential flags by NAME" | pasted `--show-labels -L app` → `--no-headers --show-kind`; `ignored` list updated accordingly | `-L`/`--show-labels` are honoured in paste mode; intent (names kept, values never) unchanged |
| `crates/k8x-kube/tests/pod_table.rs` `up()` helper | `labels: None` added to the `PodUpsert` literal | additive field |

## Mini threat model (Zone B)

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| Pod labels (cluster) | untrusted, attacker-controlled in a shared cluster | **opt-in** per subscription (`includeLabels`, default false; default wire bytes unchanged); `sanitize_capped` per key/value (bidi/zero-width/control → U+FFFD); caps 32 labels, key 317 / value 63 chars, 4 KiB per row (one watch after "Load anyway": ≤ 50 000 × 4 KiB ≈ 200 MiB); values of secret-looking keys → `REDACTED`; **never logged**; UI renders text nodes only (`<img onerror>` test). |
| Namespace list from filter / paste / deep link | untrusted | parse: RFC 1123 per element, ≤ 6, no empty elements; Rust re-validates each (`validate_namespace` — path-injection guard CS-05 M1); never widened to `-A`. |
| N subscriptions | resource amplification | cap 6 < per-cluster cap 8; serialized open; **unwatch all before opening any**; superseded run unwatches its partial set; merged threshold 2000 + merged hard cap 50 000; tooLarge ⇒ every watch closed. **Residual (LOW):** `multiView` counts COMMITTED rows only, so after "Load anyway" each of ≤ 6 watches may stage up to Rust `HARD_MAX_ROWS` (50 000) before the merged cap trips — transient worst case ≈ 300 000 rows (+ ≤ 4 KiB labels each ≈ 1.2 GiB with labels on). Bounded, opt-in twice (Load anyway + labels); counting staging in the merged cap is Open question 9. |
| RBAC errors per namespace | sanitized `IpcError` (no body) | isolated per namespace; text shown is `hint`/`message` only (`sanitizedHint`), React-escaped. |
| `includeLabels` IPC arg | untrusted bool | `#[serde(default)]`; no other new arg; all CS-06 validation unchanged. |
| Copy as kubectl for a subset | output goes to a shell | refused (no misleading `-A`); `-L` keys shell-quoted like every value. |

## Acceptance tests (committed, red — counts in tasks.md)

Rust: `crates/k8x-kube/tests/pod_labels.rs`, `crates/k8x-kube/tests/pod_table_labels_watch.rs` (kind), `crates/k8x-core/tests/wire_watch_labels.rs`.
UI: `ui/src/lib/filter/parse.subset.test.ts`, `ui/src/lib/filter/kubectl.subset.test.ts`, `ui/src/lib/liveMulti.test.ts`, `ui/src/lib/liveStore.labels.test.ts`, `ui/src/lib/table/labels.test.ts`, `ui/src/lib/api.watch.labels.test.ts`, `ui/src/components/PodsTable.labels.test.tsx`, `ui/src/App.subset.test.tsx`.

**Feasibility (planner):** a throwaway reference implementation (not committed) touching only the Allowed files of tasks.md turned every acceptance test green with all old tests green (UI 1052/1052, `tsc` + `eslint` clean; Rust `just check` green) — the interfaces above are sufficient as frozen.

## Evidence plan (docs/agent/04-evidence.md, DECISIONS #32)

- **EVD-cs-06b-2a-1** (GUI) — `deferred (pre-demo)`: kind with namespaces `a` (allowed) / `b` (RBAC-denied user): `-n a,b,kube-system` merged table + `ns-failures` for `b`; `-L component --show-labels`; "Load anyway" over 2000 merged rows.
- **EVD-cs-06b-2a-2** — `just it pod_table_labels_watch` log on kind (labels on every upsert when opted in, none otherwise).
- **EVD-cs-06b-2a-3** — `just check` + `just ui-check` + `BASE_REF=25be880 just guard` logs.

## Open questions (không chặn; mặc định trong ngoặc)

1. Subset cap: **6** with the per-cluster cap unchanged at 8 (default), or 8 + raise `WATCHES_PER_CLUSTER_CAP` to 16 (Zone B `state.rs`, review)?
2. Rows of a namespace that fails **after** syncing: **dropped from the merge** + `ns-failures` (default — what is shown is live) or kept stale?
3. Redact values of secret-looking label keys: **yes** (default, matches inspector) or kubectl parity?
4. `-L` header text: **key as typed** (default) or kubectl's upper-cased form?
5. Copy as kubectl for a subset: **refuse** (default) or emit one command per namespace?
6. `--show-labels=true|false` forms: **bare only** (default).
7. `MAX_LABEL_COLUMNS = 10` (default).
8. Subset + `-l`/`--field-selector`: the **same** selectors on every namespace (default — no per-namespace selectors).
9. Merged hard cap counts committed rows only (**yes** in 2a — simple, matches the per-watch CS-06 rule) or also each part's open staging set (tighter transient bound — candidate for CS-06b-2b / security-review follow-up)?
