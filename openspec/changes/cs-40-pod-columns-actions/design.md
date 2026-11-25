# CS-40 — Design: pod columns (Ports, CPU/MEM, Logs) and the pod row menu

- **Zone:** B for slice 40-1 (`crates/k8x-kube/*`, `ui/src/lib/bindings.ts` regenerated); C for 40-2 and 40-3 (UI only). `security-reviewer` required before merging 40-1 (Zone B); not required for 40-2/40-3 (no I/O, no IPC, no settings; the Claude review checks §5).
- **Implementer:** Sonnet `implementer` (cheap-model lane is closed, #54). Lanes: 40-1 `rust`, 40-2 and 40-3 `ui` (one after the other: both edit `App.tsx`).
- **New dependencies:** NONE. **New IPC:** NONE (every action reuses an existing App entry point).
- **Binding decisions:** #36 (Icon contract), #40 (typed delete confirm), #53 (taste), #55 (safe cluster), #57 (icon-first), CS-17 Q7 (reversed by D2, see proposal), CS-29a (usage sort pattern), CS-35 (RowMenu).
- **Research (DATA, not spec):** `docs/vi/research/freelens-ux-deep.md` §2, §9; deviations listed in `ui-ux.md` §9.

## 1. Coordination and rebase points

CS-39 (adds `onPortQuickForward` and the App helper) and CS-38 (icon actions) land **before** the CS-40 implementation slices; the spec below is written against the current base `69ed27b` and names where it will have to rebase.

| Hot file | Region (base `69ed27b`) | Who else touches it | Rebase action |
|---|---|---|---|
| `ui/src/App.tsx` | `availableColumns` ~4815 (`usagePossible`) | nobody | 40-2 edits in place |
| | `PodsUsageTable` mount ~5013-5038 (props `columns`, `onOpenLogs`, `rowMenu`) | CS-38 38-3 does not touch props here | 40-2 adds `portsColumn` + ports sort; 40-3 adds `rowMenu.pod` |
| | `rowMenuConfig` ~1291 | CS-35 only | 40-3 adds `pod: { safeCluster: windowSafe, onAction }` |
| | `openLogs` ~3673, `openExecTab` ~3285, `startPfFlow` ~3568, `startForward` ~3477 | **CS-39 adds the `onPortQuickForward` helper next to `startForward`** | 40-3 calls CS-39's helper by name; if CS-39 named it differently, adapt the call only (the menu payload `{kind:"portQuick", container, port}` is ours and does not change) |
| | density/refresh/yaml buttons ~4887-5191 | CS-38 38-2 | no overlap |
| `ui/src/components/PodsTable.tsx` | trailing Logs `<td>` ~949-960 | **CS-38 38-3 turns the button into `IconButton`** | 40-2 wraps the (already converted) cell and its `<th>` in `isVisible("logs")`; keep CS-38's button markup untouched |
| | `columnsFor` / `BASE_COLUMNS` / `USAGE_*` ~90, ~301-322 | CS-38 38-3 touches imports only | 40-2 owns these |
| `ui/src/components/list/RowMenu.tsx` | whole file | CS-38 keeps menu items as text (K4) | 40-3 adds icons to the four pod items using CS-38's `Icon` names (`logs`, `shell`, `port-forward`, `copy`); if CS-38 renamed any, follow its `ICON_NAMES` |
| `ui/src/components/icons/Icon.tsx` | — | CS-38 38-1 | CS-40 adds **no** icon |

`App.tsx` is a hot file: only slices 40-2 then 40-3 edit it for this change; no parallel change may touch the same regions.

## 2. Backend — `PodRow` (slice 40-1, Zone B)

File: `crates/k8x-kube/src/resources.rs` (mapping is pure; `list_pod_rows` and the watch feed already call `pod_row`).

```rust
pub const MAX_POD_PORTS: usize = 32;
pub const MAX_POD_CONTAINERS: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "UPPERCASE")]
pub enum PortProtocol { Tcp, Udp, Sctp }            // wire "TCP" | "UDP" | "SCTP"

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodPortRow { pub container: String, pub name: Option<String>, pub port: u16, pub protocol: PortProtocol }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum PodContainerState { Running, Waiting, Terminated, Unknown }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodContainerRow { pub name: String, pub state: PodContainerState }

// PodRow gains (existing fields unchanged):
//   pub ports: Vec<PodPortRow>,
//   pub containers: Vec<PodContainerRow>,
//   pub default_container: Option<String>,   // wire: defaultContainer
```

Mapping rules (all pinned by `crates/k8x-kube/tests/pod_row_ports.rs`):

1. **Ports:** `spec.containers` only (init and ephemeral containers excluded), spec order, at most `MAX_POD_PORTS` kept (the first ones). `containerPort` (i32) → `u16` via `u16::try_from`; `0`, negatives and `> 65535` are dropped (no clamping). Protocol: absent → `Tcp` (Kubernetes default); exactly `"TCP"`/`"UDP"`/`"SCTP"` accepted; anything else (including lower case) → the port is dropped. `name` and `container` go through `sanitize_capped(_, MAX_POD_TEXT_CHARS)`.
2. **Containers:** `spec.containers` in spec order, at most `MAX_POD_CONTAINERS`. `state` comes from the matching `status.containerStatuses[].state` (`running` / `waiting` / `terminated`); no matching status or an empty state → `Unknown` (never `Running`). Names sanitised and capped as above. `ready` keeps counting every container (unchanged).
3. **`default_container`:** the `kubectl.kubernetes.io/default-container` annotation when it names a listed (kept) main container, else the first kept main container, else `None`. Same rule as `log_stream::containers_of`; do not import from `log_stream`, duplicate the few lines (that module is a different DTO). The annotation value is sanitised and capped like any name.
4. No `unwrap`/`expect`/`panic!`/indexing in production code; no new dependency; no `unsafe`.

**Wire (P8).** On the TS side the three fields must be optional so existing `PodRow` literals in tests keep compiling: serialise empty vectors as absent (`#[serde(default, skip_serializing_if = "Vec::is_empty")]`) and mark them `#[specta(optional)]`; `default_container` and `PodPortRow.name` are `Option` but specta emits them required on the Serialize side, so they carry `#[specta(optional)]` only (serde unchanged: JSON still has `null`; adding `skip_serializing_if` makes the Serialize/Deserialize TS variants disagree and breaks `tsc` in `App.tsx`). If `just gen-types` cannot produce `ports?: PodPortRow[]`, stop and take OQ-2 (do not hand-edit `bindings.ts`). `ui/src/lib/bindings.ts` is regenerated by `just gen-types`, never edited by hand. The acceptance test `wire_shape_is_camel_case_with_upper_case_protocols` pins the non-empty JSON shape (`name: null` is kept for a nameless port).

Other `PodRow { .. }` literals that must gain the new fields (mechanical, integrity-ack I-6, no assertion changes): `crates/k8x-core/tests/wire.rs:62`, `crates/k8x-kube/tests/pod_table.rs:70`.

Cost: a 5 000-pod list with 3 containers and 2 ports each adds roughly 5 000 × (3 × ~40 B + 2 × ~60 B) ≈ 1.2 MB of JSON before the existing coalescing; the caps bound the worst case (≤ 16 containers, ≤ 32 ports per pod).

## 3. UI — columns (slice 40-2)

### 3.1 Column ids, labels, state (`ui/src/lib/table/podColumns.ts`)

```ts
export const POD_COLUMN_IDS = ["status","name","namespace","ready","restarts","cpu","mem","ports","node","ip","age","logs"] as const;
POD_COLUMN_LABELS = { …, cpu: "CPU", mem: "MEM", ports: "Ports", logs: "Logs" }   // menu labels
NUMERIC_POD_COLUMNS: unchanged ["restarts","cpu","mem","age"]                   // pinned by numeric.test.ts
```
- `HIDEABLE_POD_COLUMNS` = all but `name` (so `ports` and `logs` are hideable).
- `logs` is an icon column: it has **no resize handle and no stored width** (`setColumnWidth` returns the same state for `logs`; `normalizeColumnState` drops a `widths.logs`). Its table header is the existing visually-hidden `Actions` text; the menu label is `Logs`.
- The header contract comment ("the actions column is NOT managed here") is updated: only the label columns and the row-menu column stay unmanaged.
- Defaults: nothing hidden (D3). `EMPTY_COLUMN_STATE` is still `{}`.
- Persistence is unchanged: per-tab state and saved views go through `normalizeColumnState`; an old saved `hidden: ["cpu"]` stays valid, and an old state without `ports`/`logs` simply shows them. The implementer greps `lib/views.ts` and `lib/columnPrefs.ts` for hard-coded id lists; a hit is a stop-and-report, not a free edit.

### 3.2 `podPorts.ts` (frozen; stub committed with the red tests)

Pure helpers, signatures in the file: `portsCellText`, `portsTooltip`, `firstPort`, `comparePorts(a, b, dir)`, `portsFilterStrings`, `tcpPorts`, constant `MAX_PORTS_IN_CELL = 4`. Rules are the assertions of `podPorts.test.ts`: distinct by (port, protocol), TCP bare and other protocols suffixed, `+K` suffix beyond 4, em dash and `"No declared ports"` for none, `null` last in both sort directions, plain strings only.

### 3.3 `PodsTable` (opt-in, P2)

```ts
export type PodsPortsColumn = { sortable?: { sort: "asc" | "desc" | null; onSort: () => void } };
// new optional prop on PodsTable:
portsColumn?: PodsPortsColumn;
```
- **Absent → no Ports column** (every frozen header-list test stays green). Present → a `Ports` header after `MEM` (after `Restarts` when there are no usage columns), before `Node`, unless `columns.hidden` contains `ports`. Left-aligned, not numeric. `HEADER_COLUMN_ID` is built from `POD_COLUMN_LABELS`, so adding the labels maps `Ports`; the `logs` label must not become a header (the Logs column keeps `Actions`).
- Cell: `<td data-testid="pod-ports-<pod.name>" title={portsTooltip(pod.ports)}>` with a truncating inner div (`max-w-[12rem]`) holding `portsCellText(pod.ports)`; `pod.ports` may be absent (old payload) → `—`.
- Sort: with `sortable`, the header wraps its text in `<button type="button" data-testid="pods-sort-ports">` (same `sortButtonClass`), the `<th>` carries `aria-sort` from `sortable.sort`. Rows are sorted by the **caller** (App), exactly like the CS-29a usage sort: `comparePorts` on `pod.ports`, `null` last in both directions, stable. At most one of {kubectl `--sort-by` + column sort, usage sort, ports sort} is active; choosing one clears the other two (the App already clears the kubectl sort when a usage sort starts — extend that rule, do not add a second mechanism). `SORTABLE_COLUMNS` and the filter grammar are **not** changed (pinned by `sort.desc.test.ts:81`).
- Resize: `ports` gets a handle like every base column; `logs` never does.
- **Logs column:** the existing trailing cell/header (rendered when `onOpenLogs` is given) is shown only when `isVisible("logs")`. Default visible.
- **Usage headers:** `USAGE_CPU_HEADER = "CPU"`, `USAGE_MEM_HEADER = "MEM"` (names kept so constant-based tests adapt; literal-text tests are I-2). Header `title`: `"Requires metrics-server"` (new exported `USAGE_UNAVAILABLE_HEADER_TITLE`) when `usage.state?.state === "unavailable"`; otherwise the existing `USAGE_*_HEADER_TITLE`. Cells already render `—` + a reason title through `usageCell` (including `state === null` → "metrics not loaded"); unchanged.

### 3.4 `PodsUsageTable` (D2)

`usage` is passed to `PodsTable` **whenever `usageArgs !== null`**: `{ state: view.state, index: view.index, elapsedMs }` (state `null` until the first result). `usageArgs === null` (idle, or subset view — App passes `null` there) → no usage columns, no poller (unchanged). The notice (`pods-usage-notice` + Dismiss), the truncated note and the polling/refresh machinery are untouched. `view.everAvailable` no longer gates the columns (it still gates the notice).

### 3.5 Filter (`ui/src/lib/filter/apply.ts`)

`columnsOf(row)` appends `portsFilterStrings(row.ports)`. The doc comment lists ports among the matched columns. Typed column terms (`matchColumn`, `lib/filter/columns.ts`) are **not** extended (a `ports:` column filter is out of scope). Negation semantics are unchanged: `!8080` excludes pods with a matching port and keeps pods without ports (`apply.ports.test.ts`). The implementer runs `apply.test.ts` and `columns.test.ts`; a failure there means a numeric term now collides with a port and goes to the planner as an ack, never a test edit.

### 3.6 Columns menu and `App.tsx` (`availableColumns`, ports sort)

```ts
const availableColumns = HIDEABLE_POD_COLUMNS.filter((id) => {
  if (id === "namespace") return showNamespace;
  if (id === "cpu" || id === "mem") return !subsetMode;   // was: !subsetMode && liveActivity !== null (the menu only mounts with a live tab)
  return true;                                            // ports, logs, node, ip, …
});
```
`PodsColumnsMenu` itself needs no change (it iterates `available` and `POD_COLUMN_LABELS`; its frozen contract text stays valid). App adds the ports sort state (`podsPortsSort: { key: dedupeKey; dir } | null`, scoped to the live tab like `podsUsageSort`), the sorted rows, and `portsColumn={{ sortable }}` on the `PodsUsageTable` mount.

## 4. UI — pod row menu (slice 40-3)

### 4.1 Frozen types (`ui/src/components/list/RowMenu.tsx`)

```ts
export type PodMenuState = "running" | "waiting" | "terminated" | "unknown";
export type PodMenuModel = {
  containers: readonly { name: string; state: PodMenuState }[];   // main containers, spec order (PodRow.containers ?? [])
  defaultContainer: string | null;                                // PodRow.defaultContainer ?? null
  ports: readonly PodPort[];                                      // PodRow.ports ?? []
  safeCluster: boolean;
};
export type PodMenuAction =
  | { kind: "logs"; container?: string }                         // no container = the viewer's default
  | { kind: "shell"; container: string }
  | { kind: "portQuick"; container: string; port: number }
  | { kind: "portDialog" };

// RowMenuProps gains (optional, P2):  pod?: PodMenuModel;  onPodAction?: (a: PodMenuAction) => void
// RowMenuConfig gains:                pod?: { safeCluster: boolean; onAction: (a: PodMenuAction, pod: { namespace: string; name: string }) => void | Promise<void> }
// RowMenuButton gains:                pod?: PodMenuModel   (PodsTable builds it from the row + rowMenu.pod.safeCluster)
```
`RowMenuAction` and the existing `onAction` contract are unchanged; Open / Copy name / Delete keep using `onAction`. **Without `pod` the menu is byte-identical to today** (`RowMenu.test.tsx` untouched).

### 4.2 Item rules (pod mode)

| Order | Item (testid) | Rule |
|---|---|---|
| 1 | Logs (`row-menu-logs`) | Always enabled. `containers.length ≤ 1` → direct, click = `{kind:"logs"}`. More → submenu, parent has `aria-haspopup="menu"` + `aria-expanded`. Sub-items `row-menu-logs-<container>`: label `<name>` (+ ` (default)` when `name === defaultContainer`), status dot `data-state=<state>`, state also as visually hidden text, click = `{kind:"logs", container}`. Every main container is listed, any state (a crashed container's logs are the point). |
| 2 | Shell (`row-menu-shell`) | `safeCluster` → `aria-disabled="true"`, no submenu, reason `row-menu-reason-shell` = "Safe cluster: shell is blocked (Settings › Clusters)"; click does nothing. Else running = containers with `state === "running"`: 0 → `aria-disabled` + reason "No running container"; 1 → direct `{kind:"shell", container}`; ≥ 2 → submenu `row-menu-shell-<container>` (running only). No RBAC check (P4). |
| 3 | Port forward (`row-menu-portforward`) | `tcpPorts(ports)` empty → item **omitted** (not disabled). Else submenu: one item per TCP port `row-menu-portforward-<port>-<proto>` (label `8080/TCP http`) → `{kind:"portQuick", container, port}`; then a separator and `row-menu-portforward-dialog` "Forward…" → `{kind:"portDialog"}`. Allowed on a safe cluster (#55). |
| 4 | Open (`row-menu-open`) | unchanged (`onAction("open")`) |
| 5 | Copy name (`row-menu-copyName`) | unchanged |
| 6 | Delete (`row-menu-delete`) | unchanged: text, destructive tone, RBAC via `access.get`, `aria-disabled` + `row-menu-reason-delete`, typed `delete` confirm (#40) in the existing dialog |

Icons (#57): Logs `logs`, Shell `shell`, Port forward `port-forward`, Copy name `copy` — `<Icon>` (CS-38 names) before the label; Open and Delete are text only. A parent item with a submenu shows a trailing indicator drawn as a CSS border triangle (no glyph, no extra text node). Testids are looked up **by exact string equality only**; container and port names are cluster data and are never interpolated into a selector (`querySelector`) anywhere.

### 4.3 Keyboard and focus

- Every menu level is its own `role="menu"` element; submenus are rendered inside the parent item's `role="none"` wrapper (in-tree, no portal; the CS-35 popover already floats).
- The key handler reads **`event.target`**, finds the closest `[role="menu"]` and navigates only that level's own items (never a global `querySelectorAll`): ArrowDown/ArrowUp wrap inside the level, so top-level arrows never walk into an open submenu and submenu arrows never leave it.
- ArrowRight on an item with a submenu opens it and focuses its first item; on any other item it does nothing. A click event on a parent item (pointer, Enter or Space) toggles the submenu and, when opened, focuses its first item. Pointer opens on **click only** (no hover-open).
- ArrowLeft, or Escape, inside a submenu closes **that submenu only**, returns focus to its parent item, and calls `stopPropagation` (Escape must not reach the top-level handler). Escape at the top level calls `onClose` (existing; `RowMenuButton` returns focus to the trigger).
- Initial focus stays "first enabled item" (Logs).

### 4.4 App wiring (slice 40-3; **no new IPC**)

`rowMenuConfig.pod = { safeCluster: windowSafe, onAction }` where `onAction(action, pod)`:

| Action | Existing entry point |
|---|---|
| `logs` | `openLogs(pod, action.container)` (container absent → the viewer picks the default) |
| `shell` | re-check `windowSafe` (defence in depth; the backend remains the authority, #55) then `openExecTab({ namespace, pod: name, container, shell: DEFAULT_EXEC_SHELL }, clusterId)` |
| `portQuick` | CS-39's `onPortQuickForward(container, port)` helper (`startForward(flow, port, 0)`, bound 127.0.0.1, no new request shape). A rejection propagates: `PodsTable` shows `Port forward failed: <typed message>` in the existing `row-action-hint` (`role="status"`, cleared after `ROW_HINT_MS`) — text only |
| `portDialog` | `startPfFlow(pod, trigger, focusBack)`; the dialog stays unchanged (OQ-7) |

`PodsTable` calls `rowMenu.pod.onAction(action, {namespace, name})`, awaits a returned promise and routes a rejection to `showHint(...)`; the menu closes before the action runs (existing `RowMenuButton` behaviour), focus returns to the trigger unless the action opened a dock tab or dialog that takes focus.

## 5. Security and threat model (Zone C slices; 40-1 Zone B)

| Threat | Handling |
|---|---|
| Untrusted cluster text (container/port names, annotation value) reaching the UI | Rust sanitises + caps every string (`sanitize_capped`); UI renders text nodes and `title` only; `portsTooltip` returns plain text; tests with `<img>` / `<b>` names. No `dangerouslySetInnerHTML` |
| Selector injection through names | Exact-equality lookups only; no name in any selector or `RegExp`; red test with `a"],[data-testid]<img …>` |
| Oversized / hostile pod specs | `MAX_POD_PORTS` 32, `MAX_POD_CONTAINERS` 16, per-string cap 253; `u16::try_from`, no indexing, no panics; tests for 100 ports / 40 containers / out-of-range ports |
| Safe-cluster bypass (#55) | UI disables Shell and re-checks `windowSafe` in App; the backend guard remains the authority. Port forward stays allowed by decision #55 (read-only data path, bound 127.0.0.1, `localPort 0` = OS-chosen free port) |
| Shell without RBAC check | Accepted (P4/OQ-3): the API server enforces `pods/exec`; a denied exec surfaces as the existing shell-tab error. Same call as Inspector Shell, no new attack surface |
| Accidental destructive action | Delete stays text, destructive tone, typed confirm (#40); no icon-only destructive item |
| Secret exposure | Only names/ports/states are added to the wire; no env, no args, no image |
| Logging | Nothing new is logged; no request bodies |

## 6. Pinned tests: what the new behaviour touches

**Integrity-acks (the implementer reports them; Opus/planner replaces them at G1; the implementer never edits them):**

| Id | Test | What is pinned | Why it changes |
|---|---|---|---|
| I-1 | `ui/src/lib/table/podColumns.test.ts:23` | exact `POD_COLUMN_IDS` list (10 ids) | `ports`, `logs` added. Replaced by `podColumns.cs40.test.ts`; line 24 (`HIDEABLE…`) stays valid |
| I-2 | `PodsTable.sort.test.tsx:121-122`, `PodsTable.usage.test.tsx:66-67`, `App.usage.test.tsx:141-142` | literal `"CPU (metrics-server)"` / `"MEM (metrics-server)"` header text | short headers (D2, OQ-9). Tests that use the `USAGE_*_HEADER` constants (`PodsTable.sort`/`numeric`/`usage` elsewhere, `PodsUsageTable.test.tsx`) adapt automatically because the constants keep their names |
| I-3 | `PodsUsageTable.test.tsx` — every `hasUsageColumns()` → `false` assertion (lines ~77, 138, 142, 154, 185) and the "columns hidden + one notice" title; `App.usage.test.tsx:176-182` | CS-17 ruling Q7: no CPU/MEM columns before metrics were ever available | D2 reverses Q7 (OQ-10). Replaced by `PodsUsageTable.cs40.test.tsx` |
| I-6 | `crates/k8x-core/tests/wire.rs:62`, `crates/k8x-kube/tests/pod_table.rs:70` | `PodRow { .. }` struct literals | new fields; add them, no assertion changes. **Sanctioned exception to "never edit"**: 40-1 cannot compile otherwise; the PR carries the `integrity-ack` label because `just guard` flags test edits |

**Pinned but unaffected (all new behaviour is opt-in or additive):** `PodsTable.columns.test.tsx`, `PodsTable.labels.test.tsx`, `PodsTable.test.tsx`, `PodsTable.usage.test.tsx` header lists (no `portsColumn`, `Actions` column unchanged); `lib/filter/sort.desc.test.ts:81` (`SORTABLE_COLUMNS` — untouched, P3); `lib/table/numeric.test.ts` (`NUMERIC_POD_COLUMNS` — untouched); `RowMenu.test.tsx` (no `pod` prop); `PodsColumnsMenu.test.tsx` (explicit `available`); `App.tableWiring.test.tsx` (only the trigger's `data-hover`); `ResourceTable.usage.test.tsx` + the App Nodes table (long "CPU (metrics-server)" kept, OQ-8); `lib/views.test.ts:31` (canonical string unchanged for the ids it uses); `api.*.test.ts` using `MOCK_PODS` (mock data not edited).

**Red acceptance tests (new files, committed `[red]`):** see `tasks.md` "Acceptance tests". Rust red = compile failure (`PodRow` has no `ports`); UI red = the `podPorts` stub throws, or assertions fail because today's components ignore the new props. Convention: new props go through a `Record<string, unknown>` spread and new ids through a one-line cast, so `tsc` does not fail before the implementation exists.

## 7. Evidence plan (docs/agent/04-evidence.md)

- EVD-cs40-1: pods table with CPU/MEM/Ports/Logs columns, dark and `k8x-light`, with and without metrics-server.
- EVD-cs40-2: row menu open with the Logs submenu (multi-container pod) and the Port forward submenu.
- EVD-cs40-3: safe-cluster pod: Shell disabled with its reason, Port forward enabled.
- Capture: manual on the Kiri test cluster. **Deferred until the first demo (DECISIONS #32)**; `mockup.html` is the design evidence for G1.
