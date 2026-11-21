# CS-31 — Design (frozen interfaces)

Zone: **B** overall (+ one **A** sub-change, + **C** UI). Implementer: cheap model for 31-1/31-2/31-3; **Opus writes `cs-31a-layout-store` (Zone A)**. Grounding: ADR-010, `docs/vi/design/windowing-panels.md` §2–§5, DECISIONS #34 #43 #46 #48, 02-conventions "Windows/activities", the committed stub `crates/k8x-core/src/layout.rs` and its tests (`layout_contract.rs`, `layout_seeds.rs`).

## 1. Model

```
layout.json  ──(bytes)──►  k8x-config store (Zone A, I/O only, no schema)
                               │
                  k8x-core::layout  (pure: parse / sanitize / serialize / seeds)
                               │
              k8x-app  AppState.layout  (LayoutState + ActivitySeeds)  ◄── IPC ──►  WebView(s)
```

- **Key = cluster context** (`ClusterId` string of the window's *binding*), or the reserved `fleet`. A window with no binding has no key: default layout, **never persisted**. The key is resolved by Rust from the window label through the single sync helper `window.rs::layout_binding(state, label)` (IA-31-2-a, see §4.1 — the only `cluster_of(` call site in `k8x-app`; lock order layout mutex → windows lock); the webview never names it (same rule as DECISIONS #34 / CS-23 review F1).
- **Single writer per key.** Only the **owner** window of a context may save: the lowest-labelled non-pop-out window bound to it (`main` < `cw-1` < `cw-2`…). A save from any other window (a second window on the same cluster, or a pop-out) is accepted as a no-op (`saved:false, reason:"notOwner"`). This is what stops a one-tab pop-out from overwriting the primary layout.
- **What is stored (whitelist):** `bottomVisible`, `rightVisible`, `split{orientation,ratio}`, and per tab `kind, namespace, target, zone, group`. **Not stored:** cluster id of a tab (it is the key), route/filter/columns, selection, session id, activity id, scroll, anything read from a cluster. Tabs whose pinned cluster differs from the window's bound cluster (`keepTabs` stale tabs, DECISIONS #43) are **not saved**.
- **Persist rule:** `persistable(zone, pinned)` = pinned **and** zone ≠ `right`. "Inspector pins are not persisted" (DECISIONS #48) is the **right zone** rule of CS-26 R-26-6 (`snapshotLayout` writes no `zone:"right"` entries, `restoreLayout` drops them); main-zone pins persist (`ui-shell` §3 D8). The rule is by zone, not by kind. Session kinds (`logs`, `terminal`) are accepted in the file (the existing CS-18a restore treats them as inert, non-live tabs) but can never be popped out. `rightVisible` (zone visibility) is still stored.
- **Authority:** the UI reducer stays the source of truth for the arrangement during a session; Rust holds only the persisted document (`ui-shell` §2.2 "optimistic UI + Rust confirm/rollback" is realised as: save failure ⇒ static toast, UI state is never rolled back because it is a projection, not the file).
- **Split:** `main` holds ≤ 2 groups. `TabLayout.group ∈ {0,1}`, only meaningful in `main` while `split` is set; otherwise normalised to 0. Ratio is permille `200..=800`.
- **Pop-outs are not persisted** (v1). A pop-out is a normal `cw-<n>` window bound to the same cluster, flagged as pop-out in `LayoutState` (so it is never an owner and renders compact chrome).

## 2. `k8x-core::layout` (slice 31-1, Zone B — stub committed)

The committed `crates/k8x-core/src/layout.rs` **is** the frozen signature set (constants, `Kind`, `Zone`, `TabLayout`, `SplitLayout`, `ContextLayout`, `LayoutDoc`, `LoadStatus`/`LoadFailure`, `LayoutLoad`, `LayoutError`, `is_valid_layout_key`, `persistable`, `parse_layout_file`, `sanitize_layout`, `update_layout`, `serialize_layout_file`, `ActivitySeed`, `ActivitySeeds`, `window_order`, `owner_window`, `SaveDecision`, `PreparedSave`, `LayoutState`). No new dependency: `serde_json` + `thiserror` are already in `k8x-core`; **no specta/serde derives on these types** — wire types live in `k8x-app` (§4).

### 2.1 Wire format of the file (v1)
```json
{ "version": 1,
  "layouts": {
    "prod-eu": { "bottomVisible": true, "rightVisible": false,
                 "split": { "orientation": "horizontal", "ratio": 500 },
                 "tabs": [ { "kind": "workloads", "namespace": "*", "target": "v1/pods", "zone": "main", "group": 0 } ] } } }
```
Unknown extra fields are ignored on load and **dropped** on the next save. `serialize_layout_file` emits keys in a deterministic order (BTreeMap) and never more than `MAX_LAYOUT_FILE_BYTES`.

### 2.2 `parse_layout_file` (untrusted input) — behaviour contract
1. `bytes.len() > MAX_LAYOUT_FILE_BYTES` → `Defaulted(TooLarge)` **before** parsing.
2. Not UTF-8/JSON (incl. nesting that would overflow the stack) → `Defaulted(NotJson)`; parsing MUST be depth-safe (reject, never recurse unbounded, never panic).
3. Top level not an object, `layouts` missing/not an object, `version` missing/not an integer → `Defaulted(BadShape)`.
4. `version > LAYOUT_VERSION` → `NewerVersion`, default doc; the caller marks the file **read-only** and never writes it.
5. Otherwise `Ok`: per **layout key** — invalid key (`is_valid_layout_key`), beyond `MAX_LAYOUT_KEYS`, or a layout value that is not an object → dropped (+1 each); per **tab** — not an object, unknown `kind`/`zone`, `zone == right` (not persistable), empty or over-long `namespace` (> `MAX_LAYOUT_NAME_CHARS`) / `target` (> `MAX_LAYOUT_TARGET_CHARS`), or zone already at `MAX_TABS_PER_ZONE` → dropped (+1 each); unknown split orientation → split dropped (layout kept, not counted); ratio clamped; `group` normalised (0 outside `main` or without split, ≥ 2 → 0).
6. **Defaults** (match the TS `readVisible` in `layout.ts`): missing or non-boolean `bottomVisible`/`rightVisible` → `true`; missing or non-array `tabs` → empty (not counted); missing `split` → none. `ContextLayout::default()` is the same (visible, no split, no tabs).
7. `dropped_entries` counts dropped tabs and keys. Never an error, never a panic, never echoes content.

### 2.3 Save path
`sanitize_layout` re-applies the same tab rules to what the UI sends (defence in depth: the UI is not trusted either). `update_layout` = key check → `TooManyKeys` if a **new** key would exceed the cap (existing keys always updatable) → replace the entry with the sanitized layout. `serialize_layout_file` → `TooLarge` over the byte cap.

### 2.4 Seeds (pop-out / re-dock hand-over)
`ActivitySeed{kind,namespace,target}` carries **no cluster id and no window label**. `validated()` rejects session kinds (`NotMovable`), empty or over-long strings. `ActivitySeeds` is a bounded (`MAX_PENDING_SEEDS`) map `window label → seed`: `put` replaces, `take` is one-shot and window-scoped, `remove_window` is called on window destroy. Labels are Rust-allocated (CS-23), seeds never contain one.

### 2.5 Ownership + in-memory state (pure, so T8/T9/T14 are testable in core)
`k8x-app` has no test targets, so the bookkeeping lives in `k8x-core::layout` and `k8x-app` only locks it, reads/writes the file and calls the Tauri API:
- `window_order(label)`: `main` → 0, canonical `cw-<n>` → `n` (**numeric**: `cw-10` sorts after `cw-2`), else `None`.
- `owner_window(bound, popouts)`: lowest `window_order` among `bound` that is not a pop-out; labels with no order ignored.
- `LayoutState{doc, writable, generation, popouts}`: `apply_load` (Ok replaces doc + `writable=true` + generation+1; `Defaulted` keeps the last good doc; `NewerVersion` keeps the doc and sets `writable=false`), `save_decision(window, bound)` (`Unbound` → `ReadOnly` → `NotOwner` → `Allowed`), two-phase save `prepare_save`/`prepare_reset` (pure; sanitize + `update_layout` on a copy + serialize) then `finish_save` **only after** `write_layout_bytes` succeeded (replaces doc, generation + exactly 1), pop-out flag `mark_popout`/`clear_window`/`is_popout`.
- Owner election is stateless: when the owner closes, the next lowest non-pop-out bound window is the owner on its next save.

## 3. Zone A sub-change `cs-31a-layout-store` (Opus writes; listed here, **not** edited by this planner)
Crate `k8x-config` (Zone A), byte-oriented, no schema knowledge (the schema lives in core):
```rust
pub const LAYOUT_FILE_NAME: &str = "layout.json";
/// None when the file does not exist. Enforces MAX_LAYOUT_FILE_BYTES + 1 via a bounded read only (no metadata size check).
pub fn read_layout_bytes(dir: &Path) -> Result<Option<Vec<u8>>, ConfigError>;
/// Atomic (temp file in `dir` + rename), refuses bytes > MAX_LAYOUT_FILE_BYTES, same untrusted-dir / symlink checks as the settings store.
pub fn write_layout_bytes(dir: &Path, bytes: &[u8]) -> Result<(), ConfigError>;
```
Directory = existing `settings_dir(&SettingsDirEnv)`; the file lives beside `settings.json`. Fail closed on a symlinked/UNC/untrusted dir exactly as settings does. No secrets in errors (no path echo beyond the static settings messages).

## 4. IPC (slice 31-2, `crates/k8x-app/src`, Zone B) — frozen
IPC names are snake_case per `ipc-contract.md` §2 (the dotted `window.layout.get` in `windowing-panels.md` §3 is the older working name and is superseded); UI command IDs are the camelCase `ui-shell.md` §6 namespace (§5). All commands take the calling `tauri::WebviewWindow` (label = identity); none takes a cluster, key or label argument. Wire types derive `serde::Serialize/Deserialize` + `specta::Type` in `k8x-app` and are exported by `just gen-types` (`bindings.ts` regenerated by the implementer — the planner never edits it). They mirror core types with camelCase and string enums.

```rust
pub struct WireTab { kind: String, namespace: String, target: String, zone: String, group: u8 }
pub struct WireSplit { orientation: String, ratio: u16 }
pub struct WireLayout { bottom_visible: bool, right_visible: bool, split: Option<WireSplit>, tabs: Vec<WireTab> }
pub struct WireSeed { kind: String, namespace: String, target: String }

pub enum LayoutRole { Primary, Popout }
pub enum LayoutStatus { Ok, Defaulted, ReadOnly }          // ReadOnly = newer version: file never written
pub struct LayoutView { role: LayoutRole, status: LayoutStatus, layout: Option<WireLayout>, dropped: u32, generation: u32 }   // u32: specta forbids BigInt (u64) in TS (verified with gen-types, IA-31-2-a NIT-5); wire value = `LayoutState::generation() as u32` (wrapping; the UI compares it only for equality)
pub struct SaveOutcome { saved: bool, reason: Option<String> }   // reason: "notOwner" | "readOnly" | "unbound"

#[tauri::command] async fn layout_get(window) -> Result<LayoutView, IpcError>;          // key from binding; unbound ⇒ layout None
#[tauri::command] async fn layout_save(window, layout: WireLayout) -> Result<SaveOutcome, IpcError>;
#[tauri::command] async fn layout_reload(window) -> Result<LayoutView, IpcError>;        // re-read file; Defaulted ⇒ keep last good
#[tauri::command] async fn layout_reset(window) -> Result<LayoutView, IpcError>;         // owner only: remove this key's entry
#[tauri::command] async fn layout_pop_out(window, seed: WireSeed) -> Result<(), IpcError>;
#[tauri::command] async fn layout_redock(window, seed: WireSeed) -> Result<(), IpcError>;
#[tauri::command] async fn layout_take_seed(window) -> Result<Option<WireSeed>, IpcError>; // one-shot
```
Behaviour (each guarded by tests written by the planner after G1, see tasks 31-2):
- **`layout_get`**: first call loads the file once (`read_layout_bytes` → `parse_layout_file`) into `LayoutState{doc, writable, generation}`; later calls serve memory. `status` mirrors the load; `ReadOnly` sets `writable=false` for the process.
- **`layout_save`**: resolve key from the binding → `LayoutState::save_decision(window, bound_labels)` (anything but `Allowed` ⇒ `SaveOutcome{saved:false, reason}`, no file touched) → `prepare_save` → `write_layout_bytes` → `finish_save`, all under the one `layout` mutex (single writer; a write failure drops the `PreparedSave`, memory stays the last good doc and a static `IpcError` is returned; the generation moves only in `finish_save`). `bound_labels` = `WindowManager::windows_bound_to(cluster)`. UI debounce is 500 ms (ADR-010); Rust adds no timer.
- **`layout_reload`**: on `Defaulted(_)` the in-memory doc is **kept** and the status is returned (the UI shows the error); on `Ok` the doc is replaced and `generation` bumped. A `NewerVersion` file flips `writable=false`.
- **`layout_pop_out`**: caller must be bound (else static `IpcError`) and not itself a pop-out; `ActivitySeed::validated`; then **one new core method `WindowManager::plan_popout(source) -> Result<String /*new label*/, WindowError>`** (additive, in `crates/k8x-core/src/window.rs`): requires `source` bound, allocates the next `cw-<n>` and stores the source's cluster as that window's one-shot **intent** — unlike `plan_open` it never returns `FocusExisting`. The label is flagged pop-out (`mark_popout`), the seed is `put` under it, and the window is built following the `window_open` pattern (async command; URL `index.html`; title `<activity> — <cluster>`; **min inner size 640×400**, resolving `ui-shell` §11 q6; no webview call under the lock; failure → `abort_window_open` + `clear_window` + `ActivitySeeds::remove_window`). The new webview boots through the **existing CS-23 path**: `window_take_intent` → `cluster_connect` (shared connection, `plan_connect`, orphan accounting unchanged) — no direct `bind`. `layout_get` in the pop-out reports `role: Popout` from the flag even before the connect finished (`layout: None` until bound). The command returns nothing: **no label ever reaches the webview** (CS-23 invariant 1). `MAX_WINDOWS` applies; over cap → the static window-limit error.
- **`layout_redock`**: caller must be a pop-out; target = `owner_window(windows_bound_to(cluster) minus the caller, popouts)`; none → static error and the pop-out stays. Seed validated and `put` for the target; Rust `emit_to(target, "k8x://layout-seed", ())` (empty payload; webviews only listen — capability unchanged); then the pop-out window is closed.
- **`layout_take_seed`**: one-shot `ActivitySeeds::take(label)`.
- Window destroy hook (existing CS-23 path) additionally calls `ActivitySeeds::remove_window` and `LayoutState::clear_window`.
- Agent/MCP: none of these is reachable from MCP/ACP; the UI commands are `agentAllowed:false` (§5).

### 4.1 App glue interfaces (IA-31-2-a, Opus ruling 2026-11-20) — frozen

Fixed by the planner pass that resolved the 31-2 escalation (`evidence/EVD-cs-31-layout-2.txt` BLOCKER-1/2, TENSION-3, GAP-4). Pinned by `window_f1_guard.rs`, `window_open_guard.rs`, `window_popout.rs`, `layout_wire.rs`.

```rust
// crates/k8x-core/src/window.rs (additive)
impl WindowManager { pub fn plan_popout(&mut self, source: &str) -> Result<String, WindowError>; }
pub fn popout_title(activity: &str, cluster: &str) -> String;   // "<activity> — <cluster>", window_title filtering + 80-char cap; one part empty → the other alone; both → "k8x"

// crates/k8x-app/src/window.rs (sync helpers; the ONLY places that lock `windows`)
pub(crate) fn layout_binding(state: &AppState, label: &str) -> Result<Option<String>, IpcError>; // the ONE cluster_of( site in k8x-app
pub(crate) fn plan_popout_window(state: &AppState, source_label: &str) -> Result<String, IpcError>;
pub(crate) fn build_popout_window(
    app: &tauri::AppHandle, state: &AppState, source_label: &str, activity: &str, cluster: &str,
    stage: impl FnOnce(&str) -> Result<(), IpcError>,
) -> Result<(), IpcError>;                                       // 2nd and last WebviewWindowBuilder::new( site
const POPOUT_MIN_SIZE: (f64, f64) = (640.0, 400.0);
pub(crate) fn bound_labels(state: &AppState, cluster: &str) -> Result<Vec<String>, IpcError>;
//   windows_bound_to(cluster) for layout_save / layout_redock owner selection: lock with
//   map_err, never cluster_of(, never .resolve*(. Opus-acked (IA-31-2-a, 2026-11-20);
//   no other new window.rs helper is allowed.

// crates/k8x-app/src/layout.rs: wire types of §4 (no Debug) + conversion helpers
pub fn wire_from_layout(layout: &ContextLayout) -> WireLayout;
pub fn layout_from_wire(layout: WireLayout) -> (ContextLayout, usize);   // unknown kind/zone tab or orientation dropped, then sanitize_layout; usize = dropped tabs
pub fn wire_from_seed(seed: &ActivitySeed) -> WireSeed;
pub fn seed_from_wire(seed: WireSeed) -> Result<ActivitySeed, LayoutError>; // unknown kind → NotMovable; then ActivitySeed::validated
pub fn layout_status(status: LoadStatus) -> LayoutStatus;                // Defaulted(_) → Defaulted, NewerVersion → ReadOnly
pub fn save_refusal(decision: SaveDecision) -> Option<SaveOutcome>;      // Allowed → None; else saved:false + "unbound"/"readOnly"/"notOwner"
```

- **Layout commands are OWNER_ONLY** in the F1 inventory: no claim, no `resolve_cluster`. They act on the calling window and read its binding only via `layout_binding(&state, window.label())`; command bodies never touch `.windows` / `windows.lock(`. `cluster_of(` stays banned everywhere else in `k8x-app`; `.resolve(` / `.resolve_owned(` stay only in `resolve_cluster`. No renamed `cluster_of` wrapper, no `visible_clusters` workaround.
- **Call-site pins (security review MED-1 / LOW-1..3 / NIT-4):** every `layout_binding(` call is exactly `layout_binding(&state, window.label())` and lives in `layout.rs`; `layout_binding(` / `bound_labels(` appear nowhere else in `k8x-app` except their single definition in `window.rs`; `layout_save` / `layout_redock` read their own binding before `bound_labels(`; the `layout_binding` header is exactly the one above and its body never binds, takes intents, plans or lists owners; `layout_redock` emits `"k8x://layout-seed", ()` to the owner (never `window.label()`); `build_popout_window` calls `stage(` after `is_valid_window_label(` and before the builder; neither helper logs or Debug-formats.
- **Lock order:** `AppState.layout` (std mutex, never held across `.await`) → `windows` lock (taken inside the window.rs helper). Never the reverse: `window.rs` never takes the layout mutex.
- **Pop-out flow:** `layout_pop_out` (async) → `layout_binding` (unbound ⇒ static error) → `is_popout(caller)` refused → `seed_from_wire` → `build_popout_window(app, state, caller, activity, cluster, stage)`: `plan_popout_window` → `is_valid_window_label` → `stage(label)` (closure from layout.rs: `mark_popout` + `ActivitySeeds::put` under the layout lock, BEFORE the webview exists, so the booting webview always finds its role and seed) → builder (fixed `index.html` URL, `.title(popout_title(..))`, `.min_inner_size(POPOUT_MIN_SIZE.0, POPOUT_MIN_SIZE.1)`) → on build failure `abort_window_open`; the caller then runs `clear_window` + `ActivitySeeds::remove_window`. Returns `()`.
- **Directory (LOW-2 pin):** the `dir` passed to `read_layout_bytes` / `write_layout_bytes` comes only from `settings_dir(&SettingsDirEnv::from_process())`; these two calls appear only in `layout.rs`. File I/O runs synchronously under the layout mutex (single writer).
- **Known LOW (accepted v1):** stale-write race: a window rebound to another cluster while its 500 ms UI debounce is pending can save the old arrangement under the new key (the key is read at save time from the binding). Bounded to the user's own windows; the next save corrects it.
- **Known cosmetic LOW (accepted v1):** the pop-out title's cluster comes from the earlier `layout_binding` read; a concurrent rebind of the source can make the title name the previous cluster. The one-shot intent set by `plan_popout` (same lock as the source binding) is authoritative for the binding.

## 5. UI (slice 31-3, Zone C) — frozen TypeScript surface
```ts
// ui/src/lib/layout/layoutIpc.ts — the ONLY module that calls layout_* commands (fixture mode: no IPC, layoutGet → {role:"primary",status:"ok",layout:null,...})
export async function layoutGet(): Promise<LayoutView>; layoutSave(l: WireLayout); layoutReload(); layoutReset();
export async function layoutPopOut(seed: WireSeed): Promise<void>; layoutRedock(seed: WireSeed): Promise<void>; layoutTakeSeed(): Promise<WireSeed | null>;

// ui/src/lib/shell/layout.ts — ADDITIVE (existing exports and tests untouched)
export function snapshotContextLayout(state: ShellState, windowClusterId: string): WireLayout; // pinned && zone!=="right" && clusterId===windowClusterId
export function restoreContextLayout(raw: unknown): ShellState;                                  // untrusted, never throws, same caps as core
export const LAYOUT_SAVE_DEBOUNCE_MS = 500;

// ui/src/lib/shell/shellStore.ts — ADDITIVE
type MainSplit = { orientation: "horizontal" | "vertical"; ratio: number /* 200..800 */ } | null;
ShellState.split: MainSplit;  Activity.group?: 0 | 1;   // meaningful in main only
ShellAction += { type: "splitMain"; orientation } | { type: "unsplitMain" } | { type: "setSplitRatio"; ratio }
             | { type: "moveToGroup"; id: string; group: 0 | 1 } | { type: "removeForPopOut"; id: string } | { type: "adoptSeed"; seed: WireSeed };
```
- `unsplitMain` merges group 1 tabs after group 0 (order kept); per-zone cap `MAX_TABS_PER_ZONE` (20) counts both groups; `splitMain` on an empty secondary group is allowed (empty group shows the empty text).
- **Commands (C2, stable IDs in the `ui-shell` §6 `domain.verb` namespace — `workbench.popOut` is the ID already listed there; all `agentAllowed:false`, `mutating:false`):** `workbench.popOut`, `workbench.redock`, `workbench.splitRight`, `workbench.splitDown`, `workbench.unsplit`, `workbench.reloadLayout`, `workbench.resetLayout`. **No default keybindings** (menu + palette only, like `workbench.popOut`/`closeAllTabs` in `ui-shell` §6; `Ctrl/Alt` letter chords are avoided because of AltGr, and `mod+\`` is taken by CS-26 `workbench.newTerminal`). CLI grammar `:popout`, `:redock`, `:split right|down`, `:unsplit`, `:layout reload|reset`. **No deep link** (state-changing UI actions are never externally triggerable — windowing-panels §6).
- **CS-26 interplay (not merged yet):** CS-26 adds a disabled TabStrip item "Open in new window - P2-4" (R-26-7); 31-3 turns it into **Pop out**. CS-26 also changes `layout.ts` (`snapshotLayout` skips the right zone) and registers `workbench.newTerminal`; 31-3 starts only after CS-26 is merged to the integration branch.
- Pop-out window role comes from `layoutGet().role`; `Popout` renders compact chrome (banner + one strip, no sidebar/activity bar — windowing-panels §10.4), disables save, offers Re-dock.
- Save wiring: any change to the persisted projection schedules `layoutSave` after `LAYOUT_SAVE_DEBOUNCE_MS`; identical projections (deep-equal) do not save; unmount/`beforeunload` flushes once. A `saved:false` outcome is silent.

## 6. Threat model (Zone B; reviewed by security-reviewer at G1 and G2)

| # | Threat | Mitigation | Test |
|---|---|---|---|
| T1 | Hand-edited / corrupted / hostile `layout.json` crashes or hangs the app | byte cap before parse; depth-safe parse; per-entry drop; whole-file fallback to default; never `unwrap`/panic | `layout_contract` oversize / garbage / deeply_nested |
| T2 | Unknown ids (kinds, zones, orientation) reach the reducer/renderer | closed enums in core **and** TS; unknown ⇒ dropped, counted | `unknown_kind_zone_…`, `unknown_split_orientation_…` |
| T3 | Memory/DoS via huge layouts (many keys, tabs, long strings) | `MAX_LAYOUT_KEYS`, `MAX_TABS_PER_ZONE`, name/target caps, file cap on read **and** write | `layout_key_cap_…`, `per_zone_tab_cap_…`, `serialize_refuses_…` |
| T4 | Secrets / cluster data persisted | field whitelist (`serialize` test), no route/filter/selection/session id; only data from the user's own tabs' coordinates (kind/ns/target) | `serialized_file_holds_only_whitelisted_fields` |
| T5 | Layout file spawns work at start (shell, log stream) | `layout.json` only restores **inert** tabs; sessions never auto-start from the file (CS-18a restore semantics unchanged); right-zone (Inspector) pins never persisted | CS-18a tests unchanged + `right_zone_tabs_in_a_hand_edited_file_are_dropped` + UI 31-3 test |
| T6 | Window/pop-out used to reach another cluster or bypass banner/policy | seed has no cluster/label; destination cluster = source window's **binding** (Rust); pop-out is a normal bound `cw-n` window with the same banner; same capability pattern, no new permission | 31-2 `pop_out_binds_same_cluster`, label never returned |
| T7 | Pop-out/seed spam (window flood) | `MAX_WINDOWS` cap, `MAX_PENDING_SEEDS`, one-shot take, destroy-hook cleanup | `layout_seeds`, 31-2 tests |
| T8 | One window clobbers another's layout (key collision) | owner-only save; pop-outs and unbound windows never write | `layout_state`: `save_decision_checks_…`, `a_popout_never_saves_…`, `owner_is_the_lowest_numeric_…` |
| T9 | Overwriting a newer-version file (downgrade data loss) | `NewerVersion` ⇒ read-only for the process | `newer_version_is_default_and_flagged_read_only`, `layout_state`: `a_newer_version_load_makes_…` |
| T10 | Path traversal / symlink / untrusted dir on write | Zone A store: `settings_dir` rules, symlink/UNC refusal, atomic temp+rename; core never sees a path | `cs-31a` tests (Opus) |
| T11 | Info leak through errors | static messages; no key, path or file content echoed | `errors_are_static_…` |
| T12 | Agent changes the workbench | all layout commands `agentAllowed:false`; no MCP tool | 31-3 registry tests (command IDs per §5) |
| T13 | External deep link rearranges/pops windows | no deep link for these commands | 31-3 test (no `k8x://` mapping) |
| T14 | Write-failure corrupts last good file | atomic write; failure keeps memory doc (two-phase save), returns static error | `layout_state`: `prepare_save_does_not_touch_the_state_…`; cs-31a test |

Any need for a new Tauri capability, window label prefix, or permission discovered during build = **stop and escalate: Zone A change** (Opus + Fable).

## 7. Evidence plan
Automated: `just check`, `just ui-check`, `just guard` logs per slice. GUI evidence EVD-cs-31-N deferred until the first demo (DECISIONS #32): (1) split main H/V, (2) pop-out of a YAML tab (compact window with banner), (3) re-dock, (4) restart restores pinned main tab + split, right-zone (Inspector) pin gone, (5) corrupt file → toast + defaults, (6) light + dark.
