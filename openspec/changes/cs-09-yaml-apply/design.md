# CS-09 — YAML view/edit + dry-run diff + SSA apply: design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-15. Base `6881009` (integration). Binding inputs: DECISIONS #11 (Monaco
> only for YAML), #28 (design gate), #29/#34 (window connection, agents never switch cluster), #31 (capped bodies,
> approved direct deps), #36 (no icon libs), #37/#38 (agent gate before CS-19/20); 03-security (`fetch_capped`, no
> `Client::request`, never log bodies/Secret values); CS-08b-2 (capped GET + secret-safe decode), CS-13a (GVR from
> discovery), CS-11 (window ownership, cleanup hooks, frozen-test evolution). kube-core 5.0.0 `Request::patch` /
> `PatchParams` read 2026-11-15. Everything under "Frozen" is pinned by the committed acceptance tests.

- Zone: **B** (09-1) + **C** (09-2). No Zone A code.
- Implementer: 09-1 → OpenCode (cheap model) on the frozen interfaces, escalate to Claude Sonnet after 2 CI
  failures; 09-2 → OpenCode after the design gate (`feature.md` + `ui-ux.md` approved).
- New dependencies: **NONE** in this change. Two maintainer questions (Q1 YAML codec, Q2 Monaco) — §1, §8.

## 0. Zones, split, implementer routing

| Stage | Part | Zone | Implementer |
|---|---|---|---|
| **09-1** | `crates/k8x-kube/src/manifest.rs` — ResourceRef validation/paths, capped view + normalization + Secret masking, document parse/render/prepare, SSA dry-run/apply over a private capped PATCH sender, conflict/invalid mapping, `ManifestSession` tickets | B | OpenCode on `ai/oc/cs-09-1-manifest` (stacked on this branch), after the design gate |
| 09-1 | `crates/k8x-app/src/{manifest.rs,state.rs,lib.rs,commands.rs}` — 3 commands + 2 cleanup hooks | B | same branch |
| **09-2** | `ui/src/lib/manifest/manifest.ts`, `ui/src/components/yaml/ManifestEditor.tsx`, registry + keybinding, App wiring (`y`, `yaml` activity tab) | C | OpenCode on `ai/oc/cs-09-2-ui`, stacked on 09-1 green, after the design gate |

No Zone A part: the connection is `ClusterConnection::client()`; `client.rs`, `auth/*`, `kubeconfig/*`, capabilities
and `tauri.conf.json` are untouched (a textarea needs no CSP change; Monaco would — Q2).

## 1. Dependencies and the format decision

- **Rust YAML codec — Q1 (maintainer).** No YAML crate is a direct dependency. `serde-saphyr 2.1.1`
  (MIT OR Apache-2.0) is already compiled into k8x through `kube-client` (default features `serialize`,
  `deserialize`, `comments`; `cargo tree -i serde-saphyr -e features` 2026-11-15). Using it from `k8x-kube` would be
  a new *direct* dependency (same class as `http-body`, DECISIONS #31): one line in `crates/k8x-kube/Cargo.toml`
  (+ workspace entry), no new `[[package]]` in `Cargo.lock` (only k8x-kube's dependency list gains a name). Its
  `Budget` limits alias/anchor/depth/event counts (billion-laughs). **Not added here.**
- **Fallback that lets 09-1 proceed (D1):** every manifest string on the wire is format-neutral `text` +
  `format: ManifestFormat`. 09-1 renders **pretty JSON** (2-space) and parses **JSON** (`serde_json`). JSON is
  valid YAML 1.2 and a valid `application/apply-patch+yaml` body, so the wire, the SSA request and every frozen
  test stay unchanged when YAML lands; tests read texts back with `parse_manifest_text` and never pin `format`.
  If Q1 is approved before or during 09-1: `parse_manifest_text` uses `serde_saphyr` with a `Budget`
  (aliases 0 — anchors/aliases rejected, depth ≤ `MAX_MANIFEST_DEPTH`, single document), `render_manifest`
  emits YAML, `format = yaml`; the planner first adds 3 YAML-specific tests (alias/anchor rejection, multi-document
  rejection, YAML round trip incl. the escaping rule) — the implementer does not write them.
- **UI editor — Q2 (maintainer).** `monaco-editor` and `monaco-yaml` (both MIT; `monaco-yaml` pulls `yaml` (ISC)
  and VS Code language-service packages) are in the locked stack (02-conventions, ADR-007) but **not** in
  `ui/package.json`. Versions are not pinned here (no registry access while planning; pin at approval). Adding
  them also needs: web workers (Vite `?worker` imports; Tauri CSP `worker-src`/`blob:` in `tauri.conf.json` =
  **Zone A**), a lazy chunk (JS core budget ≤ 400 KB gz, PLAN §ADR-007). **09-2 ships a plain `<textarea>` + a
  pure-TS line diff** (no dependency); Monaco + `diffEditor` becomes **09-3** after Q2 (or folds into CS-13).
- Diff: no Rust diff crate in the lockfile (`similar` absent) ⇒ the diff is computed in the UI (`lineDiff`).

## 2. Architecture and decisions

```
UI (C)                                k8x-app (B, glue)                       k8x-kube::manifest (B)
 y / palette resource.editYaml
  → yaml activity tab (main zone)
  → ManifestEditor: viewManifest ───► resource_manifest_view(clusterId,target) ─► view_manifest: 1 capped GET → normalize → render
  textarea edit → "Review changes"
  → dryRunManifest ─────────────────► resource_manifest_dry_run(window, req) ──► ManifestSession::dry_run:
                                       conn = state.connections[clusterId]        validate → parse → prepare_apply_body
                                                                                  → capped GET live → capped PATCH dryRun=All
  diff live→result (lineDiff)                                                     → Ready{ticketId}|Conflict|Invalid
  Apply → confirm dialog
  → applyManifest({clusterId,ticketId}) ► resource_manifest_apply(window, req) ─► ManifestSession::apply: take ticket → PATCH (same body/force)
 conflict → owners list → "Override field owners…" → confirm → forced dry-run → diff → Apply → confirm (2nd)
```

- **D1 — Format-neutral wire** (§1).
- **D2 — Window-pinned connection (#29/#34).** Commands use `state.connections[clusterId]` (cloned `Arc`, lock
  released before await); never a new client, kubeconfig `current-context` or `kubectl`. The UI passes the yaml
  tab's **pinned** cluster; a stale tab (window switched cluster) must not offer Review/Apply (ui-ux; see §4.3).
- **D3 — Generic GVR backend, pods-first UI.** `ResourceRef {group, version, resource, namespace?, name}` works for
  any kind (path only changes; validated per T1). 09-2 wires `y` for the pods table + palette; the generic
  `ResourceTable` keeps its "not available" hint (follow-up: one handler + `gvr` arg, additive).
- **D4 — Display normalization.** View, dry-run `live`/`result` and apply `text` go through the SAME
  `normalize_for_display`: remove `metadata.managedFields` + `metadata.resourceVersion`; keep `status`, uid,
  timestamps (useful, identical on both diff sides). serde_json has no `preserve_order` in this workspace ⇒ keys are
  sorted (deterministic; `apiVersion, kind, metadata, spec, status` happen to sort well).
- **D5 — Secrets are view-only and masked.** Masked when the target is core `v1/secrets` OR the body is
  `v1`/`Secret`: every value of `data` and `stringData` and the `kubectl.kubernetes.io/last-applied-configuration`
  annotation (it carries the plaintext data) become `"<masked>"` (keys kept). No reveal in this slice (a reveal needs
  its own confirm + never-log/agent rules — out of scope). Dry-run/apply refuse a Secret by **target GVR** and by
  document `kind` before any request: applying a masked document would overwrite real data, and dropping keys under
  SSA would delete keys k8x owns.
- **D6 — Apply body.** From the parsed document: require `apiVersion == target.api_version()`, non-empty `kind`,
  `metadata.name == target.name`; namespace absent ⇒ target's, different ⇒ error (cluster-scoped: must be
  absent); strip `APPLY_STRIPPED_METADATA` (managedFields, resourceVersion, uid, creationTimestamp, generation,
  selfLink, deletionTimestamp, deletionGracePeriodSeconds) and top-level `status`. **No `resourceVersion`
  precondition**: SSA already reports a field changed by another manager as a 409 conflict, and one 409 kind keeps
  the UX simple (residual R2: a field previously owned only by k8x can be overwritten silently — the dry-run diff,
  taken right before apply, shows the live value).
- **D7 — SSA semantics recorded.** k8x applies the full edited object with `fieldManager=k8x`: it becomes
  (co-)owner of every field it sends; removing a line does not remove a field another manager owns. The dry-run
  diff (live vs server result) is the truth the user confirms. **Consequence:** with `force=false`, changing ANY
  field whose value is owned by another manager conflicts — including Update managers (`kubectl-create`,
  `kubectl-edit`, `kubectl-client-side-apply`, Helm, controllers). For pods most fields are controller-owned or
  immutable (422), so "Override field owners…" (D9) is an everyday path, not an exception (Q6).
  `fieldValidation=Strict` (kubectl default): unknown
  or duplicate fields are 422 errors, not silently dropped.
- **D8 — Confirm bound to the diff (tickets).** A successful dry-run issues a **single-use ticket** holding window,
  cluster, target, the exact compact-JSON body and the `force` flag; `apply` takes only `{clusterId, ticketId}`,
  so it applies exactly what was diffed, with the same `force`. Tickets: TTL 10 min, 4/window, 16/process (over a
  cap evict the window's oldest, then the process-wide oldest), dropped on window reload/destroy and cluster
  disconnect/reconnect-replace. Foreign window/cluster/connection, unknown ⇒ the same static error, nothing sent,
  nothing consumed; expired ⇒ the same static error, nothing sent, and the ticket is discarded. Every apply attempt
  with a valid ticket consumes it. **Connection + epoch binding (security review round 1, M1/L1):** `dry_run` and
  `apply` take the `Arc<ClusterConnection>`; the ticket stores its identity (`Weak`, `ptr_eq`) and `apply` refuses
  any other connection. The session keeps a per-window and a per-cluster epoch bumped by `close_window` /
  `close_cluster`, captured when the dry-run starts; issuing a ticket whose epoch changed is refused (static error,
  no ticket). The IPC layer re-checks `state.connections[clusterId]` after the dry-run and `revoke`s on mismatch.
- **D9 — Conflicts and force.** 409 with `details.causes[].reason == "FieldManagerConflict"` ⇒ `Conflict`
  (≤ 64, causes of other types skipped): `field` sanitized/capped 512 chars; `manager` = the quoted token after
  `conflict with "` in the cause message when it is printable ASCII without `"`/`\`, ≤ 128 chars — else `None`;
  the rest of the message is never read into output. No ticket on Conflict. Force = a new dry-run with
  `force: true` (UI: only after a "Override field owners…" confirm), diff, then the normal Apply confirm ⇒ two
  explicit confirms. A 409 without such causes ⇒ `K8s{Conflict}` error (static hint).
- **D10 — 422.** `Invalid{causes}` (≤ 64): `field` (sanitized/capped, optional) + `reason` = the cause `reason` if it
  is a `status_reason_token`, else `"Invalid"`. Cause `message` (echoes values) is never returned.
- **D11 — Caps.** 2xx bodies ≤ 4 MiB (`MAX_MANIFEST_RESPONSE_BYTES`, CS-08b-2 precedent), error bodies ≤ 64 KiB
  (`MAX_ERROR_BODY_BYTES`), edited text ≤ 1 MiB (checked before parsing, UI and backend), depth ≤ 64, rendered text
  > 1 MiB ⇒ `editable: false`. One `MANIFEST_TIMEOUT` (15 s) per request covering send + read + decode.
- **D12 — Escaping.** Cluster strings may hold bidi/invisible/control characters (Trojan-source). `render_manifest`
  writes every char that `sanitize::neutralize_char` maps to U+FFFD, plus U+2028/U+2029, as `\uXXXX` (surrogate
  pairs above U+FFFF) — lossless, and the textarea never shows a raw override char.
- **D13 — Command.** `resource.editYaml`: title `Edit YAML`, category `Resource`, when `clusterConnected`,
  **`mutating: true`** (the editor can apply), **`agentAllowed: false`** (no MCP/ACP/agent path; A1 gate),
  args `POD_ARGS`, `cliEquivalent: null`. Key `y` (tableFocus, handledBy view).
- **D14 — CLI-first deviation.** No `k8x get … -o yaml` / `k8x apply --dry-run` in this change: the CLI has no
  window/ticket/confirm model and reads the user's context, which needs its own design (#29 for CLI). Follow-up.

## 3. Frozen interfaces — Rust

### 3.1 `k8x_kube::manifest` (`crates/k8x-kube/src/manifest.rs`) — pinned by `tests/manifest.rs`

```rust
pub const MANIFEST_TIMEOUT: Duration = Duration::from_secs(15);
pub const MAX_MANIFEST_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_MANIFEST_TEXT_BYTES: usize = 1024 * 1024;
pub const MAX_MANIFEST_DEPTH: usize = 64;
pub const FIELD_MANAGER: &str = "k8x";
pub const SECRET_MASK: &str = "<masked>";
pub const LAST_APPLIED_ANNOTATION: &str = "kubectl.kubernetes.io/last-applied-configuration";
pub const DISPLAY_STRIPPED_METADATA: [&str; 2] = ["managedFields", "resourceVersion"];
pub const APPLY_STRIPPED_METADATA: [&str; 8];          // D6
pub const MAX_CONFLICTS: usize = 64; pub const MAX_INVALID_CAUSES: usize = 64;
pub const MAX_FIELD_PATH_CHARS: usize = 512; pub const MAX_MANAGER_CHARS: usize = 128;
pub const TICKET_ID_PREFIX: &str = "m-"; pub const MAX_TICKET_ID_LEN: usize = 64;
pub const MANIFEST_TICKET_TTL: Duration = Duration::from_secs(600);
pub const MANIFEST_TICKETS_PER_WINDOW_CAP: usize = 4; pub const MANIFEST_TICKETS_CAP: usize = 16;
pub const MAX_CLUSTER_ID_CHARS: usize = 253; pub const MAX_OBJECT_NAME_LEN: usize = 253;

#[serde(rename_all = "camelCase", deny_unknown_fields)]            // Serialize + Deserialize, specta
pub struct ResourceRef { pub group: String, pub version: String, pub resource: String,
                         pub namespace: Option<String>, pub name: String }
impl ResourceRef {
    pub fn validate(&self) -> Result<(), K8xError>;   // T1; IpcValidation naming the field
    pub fn collection_path(&self) -> String;          // /api/v1[/namespaces/<ns>]/<res> | /apis/<g>/<v>[…]/<res>
    pub fn api_version(&self) -> String;              // "v1" | "<g>/<v>"
    pub fn is_secret(&self) -> bool;                  // group "" && version "v1" && resource "secrets"
}
#[serde(rename_all = "camelCase")] pub enum ManifestFormat { Json, Yaml }
pub struct ManifestView { text, format, masked: bool, editable: bool, kind: String, api_version: String } // manual Debug
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManifestDryRunRequest { cluster_id: String, target: ResourceRef, text: String, force: bool }  // manual Debug
impl ManifestDryRunRequest { pub fn validate(&self) -> Result<(), K8xError>; } // clusterId → target → text cap
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManifestApplyRequest { cluster_id: String, ticket_id: String }   // no force at apply time
pub struct FieldConflict { manager: Option<String>, field: String }
pub struct InvalidCause { field: Option<String>, reason: String }
#[serde(tag = "type")] pub enum DryRunOutcome {                   // manual Debug (no texts)
    Ready { ticket_id /* "ticketId" */, live: String, result: String, format, changed: bool, force: bool },
    Conflict { conflicts: Vec<FieldConflict> }, Invalid { causes: Vec<InvalidCause> } }
#[serde(tag = "type")] pub enum ApplyOutcome {                    // manual Debug (no text)
    Applied { text: String, format }, Conflict { conflicts }, Invalid { causes } }

pub fn parse_manifest_text(text: &str) -> Result<serde_json::Value, K8xError>;
pub fn render_manifest(value: &serde_json::Value) -> Result<String, K8xError>;
pub fn normalize_for_display(target: &ResourceRef, value: &mut serde_json::Value) -> bool;  // true = masked
pub fn prepare_apply_body(target: &ResourceRef, doc: serde_json::Value) -> Result<serde_json::Value, K8xError>;
pub async fn view_manifest(conn: &ClusterConnection, target: &ResourceRef, timeout: Duration)
    -> Result<ManifestView, K8xError>;

pub struct ManifestOwner { pub window_label: String, pub cluster_id: String }
pub struct ManifestLimits { pub tickets_per_window: usize, pub tickets_total: usize, pub ticket_ttl: Duration } // Default = consts
pub struct ManifestSession { /* private */ }          // Debug, Default
impl ManifestSession {
    pub fn new() -> Self; pub fn with_limits(limits: ManifestLimits) -> Self;
    pub async fn dry_run(&self, conn: &ClusterConnection, owner: ManifestOwner, request: &ManifestDryRunRequest,
                         timeout: Duration) -> Result<DryRunOutcome, K8xError>;
    pub async fn apply(&self, conn: &ClusterConnection, window_label: &str, request: &ManifestApplyRequest,
                       timeout: Duration) -> Result<ApplyOutcome, K8xError>;
    pub fn close_window(&self, window_label: &str) -> usize; pub fn close_cluster(&self, cluster_id: &str) -> usize;
    pub fn len(&self) -> usize; pub fn is_empty(&self) -> bool;
}
```

Rules (all pinned unless marked):

| Topic | Rule |
|---|---|
| Validation (T1) | group `""` or DNS-1123 subdomain ≤ 253 (lowercase); version, resource = DNS-1123 label ≤ 63; namespace via `resources::validate_namespace`; name 1..=253 bytes of ASCII graphic chars except `/ % ? # \`, not `.`/`..` (RBAC names with `:` are valid). Messages name the field, never contain control/bidi chars (escaped preview at most). Validation happens before ANY request. |
| View | ONE `GET <collection>/<name>` (no query) via `discovery::fetch_capped(.., CappedGet::Get(name), None, MAX_MANIFEST_RESPONSE_BYTES)`; decode into `serde_json::Value` (a full object is needed — unlike pod_spec, there is no narrow decode; the size cap bounds memory); `normalize_for_display`; `render_manifest`; `kind`/`apiVersion` sanitized ≤ 253 chars; `editable = !masked && text.len() <= MAX_MANIFEST_TEXT_BYTES`. |
| Errors | `FetchError::Kube(e)` ⇒ `map_kube_error(&e, "get" \| "patch", <resource>, ns)` (hint names verb, resource, namespace); `TooLarge` ⇒ `K8s{Unknown,"response too large"}` (`discovery::response_too_large`); `Read`/decode ⇒ `K8s{Unknown,"invalid response"}`; over `timeout` ⇒ `K8s{Unknown,"timeout"}`. Never Display of a source error; never the server `message`. |
| Parse | size check BEFORE parsing (`IpcValidation` naming `text` and "1 MiB"); one document; top-level object; depth ≤ 64; error text static + `line L, column C` (serde_json `line()`/`column()`), never the parser Display (it echoes values). |
| Dry-run | `request.validate()`; `owner.cluster_id == request.cluster_id` (else `IpcValidation` naming `clusterId`); parse; `prepare_apply_body`; capped GET live (`"get"` errors); ONE PATCH built with `kube::core::Request::new(collection).patch(name, &PatchParams::apply("k8x").validation(Strict)[.dry_run()][.force()], &Patch::Apply(&body))` ⇒ query exactly `dryRun=All&fieldManager=k8x&fieldValidation=Strict` (forced: `dryRun=All&force=true&fieldManager=k8x&fieldValidation=Strict`), `Content-Type: application/apply-patch+yaml`, JSON body; sent with `Client::send` and read by a **private capped reader** in `manifest.rs` (2xx ≤ 4 MiB, 4xx/5xx ≤ 64 KiB — same loop as `fetch_capped`, but 409/422 bodies are decoded with a narrow private `Status` shape for `details.causes`; never `Client::request`, never typed `Api::patch`). 2xx ⇒ normalize both live and result, `changed = live != result` (as `Value`), issue the ticket. |
| Apply | validate ticket id (non-blank, ≤ 64) then take the ticket (window + cluster + TTL) — refusals: `IpcValidation("unknown or expired apply ticket")`, zero requests, ticket kept; PATCH with the ticket's body + force flag and query `fieldManager=k8x&fieldValidation=Strict` (`force=true&…` when forced); 2xx ⇒ `Applied{text}` (normalized server response). |
| Debug/logs | Manual `Debug` on `ManifestView`, `ManifestDryRunRequest`, `DryRunOutcome`, `ApplyOutcome` (no text). Tracing: ticket ids, GVR, ns, name, outcome kind, byte counts — never text/bodies/URLs/tokens. |

### 3.2 `k8x-app` (`crates/k8x-app/src/manifest.rs`) — commands (registered; bindings committed in `[red]`)

| Command | Args | Returns | Rules |
|---|---|---|---|
| `resource_manifest_view` | `clusterId`, `target: ResourceRef` | `ManifestView` | `target.validate()` first; `state.connections[clusterId]` (NotFound if absent); `view_manifest(.., MANIFEST_TIMEOUT)` |
| `resource_manifest_dry_run` | `window`, `request: ManifestDryRunRequest` | `DryRunOutcome` | `request.validate()` first; connection as above; `state.manifests.dry_run(conn, {window.label(), clusterId}, ..)` |
| `resource_manifest_apply` | `window`, `request: ManifestApplyRequest` | `ApplyOutcome` | ticket id non-blank ≤ 64; connection by `request.cluster_id`; `state.manifests.apply(conn, window.label(), ..)` |

`AppState.manifests: Arc<ManifestSession>` (eager). Hooks: `manifest::stop_window_manifest_tickets(&app, &label)` next
to both `port_forward::stop_window_port_forwards` calls in `lib.rs`; `crate::manifest::stop_cluster_manifest_tickets`
next to both `stop_cluster_port_forwards` calls in `commands.rs`. `error.rs` Conflict hint: drop "(SSA conflict
guidance lands in CS-09)" (not pinned).

## 4. Frozen interfaces — TypeScript (09-2, Zone C)

### 4.1 `ui/src/lib/manifest/manifest.ts` — pinned by `manifest.test.ts`

`ResourceRef`, `DryRunArgs {clusterId,target,text,force}`, `ApplyArgs {clusterId,ticketId}`; `viewManifest(clusterId,
target)`, `dryRunManifest(args)`, `applyManifest(args)` (exact args; typed `IpcError` rethrown verbatim; mock mode:
view = fixture from `MOCK_PODS` as pretty JSON `{apiVersion:"v1",kind:"Pod",metadata:{name,namespace},…}`
(`format:"json"`, editable, not masked), unknown pod ⇒ 404 `IpcError` like `describePod`; dry-run/apply reject
`{kind:"invalid", message: MANIFEST_NEEDS_DESKTOP}` = "Editing YAML needs the k8x desktop app."); `podManifestRef`;
`MAX_MANIFEST_TEXT_BYTES = 1 MiB`; `textBytes` (UTF-8); `MAX_DIFF_LINES = 20000`; `lineDiff` (LCS, `del` before
`add`, trailing `\n` ignored, `""` = no lines, over the cap ⇒ `{lines: [], truncated: true}`); `conflictText`
(`"<field> — managed by <manager>"` / `"… — managed by another field manager"`); `invalidText` (`"<field>: <reason>"` /
`"<reason>"`).

### 4.2 Registry / keybinding (frozen-contract evolution, planner edits)

- `resource.editYaml` appended LAST in `COMMAND_IDS` (23 ids) with the D13 descriptor.
- Keybinding `{ key: "y", command: "resource.editYaml", when: "tableFocus", handledBy: "view" }` appended after
  `shift+f` (cheat sheet row `Y` / `Edit YAML`). PodsTable already maps `y` → `"yaml"`; App passes
  `rowActions.yaml`, so the "YAML (y) is not available yet" hint disappears in App (PodsTable alone keeps it).

### 4.3 `ui/src/components/yaml/ManifestEditor.tsx` — pinned by `ManifestEditor.test.tsx`

Props `{clusterId, target, loadManifest?, dryRun?, apply?}` (defaults = the adapter). Pinned ids/strings:

| Element | Id | Behaviour |
|---|---|---|
| root | `manifest-editor` | always |
| loading | `manifest-loading` | first load |
| text | `manifest-text` (`<textarea>`) | value = view text; `readOnly` when `!editable` |
| read-only note | `manifest-readonly` | when `!editable`; masked ⇒ text mentions "masked" |
| review | `manifest-review` "Review changes" | absent when `!editable`; disabled until the text differs from the loaded/applied text, and while over the byte cap (`manifest-too-large` shown) |
| diff | `manifest-diff` with `manifest-diff-line` items (`data-op` = same/add/del) | after a changed `ready`; any edit removes diff + Apply |
| no change | `manifest-no-changes` | `ready` with `changed: false`; no Apply |
| apply | `manifest-apply` "Apply" → `manifest-apply-confirm` (`role="dialog"`, names the object) with `manifest-apply-confirm-ok` / `-cancel` | only OK calls `apply({clusterId, ticketId})`; then `manifest-status` (`role="status"`) contains "Applied", textarea = applied text |
| conflicts | `manifest-conflicts` (items = `conflictText`) + `manifest-force` → `manifest-force-confirm` (`role="dialog"`) + `manifest-force-confirm-ok` | OK ⇒ dry-run with `force: true`; Apply still needs its own confirm |
| invalid | `manifest-invalid` (items = `invalidText`) | no Apply |
| error | `manifest-error` (`role="alert"`, `errorText` of the `IpcError`) | load / dry-run / apply rejections |

Not pinned (ui-ux decides, implementer tests): layout, copy beyond the pinned strings, the forced-apply warning
wording, an Inspector "YAML" button, a "Reload" action, the stale-tab lock (a `yaml` tab whose pinned cluster is not
the window's connected cluster shows the text read-only with a note — an optional `locked?: string | null` prop is
the suggested shape), focus handling, and that the textarea disables spellcheck/autocorrect.

App: `rowActions.yaml` dispatches `resource.editYaml` (source `menu`); the handler opens (or focuses) a `yaml`
activity in the **main** zone, pinned to the window's cluster + the pod's namespace, target `pod/<name>` (title
`YAML · pod/<name>`), body `<ManifestEditor clusterId={activity.clusterId} target={podManifestRef(ns, name)} />`.

## 5. Acceptance tests (committed `[red]` in `847e28f`)

| File | Tests | Red on stubs |
|---|---|---|
| `crates/k8x-kube/tests/manifest.rs` | 28 (25 unit/fake-API + 3 `e2e_kind_manifest_*`) | 22 fail; `frozen_constants`, `wire_shapes`, `debug_never_prints_document_text` pass (frozen in stub); e2e skip |
| `ui/src/lib/manifest/manifest.test.ts` | 7 | 7 fail |
| `ui/src/components/yaml/ManifestEditor.test.tsx` | 7 | 7 fail |
| `ui/src/lib/commands/registry.test.ts` (1 new + 2 evolved), `registry.goto.test.ts` (1 evolved), `keybindings.test.ts` (1 evolved), `cheatsheet.test.ts` (1 evolved) | 6 | 6 fail |
| `ui/src/App.inspector.test.tsx` (1 evolved) | 1 | fails (no YAML tab) |

Total **49** (Rust 28, UI 21). Verified 2026-11-15: `cargo nextest -p k8x-kube -E 'binary(manifest)'` 22 fail /
6 pass; rest of k8x-kube 448/448; `vitest run` all suites: exactly these 21 fail; `tsc`, `eslint`,
`cargo fmt --check`, `cargo clippy --workspace --all-targets -D warnings` clean.
Test support change: `tests/support/mod.rs` routes may be keyed `"<METHOD> <path>"` (method-specific wins) and
`Seen` records `content_type` (other suites unaffected, 448/448).

**Superseded / evolved merged tests (planner edits, reasons):**
- `App.inspector.test.tsx` "y shows a not-available hint and opens nothing" (CS-08a freeze, evolved by CS-10b/CS-11)
  → "y opens a YAML tab for the selected pod in the main zone" (D13, §4.2).
- `registry.test.ts` "the only mutating commands are resource.shell and resource.portForward" → + `resource.editYaml`;
  "only switchContext and toggleTerminal are closed to agents" → + `resource.editYaml`.
- `registry.goto.test.ts` (CS-16b freeze, evolved by CS-10b/CS-11: 22 ids / 4 agent-forbidden) → 23 ids / 5.
- `keybindings.test.ts` frozen P1 table → + `["y", "resource.editYaml", "view"]`.
- `cheatsheet.test.ts` Table section → + `["Y", "Edit YAML"]` (last; declaration order).
- Unaffected (checked): `PodsTable.select.test.tsx` (renders PodsTable without a `yaml` action — hint still shows),
  `rowKeys.test.ts` (pure, `notAvailableHint("yaml")` unchanged), `activity.test.ts` (`YAML · deploy/api` unchanged),
  `ResourceTable*` (keeps its hint, D3), palette tests (no title enumeration).

e2e: `just kind-up`, then `just it "-E 'test(e2e_kind_manifest)'"` — per-test namespaces `k8x-e2e-yaml-*`
(recreated, deleted with `--wait=false`): ConfigMap view → dry-run adding `data.extra` (an unowned field — changing
`mode` would conflict with `kubectl-create`, D7) → live unchanged → apply (`kubectl` sees the new
value, `k8x` among managers); conflict seeded with `kubectl apply --server-side --field-manager=e2e-other` ⇒
`Conflict` naming `e2e-other` (seeded with `--force-conflicts`), forced dry-run + apply wins; Secret view masked +
dry-run refused. No image pulls. **Fixtures NOT smoke-checked on kind by the planner** (fix commit after `3ffa956`).

## 6. Mini threat model (Zone B)

| # | Input / asset | Trust | Threat | Control |
|---|---|---|---|---|
| T1 | IPC `ResourceRef` / requests | untrusted webview | path injection (kube-core does not percent-encode), context/cluster smuggling | per-field validation before any request; `deny_unknown_fields`; connection by `clusterId` from window state only |
| T2 | Cluster choice | window state | applying to a cluster the user does not see; agent hopping (#34) | `state.connections[clusterId]`; tickets bound to window + cluster + connection identity (`ptr_eq`) + window/cluster epoch (in-flight dry-run cannot outlive a disconnect, replace or reload); stale-tab lock (UI); `resource.editYaml` `agentAllowed:false`; no MCP/ACP path (A1) |
| T3 | Secret values | cluster data | display, logs, agents, accidental write-back | masked view (data, stringData, last-applied); Secrets view-only by GVR and kind; manual Debug; never logged; no agent path |
| T4 | Confirm integrity | user intent | applying something other than what was diffed; force without consent | single-use ticket with exact body + force; apply has no body/force args; force only via a second dry-run behind its own confirm, then the Apply confirm |
| T5 | Resource exhaustion | API server / webview | huge objects, huge edits, alias bombs (YAML), deep nesting, ticket hoarding | 4 MiB / 64 KiB / 1 MiB caps; depth 64; (Q1) saphyr `Budget` aliases 0; tickets 4/window, 16/process, TTL 10 min, compact bytes |
| T6 | Errors / logs | — | echo of server `message`, cause messages, parser snippets with values | static/token errors; cause `field` + `reason` token only; parser line/column only; MARKER tests |
| T7 | Display spoofing | cluster strings | bidi/invisible chars reorder or hide YAML in the editor | lossless `\uXXXX` escaping (D12); UI renders text only (textarea / text nodes) |
| T8 | RBAC | API server | confusing failures | 403 ⇒ static hint naming verb (`get`/`patch`), resource, namespace; no retry |

Residuals (accepted, recorded): **R1** any first-party webview can view/apply on any connected `clusterId` (same as
logs/exec/port-forward). **R2** no `resourceVersion` precondition (D6). **R3** full-object apply makes k8x co-owner
of every sent field (D7). **R4** a `Value` of up to 4 MiB is fully decoded for view/dry-run (bounded by the cap; no
narrow decode is possible for a generic editor). **R5** A1 gate: before CS-19/20, `resource_manifest_*` joins the
explicit agent-exclusion allowlist.

## 7. Evidence plan

- EVD-cs-09-1: `just it "-E 'test(e2e_kind_manifest)'"` log — mandatory.
- EVD-cs-09-2: `just check` + `just ui-check` + `just guard` logs — mandatory.
- EVD-cs-09-3: GUI video ≤ 90 s (y → YAML tab → edit → Review → diff → Apply confirm → applied; conflict + override;
  Secret masked read-only) — `deferred (pre-demo)` per DECISIONS #32.

## 8. Open questions

- **Q1 (maintainer, non-blocking for 09-1 code):** approve `serde-saphyr 2.1.1` (MIT OR Apache-2.0, already in
  `Cargo.lock` via kube-client) as a direct dependency of `k8x-kube` for YAML parse/render with a `Budget`? If yes:
  DECISIONS entry + 03-security "approved direct deps" line (Zone A, spec owner) + `integrity-ack`; the planner adds
  the 3 YAML tests. If no: k8x edits JSON (valid YAML) until a later decision.
- **Q2 (maintainer):** approve `monaco-editor` + `monaco-yaml` (MIT; transitive `yaml` ISC + VS Code language
  service packages) for 09-3, including the Zone A CSP change for workers in `tauri.conf.json` and a lazy chunk?
  Versions to pin at approval.
- **Q3 (maintainer):** Secrets view-only + masked with no reveal in P1 — OK? (A reveal/edit flow for Secrets would be
  its own slice with confirm, never-log and agent rules.)
- **Q4 (maintainer):** ticket TTL 10 min, 4/window, 16/process; edit cap 1 MiB; no `resourceVersion` precondition (D6).
- **Q5 (spec owner, at merge):** `docs/vi/design/ipc-contract.md` section for `resource_manifest_*`; optional
  03-security line "SSA writes only through `manifest.rs` capped PATCH sender" (Zone A).
- **Q6 (maintainer):** accept that SSA `force=false` makes "Override field owners…" the common path for fields last
  written by `kubectl create/edit`, Helm or controllers (D7), or consider a kubectl-edit-style Update path later?
