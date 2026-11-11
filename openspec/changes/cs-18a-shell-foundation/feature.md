# cs-18a-shell-foundation — Feature description

- Surfaces: **UI** (Tauri desktop app — the workbench shell: zoned tab strips, activity model, focus history, banner server-version segment) + its **IPC surface** (1 new command `cluster_server_version`; **no new events**) + Rust domain crates (`k8x-kube` new `version` module, `k8x-app` command body). **No `k8x` CLI behaviour change.** Frozen CS-05/06 surface (`cluster_connect`, `ClusterDto`, `resource_watch_pods`, `PodRow`) stays untouched; `App.tsx` stops calling its watch starter directly and routes the single pods subscription through the shell's live-view selector.
- Depends on: **CS-05** (frozen IPC surface, banner state machine, error-wording catalog, ContextPicker, main-area placeholders), **CS-06** (live pods table, `watchPods` adapter + filter/refresh semantics, `App.live` behaviour) — all merged in this branch's base `44769bb`.
- Source of truth:
  - `openspec/changes/cs-18a-shell-foundation/proposal.md`, `design.md` (**frozen interfaces** + §"App wiring" 1–10 + deliberate deviations 1–5 + threat model + evidence plan), `tasks.md`, `specs/shell-foundation/spec.md` (delta: 4 ADDED requirements, 10 scenarios).
  - `docs/vi/design/ui-shell.md` **v1.0 APPROVED** — §2.2 (zones; P1 = main + bottom + right, Move-to via menu; DnD/left zone = P2), §3 (activity model, dedupe, 20-tab limit/zone, pin, Close all, W5/W7), §4.1/§4.2 (banner mandatory content incl. server version; CS-18a update note — `/version` does not gate `Connected`), §6.3 (`workbench.navigateBack/Forward` = `Alt+←/→`, `togglePanel` = `Ctrl+J`, `toggleAuxBar` = `Ctrl+Shift+Y`, `closeAllTabs`), §7 (state matrix incl. `stale — pinned <ctx> ≠ window <ctx>`), §9 (untrusted content), §10 (a11y), §13.1 (12-kind closed enum incl. `resources`), §13.3 (ruling (a): shell CS before CS-08/10/15; W5/W7 fallback), §13.9 (limit 20, namespace sentinel `"*"`).
  - `docs/vi/design/ipc-contract.md` **v1.0 APPROVED** — §5.2 (`ServerVersion` 🧊), §6.3 (`cluster_server_version` 🧊), §8 (boundary validation ≤ 253, never body/token in errors, mock mode has no network), §13 (CS-18a update — deviation 1 ratified in doc).
  - `docs/vi/research/user-habits.md` — **UXR-1** (activities hard-pin context + namespace, P0), **UXR-2** (never write kubeconfig/`current-context`, P0 — DECISIONS #29), **UXR-14** (durable activities + history back/forward + Close all, P0). UXR-20 (auth-wait) → **CS-18b**.
  - Committed acceptance tests — commits `25d5dc5` + `3efe08b` `test(cs-18a): … [red]` (design/docs freeze `c2481a3`): `crates/k8x-kube/tests/server_version.rs` (11), `crates/k8x-core/tests/wire_version.rs` (1), `ui/src/lib/shell/activity.test.ts` (12), `ui/src/lib/shell/shellStore.test.ts` (33), `ui/src/lib/shell/layout.test.ts` (7), `ui/src/components/shell/TabStrip.test.tsx` (10), `ui/src/lib/api.version.test.ts` (2), `ui/src/App.shell.test.tsx` (14). **90 tests total. The frozen interfaces in `design.md` and these tests are immutable — this doc contradicts neither.**
  - Visual reference: `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: approved docs win on conflict; the demo's tab-menu divergence is recorded in §9 N2). Per-change UI details: `ui-ux.md` (same directory).
  - design.md §"Câu hỏi mở cho architect" questions 1–6 were **ruled by the architect** (relayed in the planning conversation, 2026-11-12); the rulings are baked into the B-items below and recorded verbatim in §9 Q1–Q7 (to be confirmed by `design-review.md`).

## 1. Goal

After this change the workbench is a **tabbed shell** instead of one fixed pods view: every view is an *activity* pinned at open time to a kubeconfig context (`clusterId`) and namespace (`"*"` = all), rendered in one of three zones (main / bottom / right) with tab strips offering **Move to**, **Pin/Unpin**, **Close**, **Close all**; a bounded **focus history** navigable with `Alt+←`/`Alt+→` that never triggers the webview's own back/forward; per-tab **context labels + `stale` markers** so switching the window's cluster never silently re-targets a tab (UXR-1); **exactly one live pods subscription** per window at any time (R5/ADR-003); and the connection banner finally shows the **API server version** (ui-shell §4.1) fetched by a separate bounded command that sanitizes the untrusted `/version` payload.

## 2. Users & entry points

- **Who:** cluster operators / developers using the k8x desktop app (UXR-1/14 are P0 maintainer-confirmed pain points — Lens#8101/kubectx#12 "mixed tabs", k9s `[`/`]`-style history). Downstream: UI developers via mock mode (`pnpm -C ui dev`, no Tauri, no network).
- **UI entry points:**
  - ContextPicker (CS-05, frozen) or banner `Reconnect` → connect → a `Pods · <defaultNamespace>` tab opens (or the identical existing tab is focused) in the **main** zone and goes live (design wiring 2).
  - **Tab strips** (`TabStrip.tsx`, one per zone): click a tab to focus; `tab-close` button; `tab-menu-button`, right-click, `Shift+F10` or the `ContextMenu` key open the actions menu (Move to ▸ other zones, Pin/Unpin, Close, Close all).
  - **Empty main zone**: `empty-main` state with the `open-pods` button ("Open Pods") reopens the pods tab for the window's cluster.
  - **Stale tab body**: `switch-window-context` ("Switch window to <ctx>") and `close-stale-tab` ("Close tab"). **Paused tab body**: `resume-tab` ("Resume here").
  - **Keys** (hardwired until the CS-16 registry, as in CS-06): `Alt+←`/`Alt+→` = `workbench.navigateBack/Forward`; `Ctrl|Cmd+J` = `workbench.togglePanel` (bottom); `Ctrl|Cmd+Shift+Y` = `workbench.toggleAuxBar` (right). The strip menu's "Close all" is the per-zone entry point; the global `workbench.closeAllTabs` palette command arrives with CS-16.
- **IPC entry point (frozen — design.md, ipc-contract §5.2/§6.3):** `cluster_server_version(clusterId: string) → ServerVersion { gitVersion }` — plain request/response; no task, no state, no event, no cleanup surface.
- **Dev/e2e entry points:** mock mode (`!isTauri() || VITE_K8X_MOCK`) with `MOCK_SERVER_VERSIONS` fixtures; kind fixture cluster only (`just kind-up`, `./.tmp/kubeconfig`) for the real-banner evidence — docs/agent/00-rules.md.

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item (§3.1 index, all 90); every B-item maps to a test or an evidence item (`EVD-cs-18a-1…4` — design.md §Evidence plan). Spec-delta coverage (`specs/shell-foundation/spec.md`): *Activities pinned to cluster and namespace* → B78 / B79 / B80 (+ B16, B18–B22, B26, B68, B92, B99) · *Zoned tab strips with Move to, Pin and Close all* → B41, B66–B75, B82, B93 / B23, B37–B40, B87, B88 / B51, B56, B83, B92 · *Tab focus history* → B43–B50, B81, B97 · *Server version on the connection banner* → B1–B9, B13, B76, B90, B98 / B10–B12, B77, B91, B98.

### Wire contract (Rust = single source; design.md §Frozen interfaces, ipc-contract §5.2/§13)

- **B1.** `ServerVersion` serializes to exactly one camelCase key: `{ "gitVersion": "v1.33.2" }` — no build metadata (compiler, commit, buildDate, platform, goVersion) ever crosses the wire; the type implements `specta::Type` (bindings source). → test: `wire_version.rs::server_version_wire_shape_is_a_single_camel_case_key`

### `sanitize_version` — untrusted `/version` payload → displayable string (`k8x-kube`, pure)

`clean(s, max)` keeps **only** `char::is_ascii_graphic()` characters (drops control chars, ESC, DEL, spaces, bidi marks, and every other non-ASCII char) and caps at `max` chars.

- **B2.** Given a plain `Info { git_version: "v1.33.2", major: "1", minor: "33" }`, when `sanitize_version` runs, then it returns `Some(ServerVersion { git_version: "v1.33.2" })` — a clean `gitVersion` passes through unchanged. → test: `server_version.rs::sanitize_keeps_a_plain_git_version`
- **B3.** Provider suffixes are ordinary ASCII and survive: `"v1.30.4-eks-a737599"` (with `minor: "30+"` unused) → unchanged. → test: `server_version.rs::sanitize_keeps_provider_suffixes`
- **B4.** A hostile `gitVersion` (`"v1.2" + U+202E (bidi RLO) + U+1B (ESC) + "[31m" + U+0 + U+7F (DEL) + " é" + "a"×500`) is reduced to ASCII-graphic chars only — the result starts with `"v1.2[31m"` (ESC itself dropped, the printable tail kept) and is ≤ `MAX_VERSION_LEN` (64) chars. → tests: `server_version.rs::sanitize_strips_control_bidi_and_non_ascii_and_caps_length`, `server_version.rs::server_version_sanitizes_a_hostile_server_string`
- **B5.** Empty `gitVersion` falls back to `v<major>.<minor>` built from the same filter: `("", "1", "30+")` → `"v1.30+"`. → test: `server_version.rs::sanitize_falls_back_to_major_minor`
- **B6.** Fallback parts are filtered and capped at 8 chars each: `gitVersion` all-control (→ empty after clean), `major: "1" + ESC` → `"1"`, `minor: "123456789012"` → `"12345678"` ⇒ `"v1.12345678"`. Empty major after cleaning ⇒ `None`; empty minor ⇒ bare `"v<major>"`. → test: `server_version.rs::sanitize_fallback_parts_are_filtered_and_capped`
- **B7.** Nothing displayable anywhere (`gitVersion`/`major`/`minor` empty or all control/bidi) → `None` (the caller turns this into the `invalid version response` error — B12). → test: `server_version.rs::sanitize_returns_none_when_nothing_is_displayable` *(green guard at `[red]` commit)*

### `server_version` — bounded `GET /version` probe (`k8x-kube`, async)

- **B8.** Given a connected `ClusterConnection` whose API server answers `GET /version` with a full `Info` JSON, when `server_version(conn, timeout)` runs, then it returns `Ok(ServerVersion { git_version: "v1.33.12" })` — the request goes through the **existing** kube client (no custom auth, no kubeconfig access — DECISIONS #29). → test: `server_version.rs::server_version_reads_the_fake_apiserver`
- **B9.** A hostile server string (OSC-8 hyperlink escape `"v9.9.9" + U+1B + "]8;;http://evil" + U+7 + "x"×10 000`) is sanitized end-to-end before it can reach the banner: ASCII graphic only, ≤ 64 chars, starts with `"v9.9.9"`. → test: `server_version.rs::server_version_sanitizes_a_hostile_server_string`
- **B10.** A hung server (TCP accepts, never answers — e.g. an exec plugin waiting for browser login during token refresh) is bounded by `tokio::time::timeout`: the call returns well inside the timeout with `K8xError::K8s { code: Unknown, reason: "timeout", hint }`, `hint` non-empty and actionable (D7) — exact hint text §6. App-level bound = `VERSION_TIMEOUT` 10 s. No retry. → test: `server_version.rs::server_version_times_out_on_a_hung_server`
- **B11.** A 403 whose `Status.message` contains a secret marker is mapped through `error::map_kube_error(e, "get", "/version", None)` (CS-02 invariant): the error is `K8s { code: Forbidden, … }` and **neither its Display nor Debug contains the response body** — bodies/`Status.message` never leak. → test: `server_version.rs::server_version_maps_403_without_leaking_the_body`
- **B12.** A 200 whose every `Info` field is empty sanitizes to `None` → `K8xError::K8s { code: Unknown, reason: "invalid version response", hint }` (exact hint §6). → test: `server_version.rs::server_version_rejects_an_empty_payload`

### `cluster_server_version` command (`k8x-app` — no test targets, tauri#14580; behaviour evidenced manually)

- **B13.** `cluster_server_version(state, cluster_id)`: `validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN /* 253 */)` → empty/oversized ⇒ `invalid` naming the field, never echoing the value (§6); lock `connections`, `get(..).cloned()`, **release the lock before the network call**; not connected ⇒ `notFound` `cluster `<id>` is not connected` (**never auto-connect**); otherwise `version::server_version(&conn, VERSION_TIMEOUT).await.map_err(IpcError::from)` → `{ gitVersion }`. Request/response only — no spawned task, no new state, no event ⇒ nothing to clean up on window reload/destroy (a hung request is bounded by the 10 s timeout). No logging in `version.rs` (no `tracing` dependency added). → manual: **EVD-cs-18a-3** console steps (§4.5) + real-app banner + **EVD-cs-18a-4**
### Activity model helpers (`ui/src/lib/shell/activity.ts`, pure)

- **B14.** `ACTIVITY_KINDS` is the closed 12-kind enum of ui-shell §13.1 in order — `overview, workloads, resources, inspector, yaml, diff, logs, terminal, sessions, settings, topology, ai` — and `ALL_NAMESPACES` is the sentinel `"*"` (ui-shell §13.9). → test: `activity.test.ts::has the closed 12-kind enum including \`resources\``
- **B15.** `ZONES` is exactly the three P1 zones `["main", "bottom", "right"]` and `ZONE_LABELS` maps them to the menu labels `{ main: "Main area", bottom: "Bottom panel", right: "Right sidebar" }`. → test: `activity.test.ts::has exactly the three P1 zones with menu labels`
- **B16.** `activityTitle`: a `workloads` activity titles as `Pods · <namespace>` with the pinned namespace, and `Pods · all namespaces` for `"*"`; the title never changes when the window's cluster changes (the pin is the meaning). → test: `activity.test.ts::titles the pods view with its pinned namespace`
- **B17.** Other kinds title as their kind label (`Overview, Pods, Resources, Inspector, YAML, Diff, Logs, Terminal, Sessions, Settings, Topology, AI`) plus ` · <target>` when `target` is non-empty (`Logs · pod/api-1`, `YAML · deploy/api`; `Overview`/`AI` bare). → test: `activity.test.ts::titles other kinds by kind label, with the target when present`
- **B18.** `tabBadge(a, windowClusterId)`: a tab pinned to the window's current cluster shows **nothing** — `{ contextLabel: null, stale: false }`. → test: `activity.test.ts::shows nothing when the tab is pinned to the window's cluster`
- **B19.** A **data** tab (any kind outside `SESSION_KINDS`) pinned to a different cluster gets `{ contextLabel: a.clusterId, stale: true }` — the tab keeps its original context name visible (UXR-1). → test: `activity.test.ts::labels + marks stale a data tab of another cluster`
- **B20.** A **session** tab (`SESSION_KINDS` = `["logs", "terminal"]`) of another cluster gets the context label but is **never** `stale` — sessions keep running on their pinned context (DECISIONS #29, ui-shell §3/§6.4, W5). → test: `activity.test.ts::labels but never marks stale a session tab (keeps running on its pinned context)`
- **B21.** A window without a cluster (`windowClusterId === null`) counts as a different context: `{ contextLabel: a.clusterId, stale: true }` for data kinds. → test: `activity.test.ts::treats a window without cluster as a different context`
- **B22.** `staleLabel(a, windowClusterId)` renders the exact ui-shell §7 string `stale — pinned <a.clusterId> ≠ window <windowClusterId ?? "none">`. → test: `activity.test.ts::formats the stale label of ui-shell §7`
- **B23.** `closeRequiresConfirm(a)` is true **only** for session kinds carrying a live session (`kind ∈ {logs, terminal} && sessionId !== null`) — the W5/W7 fallback guard: such tabs are refused by close paths until CS-10/15 ship the confirm flow (ui-shell §13.3). → test: `activity.test.ts::is true only for session kinds that carry a live session`
- **B24.** `dedupeKey(a)` depends on `kind + clusterId + namespace + target + zone` **only** — `id`/`pinned`/`sessionId` never matter; any of the five differing yields a different key. → test: `activity.test.ts::depends on kind + clusterId + namespace + target + zone only`
- **B25.** The key cannot collide through separator characters embedded in names (`clusterId: "x|y", namespace: "z"` ≠ `clusterId: "x", namespace: "y|z"`) — JSON-tuple encoding or an equivalent collision-free scheme. → test: `activity.test.ts::cannot collide through separator characters in names`

### Shell store reducer (`ui/src/lib/shell/shellStore.ts`, pure — never mutates input; every no-op returns the **same** state object)

`initialShellState()` is already implemented and must not be modified (tasks.md). Shared internals: **focusCore(id)** = set `zones[a.zone].active = id`, `visible = true`, `focusedZone = a.zone`, move `id` to the end of `recency`; **recordHistory(id)** = when `history[historyIndex] !== id`: truncate everything after `historyIndex`, push `id`, drop the oldest entry beyond `MAX_HISTORY` (50), set `historyIndex` to the end.

- **B26.** `open` (valid request, default zone `main`): creates activity `a-<nextId>` (`nextId` increments, ids **never reused**), pinned `false` unless requested, `sessionId: null` unless given; appends to `zones[zone].tabs`, focusCore + recordHistory — the new tab is active, its zone focused, `history` ends with its id. → test: `shellStore.test.ts::creates a pinned-context tab in main, focuses it and records history`
- **B27.** Opening a request whose `dedupeKey` matches an existing activity (zone defaults to `main` for the match) **focuses the existing tab instead of duplicating** (ui-shell §3 "Mở trùng"). → test: `shellStore.test.ts::focuses an existing tab with the same dedupe key instead of duplicating`
- **B28.** `open` with `newTab: true` (Shift-open, ui-shell §3) always creates a new tab even when the dedupe key matches, and focuses it. → test: `shellStore.test.ts::always creates a new tab with newTab (Shift-open)`
- **B29.** `open` with an explicit `zone` appends there, **shows the zone** (`visible = true`) even if it was hidden, and focuses it. → test: `shellStore.test.ts::opens into the requested zone and shows it`
- **B30.** Invalid requests — `kind` outside `ACTIVITY_KINDS`, empty `clusterId`, empty `namespace` — are ignored and return the identical state object. → test: `shellStore.test.ts::ignores invalid requests (unknown kind, empty cluster or namespace) and returns the same state`
- **B31.** After close + reopen of the same dedupe key the new activity gets a **fresh id** (`a-2`, never `a-1` again). → test: `shellStore.test.ts::never reuses ids`
- **B32.** When the target zone already holds `MAX_TABS_PER_ZONE` (20) tabs, `open` evicts the **least recently focused** (by `recency`) tab of that zone that is `!pinned && !closeRequiresConfirm` (LRU, ui-shell §3/§13.9), then inserts + focuses the new tab; pinned tabs and live-session tabs always survive eviction. → test: `shellStore.test.ts::evicts the least recently focused unpinned, non-session tab when a zone is full`
- **B33.** A full zone whose every tab is pinned or session-protected cannot evict ⇒ `open` is a no-op returning the same state (never steals a protected tab). → test: `shellStore.test.ts::is a no-op when a full zone has nothing evictable`
- **B34.** `focus` of an unknown id returns the same state; a known id runs focusCore + recordHistory. → test: `shellStore.test.ts::focus of an unknown id returns the same state`
- **B35.** `close` of the active tab removes it from `activities`/`tabs`/`recency` (history entries stay — skipped when navigating) and activates the remaining tab of that zone that appears **latest in `recency`** (most recently focused), or `null` when none; close itself **records no history**. → test: `shellStore.test.ts::closing the active tab activates the most recently focused remaining tab of that zone`
- **B36.** Closing the last tab of the currently focused side zone falls `focusedZone` back to `main`. → test: `shellStore.test.ts::closing the last tab of a side zone falls focus back to main`
- **B37.** `closeAll` **without** a zone closes every unpinned, non-session-protected tab of **every** zone (architect ruling Q2 — VS Code-style: pinned + live-session tabs stay). → test: `shellStore.test.ts::closeAll closes unpinned tabs of every zone when no zone is given`
- **B38.** `closeAll { zone }` touches only that zone's tabs. → test: `shellStore.test.ts::closeAll with a zone only touches that zone`
- **B39.** `closeAll` never closes a tab with `closeRequiresConfirm` (live `terminal`/`logs` session) — the W5/W7 fallback until CS-10/15 add the "N sessions will stop" confirm flow. → test: `shellStore.test.ts::closeAll never closes a tab that requires confirmation (live session — W5/W7 fallback)`
- **B40.** Closing everything leaves empty zones, no activities, `focusedActivity() === null`, `canNavigateBack() === false`, and `nextId` keeps counting (ids never reused). → test: `shellStore.test.ts::closeAll of everything leaves empty zones and no focused activity`
- **B41.** `moveTo { id, zone }` (different zone): detaches from the old zone (active-tab rule as in `close`), appends to the target zone, sets `activity.zone`, focusCore + recordHistory — the activity **keeps its id and pin**, the target zone becomes visible + focused. No dedupe on move. If the target zone is full, evict as in `open` (nothing evictable ⇒ no-op). → test: `shellStore.test.ts::moves a tab to another zone, keeps its id/pins and focuses it there`
- **B42.** `moveTo` to the same zone or an unknown id returns the same state. → test: `shellStore.test.ts::moving to the same zone or an unknown id is a no-op`
- **B43.** `navigateBack` moves `historyIndex` to the greatest `j < historyIndex` whose activity still exists **and** differs from the currently focused one, then focusCore (zone re-shown) — **without pushing a new history entry**; `navigateForward` is symmetric (smallest `j > historyIndex`); `canNavigateBack/Forward` report whether such a `j` exists. → test: `shellStore.test.ts::walks focus history both ways without pushing new entries`
- **B44.** A new `focus` while positioned in the past truncates all forward entries before recording (classic browser semantics). → test: `shellStore.test.ts::a new focus after going back truncates the forward entries`
- **B45.** Re-focusing the entry already at `historyIndex` does not grow history. → test: `shellStore.test.ts::re-focusing the current entry does not grow history`
- **B46.** History navigation skips entries whose activity was closed. → test: `shellStore.test.ts::skips closed activities`
- **B47.** Navigation crosses zones: landing on an activity in another zone focuses that zone and re-shows it if hidden. → test: `shellStore.test.ts::crosses zones and re-shows the target zone`
- **B48.** After a `close` fallback (which records no history), `navigateBack` skips the entry that is *already focused* and lands on the previous distinct one. → test: `shellStore.test.ts::skips the entry that is already focused after a close fallback`
- **B49.** `navigateBack`/`navigateForward` at the ends of history return the same state. → test: `shellStore.test.ts::back/forward at the ends return the same state`
- **B50.** History is bounded to `MAX_HISTORY` (50) entries — oldest dropped, `historyIndex` at the end. → test: `shellStore.test.ts::is bounded to MAX_HISTORY entries`
- **B51.** `toggleZone` on a side zone flips `visible`; hiding the **focused** zone moves `focusedZone` back to `main`; showing it does not steal focus. → test: `shellStore.test.ts::hides and shows side zones; hiding the focused zone refocuses main`
- **B52.** `toggleZone { zone: "main" }` is a no-op returning the same state — main can never be hidden. → test: `shellStore.test.ts::main cannot be hidden`
- **B53.** `togglePin` flips the activity's `pinned` flag (pinned tabs survive Close all + LRU eviction and are the ones captured by layout snapshots — B59). → test: `shellStore.test.ts::togglePin flips the pin flag`
- **B54.** `liveWorkloadsId(s, windowClusterId)` returns the id of the zone-priority winner: the **active** tab of a **visible** zone, first zone in `[focusedZone, main, bottom, right]` (duplicates skipped) whose active tab is `kind === "workloads"` **and** `clusterId === windowClusterId` (R5: one live pods view). → test: `shellStore.test.ts::is the focused-zone workloads tab of the window cluster`
- **B55.** It returns `null` when the window has no cluster, or when no zone's active workloads tab belongs to the window's cluster (this is what stops the subscription when a stale tab is focused — B80). → test: `shellStore.test.ts::is null when the window has no cluster or the active tab is of another cluster`
- **B56.** Zone priority + visibility honoured: focused zone first, then main → bottom → right; a hidden zone's active tab is **not** eligible (architect ruling Q3: hiding the zone stops its live tab's watch). → test: `shellStore.test.ts::prefers the focused zone, then main → bottom → right, visible zones only`
- **B57.** Non-workloads active tabs (e.g. `logs`) are ignored — they never hold the pods subscription. → test: `shellStore.test.ts::ignores non-workloads active tabs`
- **B58.** The reducer is pure: `close`/`moveTo`/`closeAll`/`navigateBack` on a state leave the original object byte-identical (JSON snapshot). → test: `shellStore.test.ts::never mutates its input`
### Layout snapshot/restore (`ui/src/lib/shell/layout.ts`, pure — **no file I/O in CS-18a**; persist = CS-07, Zone A)

- **B59.** `snapshotLayout(s)` produces the JSON-serializable `{ version: 1, zones: {main/bottom/right: {visible}}, pinned: LayoutTab[] }` — zone visibility of all three zones plus **only pinned tabs**, in zone order `main → bottom → right` then tab order, each stripped to `{kind, clusterId, namespace, target, zone}` (no `id`, no `sessionId`, no `pinned` field). → test: `layout.test.ts::keeps only pinned tabs (zone order, then tab order), without ids or session ids`
- **B60.** `restoreLayout(snapshot)` round-trips: tabs restored `pinned: true` with `sessionId: null` and **fresh** ids `a-<n>`; first tab of each zone active; zone visibility from the snapshot; `focusedZone: "main"`; history empty; `recency` in restore order; re-snapshotting yields the same pinned list. → test: `layout.test.ts::round-trips a snapshot: pinned tabs restored pinned, no session ids, first tab active per zone`
- **B61.** `restoreLayout` treats input as **untrusted file content** (CS-07 will read `layout.json`): non-objects (`null`, `42`, `"x"`, `[]`, `true`), `version !== 1`, or a non-array `pinned` ⇒ exactly `initialShellState()` — it **never throws**. → test: `layout.test.ts::returns the initial state for non-objects and unknown versions — never throws`
- **B62.** Per-entry validation: an entry must be an object with `kind ∈ ACTIVITY_KINDS`, `zone ∈ ZONES`, `clusterId`/`namespace` strings of 1…`MAX_LAYOUT_NAME_LEN` (253) chars, `target` a string of 0…`MAX_LAYOUT_TARGET_LEN` (512) chars — invalid entries are dropped, valid neighbours kept. → test: `layout.test.ts::drops invalid entries and keeps the valid ones`
- **B63.** Restored tabs are capped at `MAX_TABS_PER_ZONE` (20) per zone; the excess is dropped. → test: `layout.test.ts::caps restored tabs per zone`
- **B64.** Malformed zone visibility (non-boolean, missing zone object) defaults to `visible: true`, and `main` is **always** visible regardless of the snapshot. → test: `layout.test.ts::defaults malformed zone visibility to visible and keeps main visible`
- **B65.** Only known fields are read (never spread/`Object.assign` of input objects): `__proto__` keys pollute nothing, and hostile extra fields (`sessionId: "evil"`, `id: "a-999"`, `pinned: false` inside `__proto__`) are ignored — restored tabs get `sessionId: null`, `pinned: true`, fresh ids. → test: `layout.test.ts::ignores prototype-pollution keys and extra fields`

### `TabStrip` component (`ui/src/components/shell/TabStrip.tsx` — hand-written `<button>` + real ARIA, **no new dependency**, architect ruling Q7 / design deviation 3)

- **B66.** Root is `role="tablist"` with `aria-label="<ZONE_LABELS[zone]> tabs"` and `data-testid="tabstrip-<zone>"`; one `<button role="tab" data-testid="tab" data-activity-id aria-selected>` per activity in order; **roving tabindex** — the active tab has `tabIndex 0`, all others `-1`. → test: `TabStrip.test.tsx::renders a labelled tablist with one tab per activity and roving tabindex`
- **B67.** With `activeId: null` the **first** tab is the focusable one (`tabIndex 0`, rest `-1`). → test: `TabStrip.test.tsx::makes the first tab focusable when none is active`
- **B68.** Tab content = `activityTitle` + `tab-context` span (the pinned cluster name, rendered **only** when `tabBadge.contextLabel` is non-null) + `tab-stale` marker (literal text `stale`, only when `tabBadge.stale` — data kinds) with `data-stale="true"` on the tab button itself. → test: `TabStrip.test.tsx::shows the context label only for tabs of another cluster; stale only for data kinds`
- **B69.** Clicking a tab calls `onFocus(id)`; each tab has a sibling close button `tab-close` (`aria-label="Close <title>"`) calling `onClose(id)`. → test: `TabStrip.test.tsx::click focuses a tab; the close button closes it`
- **B70.** The actions button `tab-menu-button` (`aria-label="Tab actions for <title>"`, `aria-haspopup="menu"`, `aria-expanded`) opens `role="menu"` `data-testid="tab-menu"` whose `role="menuitem"` entries appear in order: `Move to <label>` for each **other** zone (main → bottom → right order, current zone omitted), then `Pin`/`Unpin`, `Close`, `Close all`. → test: `TabStrip.test.tsx::the actions menu offers Move to (other zones), Pin, Close, Close all — in order`
- **B71.** Choosing an item invokes the matching callback with the tab id / target zone — `onMoveTo(id, zone)`, `onCloseAll(zone)` (per-zone), `onTogglePin(id)`, `onClose(id)` — and closes the menu. → test: `TabStrip.test.tsx::menu items call back with the tab id / zone and close the menu`
- **B72.** A pinned tab renders the `tab-pinned` marker (text `pinned` — designer-defined copy) and its menu offers `Unpin` instead of `Pin`. → test: `TabStrip.test.tsx::a pinned tab shows the pin marker and offers Unpin`
- **B73.** The menu opens via the actions button, **right-click on the tab** (`contextMenu` event `preventDefault`ed — `fireEvent.contextMenu` returns `false`), `Shift+F10`, or the `ContextMenu` key on a focused tab — with focus moved to the **first menu item**; `Escape` closes the menu and returns focus to the tab. → test: `TabStrip.test.tsx::Shift+F10 / ContextMenu / right-click open the menu; Escape closes it and refocuses the tab`
- **B74.** `ArrowRight`/`ArrowLeft` (wrapping) and `Home`/`End` move **focus only** between tabs (manual activation — `onFocus` is never called by arrow keys; activation is click/Enter/Space). → test: `TabStrip.test.tsx::arrow keys move focus between tabs (wrapping), Home/End jump; no activation`
- **B75.** Hostile cluster names (e.g. `<img src=x onerror=alert(1)>`) render as **text** in `tab-context` — no element is created (ui-shell §9; no `dangerouslySetInnerHTML`). → test: `TabStrip.test.tsx::renders hostile cluster names as text`

### UI adapter `serverVersion` (`ui/src/lib/api.ts` — the only module touching Tauri, DECISIONS #14)

- **B76.** Mock mode: `serverVersion(clusterId)` resolves `{ gitVersion: MOCK_SERVER_VERSIONS[clusterId] }` — exactly one key, camelCase wire shape (`kind-k8x-test` → `v1.33.12`, `prod-eu-west` → `v1.33.2`); **no network, ever**. Tauri mode: `unwrap(commands.clusterServerVersion(clusterId))` rethrowing the `IpcError` as-is (positional string arg per `bindings.ts`). → test: `api.version.test.ts::resolves the fixture version in the camelCase wire shape`
- **B77.** An unknown cluster id rejects with the typed `{ kind: "notFound" }` error (message `cluster `<id>` is not connected`) — the adapter **never auto-connects**. → test: `api.version.test.ts::rejects an unknown cluster with a typed notFound error (never auto-connects)`

### App wiring (`ui/src/App.tsx` — design.md §"App wiring" 1–10; `App.test.tsx` + `App.live.test.tsx` keep green **unmodified**)

- **B78.** Given no tabs, when the user connects via the picker (or `Reconnect`), then the CS-05 connect flow runs (unchanged) and the App dispatches `open { kind: "workloads", clusterId: cluster.id, namespace: cluster.defaultNamespace, target: PODS_TARGET }` (zone main, dedupe) **instead of starting a watch directly**: exactly one tab `Pods · checkout` (fixture `prod-eu-west`) appears in `zone-main`, `aria-selected="true"`, **no** `tab-context` badge, and its body is the live CS-06 `pods-view`. → test: `App.shell.test.tsx::connecting opens one Pods tab pinned to the cluster + default namespace in the main zone` *(spec R1 scenario 1)*
- **B79.** Given a live tab of cluster A, when the window connects to cluster B, then: A's subscription is unwatched; a new subscription starts for B (`{clusterId: B, namespace: B.defaultNamespace}`); the old tab **stays open** showing `tab-context` = A's name + `tab-stale`; the new tab `Pods · <B.ns>` is selected without a badge; exactly **one** `pods-view` exists at any time (UXR-1). → test: `App.shell.test.tsx::switching context keeps the old tab with its context label, marked stale (UXR-1)` *(spec R1 scenario 2)*
- **B80.** Given tabs of two clusters with the window on B, when the user focuses A's stale tab, then `liveWorkloadsId` becomes `null` (B55) — the window's current subscription is unwatched, no `pods-view` renders — and the body is `stale-tab`: the exact label `stale — pinned prod-eu-west ≠ window kind-k8x-test` + `switch-window-context` ("Switch window to <A>") + `close-stale-tab` ("Close tab"). Clicking **Switch window** reconnects to A (CS-05 flow, filter reset) and **focuses the same tab — no new tab is created** (still 2 tabs): a new subscription runs with A's pinned `{clusterId, namespace}`, the `pods-view` returns, badges swap (A's tab loses `tab-context`, B's tab gains it). The kubeconfig and its current-context are **never** written (DECISIONS #29 / UXR-2 — this is window state only). → test: `App.shell.test.tsx::a stale tab shows the pinned ≠ window label and can switch the window back without a new tab` *(spec R1 scenario 3)*
- **B81.** `Alt+←` / `Alt+→` (no Ctrl/Meta/Shift) dispatch `navigateBack`/`navigateForward` and **always call `preventDefault`** — `fireEvent.keyDown(window, …)` returns `false` even at the ends of history — because WebView2's native back/forward reloads the page and `on_page_load` would stop every watch (design threat model). History walk refocuses the previous/next tab (`aria-selected` flips). → test: `App.shell.test.tsx::Alt+← / Alt+→ walk tab history and always prevent webview navigation (UXR-14)` *(spec R3 scenario)*
- **B82.** "Move to Bottom panel" on the live pods tab: the tab and its **live view** move to `zone-bottom` (main becomes empty → `empty-main`), the activity id is unchanged so `liveId` is unchanged — **no resubscription, no unwatch** (still exactly 1 sub, `unwatched: false`). → test: `App.shell.test.tsx::Move to Bottom panel moves the live view without resubscribing` *(spec R2 scenario 1)*
- **B83.** `Ctrl+J` toggles `zone-bottom` (hidden ⇒ the section leaves the DOM): with the live tab inside, hiding **stops the watch** (`unwatched: true` — ruling Q3, R5: a hidden view is not watched); showing again **resubscribes with exactly the same args**. → test: `App.shell.test.tsx::Ctrl+J hides/shows the bottom panel; a hidden view stops watching, showing it resubscribes` *(spec R2 scenario 3)*
- **B84.** `Ctrl+Shift+Y` toggles `zone-right` the same way (key match is case-insensitive — the test dispatches `"Y"`). → test: `App.shell.test.tsx::Ctrl+Shift+Y hides/shows the right sidebar`
- **B85.** With a same-cluster pods tab already live in bottom, clicking `open-pods` in `empty-main` opens a second pods tab in main (different dedupe key only by zone — B24; same zone+args would dedupe): `liveId` switches to the focused-zone winner (B56) — the old subscription is unwatched, the new one starts with equal args; the non-live same-cluster tab's body is `tab-paused` with `resume-tab` ("Resume here"); clicking it moves the live view back (unwatch + resubscribe). At every moment exactly **one** `pods-view` exists (R5). → test: `App.shell.test.tsx::only one same-cluster Pods tab is live; the other shows paused and can resume (R5)`
- **B86.** `close-stale-tab` on a stale tab closes **only that tab** (the window stays on its cluster; the other tab is untouched). → test: `App.shell.test.tsx::Close tab on a stale tab closes only that tab`
- **B87.** "Close all" (strip menu → `closeAll {zone}` per zone; the strip entry is per-zone by design) closes every unpinned tab; if the live tab closed, `liveId` becomes `null` and the subscription stops; main shows `empty-main` whose `open-pods` button reopens + resubscribes a pods tab for the **window's** cluster/defaultNamespace. → test: `App.shell.test.tsx::Close all closes unpinned tabs, stops the live subscription and offers to reopen Pods` *(spec R2 scenario 2)*
- **B88.** A **pinned** tab survives Close all (menu "Pin" → `tab-pinned` marker appears) and, being still live, **keeps its subscription** (no unwatch) — ruling Q2. → test: `App.shell.test.tsx::pinned tabs survive Close all and keep their subscription`
- **B89.** Closing the live tab via its `tab-close` button (`aria-label="Close Pods · checkout"`) removes it, stops the subscription and the `pods-view` disappears (main → `empty-main`). → test: `App.shell.test.tsx::closing the live tab with its close button stops the subscription`
- **B90.** While the window is connected, the `Connected` banner pill contains `banner-version`: `v…` while loading, then the sanitized `gitVersion` as text (`v1.33.2` for `prod-eu-west`); switching the window's cluster **refetches** and shows the new cluster's version (`v1.33.12` for `kind-k8x-test`). Banner reads `<ctx> · <env chip> · <version> · ● connected` (ui-shell §4.1 content order). → test: `App.shell.test.tsx::the banner shows the server version of the window's cluster` *(spec R4 scenario 1)*
- **B91.** When `serverVersion` rejects (injected k8s error, reason `timeout`), the version span shows `—` with `title` carrying the sanitized reason (k8s kind → the `hint`; other kinds → `message`; neither → `unknown error`) and `aria-label="Server version unavailable: <reason>"`; the pill **still reads `connected`** and stays the single `banner-pill` — a version failure never changes the connection state (design deviation 1, ruling Q5, ipc-contract §13.1). → test: `App.shell.test.tsx::a version failure shows a dash with the sanitized reason; the banner stays connected` *(spec R4 scenario 2)*

### Cross-cutting wiring rules (design.md §"App wiring" — asserted through the tests above)

- **B92.** **One subscription effect keyed on `liveId = liveWorkloadsId(shell, windowClusterId)`**: whenever `liveId` changes — unwatch the previous subscription, reset the CS-06 filter to `EMPTY_FILTER` with `allowLarge = false` (ruling Q4: no per-tab filter memory in CS-18a; named/persistent views = CS-06b/CS-07), and subscribe with the activity's pinned scope (`namespace === "*"` → `allNamespaces: true`, else `namespace: activity.namespace`; `buildArgs` guard branch). `liveId === null` → unwatch, subscribe nothing. CS-06 Filter / Refresh / `r` / Load-anyway keep resubscribing **on the current `liveId`** exactly as before; there are never two `pods-view`s at once. → tests: `App.shell.test.tsx::Move to Bottom panel…` (id-stable move = no resubscribe), `::Ctrl+J…` (null → same-args resubscribe), `::only one same-cluster Pods tab is live…`, `::closing the live tab…`, `::Close all…`; kept-green: all 12 `App.live.test.tsx` filter/refresh paths
- **B93.** **Zone rendering:** each zone is `<section data-testid="zone-<z>" aria-label="<ZONE_LABELS[z]>">` containing its `TabStrip` + the active tab's body. `zone-main` always renders; `zone-bottom`/`zone-right` render **only when `visible && tabs.length > 0`** (hidden or empty ⇒ absent from the DOM). DOM order main → bottom → right (tab order, CS-05 ui-ux §5 page-grid rule); bottom is a strip under main ≈ 40 % height, right a ≈ 380 px column — fixed sizes, resize = P2/CS-07 (ui-ux §9 OQ-4). → tests: `App.shell.test.tsx::Move to Bottom panel…`, `::Ctrl+J…`, `::Ctrl+Shift+Y…` (presence/absence + `within(zone)` assertions) + **EVD-cs-18a-2**
- **B94.** **Main-body priority chain** (design wiring 5): (a) `contexts`/`connect` error → CS-05 `ErrorState`; (b) `connecting` → CS-05 skeleton; (c) active tab → its **tab body**: `A.id === liveId` → the intact CS-06 pods view (`pods-view`, FilterBar, PodsTable, pods `error-state`…); `tabBadge(A, window).stale` → `stale-tab` panel (B80); `workloads` of the window's cluster but not the live id → `tab-paused` + `resume-tab`; any other kind → placeholder "Not available yet" (guard B96); (d) no tab: `windowClusterId` set → `empty-main` (heading "No open tabs" + `open-pods` "Open Pods"); zero contexts → "No Kubernetes contexts found"; else → "No cluster connected" (CS-05 strings verbatim). Bottom/right bodies are **always** the tab body. → tests: `App.shell.test.tsx::Move to Bottom panel…` (empty-main), `::Close all…`, `::only one same-cluster Pods tab…` (tab-paused); kept-green: `App.test.tsx` (4), `App.live.test.tsx` (12)
- **B95.** *(guard — unreachable in CS-18a, folded into B23/B39)* App-level `onClose(id)` checks `closeRequiresConfirm(A)` first and **refuses (no-op)** when true — CS-18a can never create a session activity (no logs/terminal entry point exists yet), so the branch is defensive only; the confirm dialog arrives with CS-10/15 (ui-shell §13.3 fallback). Anchored by the helper test (B23) and the closeAll protection test (B39); verified by code review + **EVD-cs-18a-2** Close-all segment.
- **B96.** *(guard — unreachable in CS-18a, folded into B94)* The "Not available yet" tab body for non-`workloads` kinds is defensive: no CS-18a entry point creates such an activity, and `restoreLayout` is not wired to any loader. Copy defined here (designer latitude); real bodies arrive with CS-08+ per kind.
- **B97.** **Keyboard listener:** a single `keydown` listener on `window`, registered once and **removed on unmount**; matching is case-insensitive on `event.key` with modifier guards — `Alt+ArrowLeft/Right` only without Ctrl/Meta/Shift; `Ctrl|Cmd+J` only without Shift/Alt; `Ctrl|Cmd+Shift+Y`. All three always `preventDefault` (B81 rationale). Ruling Q1: on Win/Linux `Alt+←/→` intercepts unconditionally; on **macOS** editable-focus targets (input/textarea/contenteditable) are **exempt** so the native Option+Arrow word-jump keeps working, intercepted everywhere else; ui-shell §6.3's macOS `Ctrl+-`/`Ctrl+Shift+-` stay **unbound** until the CS-16 registry. → tests: `App.shell.test.tsx::Alt+← / Alt+→…`, `::Ctrl+J…`, `::Ctrl+Shift+Y…` (all assert `preventDefault` via `false` return); macOS exemption: manual smoke inside **EVD-cs-18a-2** (jsdom cannot express it — ui-ux §9 OQ-2)
- **B98.** **Version lifecycle:** whenever the window's `pinned` cluster changes, `serverVersion(pinned.id)` is fetched; **late results of a previous cluster are dropped** (request-ordering guard — a slow A response must never overwrite B's banner). The span renders inside the `Connected` **and** `Reconnecting` pills only (`v…` → text → `—`), keeping `banner-pill` unique. → tests: `App.shell.test.tsx::the banner shows the server version…` (sequential refetch), `::a version failure…` + **EVD-cs-18a-1** (switch segment) + **EVD-cs-18a-3**
- **B99.** `windowClusterId = pinned?.id ?? null` is the single source feeding `tabBadge`/`staleLabel` (strip badges, stale bodies) and `liveWorkloadsId` (live selection) — badges and liveness can never disagree about which cluster the window is on. → tests: `App.shell.test.tsx::switching context…`, `::a stale tab shows…` (badge flips both ways) + unit coverage B18–B22, B54–B57
### 3.1 Acceptance-test → B-item index (all 90 committed tests, commits `25d5dc5` + `3efe08b`)

| # | Test (file::name) | B-item(s) |
|---|---|---|
| 1 | `server_version.rs::sanitize_keeps_a_plain_git_version` | B2 |
| 2 | `server_version.rs::sanitize_keeps_provider_suffixes` | B3 |
| 3 | `server_version.rs::sanitize_strips_control_bidi_and_non_ascii_and_caps_length` | B4 |
| 4 | `server_version.rs::sanitize_falls_back_to_major_minor` | B5 |
| 5 | `server_version.rs::sanitize_fallback_parts_are_filtered_and_capped` | B6 |
| 6 | `server_version.rs::sanitize_returns_none_when_nothing_is_displayable` | B7 |
| 7 | `server_version.rs::server_version_reads_the_fake_apiserver` | B8 |
| 8 | `server_version.rs::server_version_sanitizes_a_hostile_server_string` | B4, B9 |
| 9 | `server_version.rs::server_version_times_out_on_a_hung_server` | B10 |
| 10 | `server_version.rs::server_version_maps_403_without_leaking_the_body` | B11 |
| 11 | `server_version.rs::server_version_rejects_an_empty_payload` | B12 |
| 12 | `wire_version.rs::server_version_wire_shape_is_a_single_camel_case_key` | B1 |
| 13 | `activity.test.ts::has the closed 12-kind enum including \`resources\`` | B14 |
| 14 | `activity.test.ts::has exactly the three P1 zones with menu labels` | B15 |
| 15 | `activity.test.ts::titles the pods view with its pinned namespace` | B16 |
| 16 | `activity.test.ts::titles other kinds by kind label, with the target when present` | B17 |
| 17 | `activity.test.ts::shows nothing when the tab is pinned to the window's cluster` | B18 |
| 18 | `activity.test.ts::labels + marks stale a data tab of another cluster` | B19 |
| 19 | `activity.test.ts::labels but never marks stale a session tab (keeps running on its pinned context)` | B20 |
| 20 | `activity.test.ts::treats a window without cluster as a different context` | B21 |
| 21 | `activity.test.ts::formats the stale label of ui-shell §7` | B22 |
| 22 | `activity.test.ts::is true only for session kinds that carry a live session` | B23, B95 |
| 23 | `activity.test.ts::depends on kind + clusterId + namespace + target + zone only` | B24 |
| 24 | `activity.test.ts::cannot collide through separator characters in names` | B25 |
| 25 | `shellStore.test.ts::creates a pinned-context tab in main, focuses it and records history` | B26 |
| 26 | `shellStore.test.ts::focuses an existing tab with the same dedupe key instead of duplicating` | B27 |
| 27 | `shellStore.test.ts::always creates a new tab with newTab (Shift-open)` | B28 |
| 28 | `shellStore.test.ts::opens into the requested zone and shows it` | B29 |
| 29 | `shellStore.test.ts::ignores invalid requests (unknown kind, empty cluster or namespace) and returns the same state` | B30 |
| 30 | `shellStore.test.ts::never reuses ids` | B31 |
| 31 | `shellStore.test.ts::evicts the least recently focused unpinned, non-session tab when a zone is full` | B32 |
| 32 | `shellStore.test.ts::is a no-op when a full zone has nothing evictable` | B33 |
| 33 | `shellStore.test.ts::focus of an unknown id returns the same state` | B34 |
| 34 | `shellStore.test.ts::closing the active tab activates the most recently focused remaining tab of that zone` | B35 |
| 35 | `shellStore.test.ts::closing the last tab of a side zone falls focus back to main` | B36 |
| 36 | `shellStore.test.ts::closeAll closes unpinned tabs of every zone when no zone is given` | B37 |
| 37 | `shellStore.test.ts::closeAll with a zone only touches that zone` | B38 |
| 38 | `shellStore.test.ts::closeAll never closes a tab that requires confirmation (live session — W5/W7 fallback)` | B39, B95 |
| 39 | `shellStore.test.ts::closeAll of everything leaves empty zones and no focused activity` | B40 |
| 40 | `shellStore.test.ts::moves a tab to another zone, keeps its id/pins and focuses it there` | B41 |
| 41 | `shellStore.test.ts::moving to the same zone or an unknown id is a no-op` | B42 |
| 42 | `shellStore.test.ts::walks focus history both ways without pushing new entries` | B43 |
| 43 | `shellStore.test.ts::a new focus after going back truncates the forward entries` | B44 |
| 44 | `shellStore.test.ts::re-focusing the current entry does not grow history` | B45 |
| 45 | `shellStore.test.ts::skips closed activities` | B46 |
| 46 | `shellStore.test.ts::crosses zones and re-shows the target zone` | B47 |
| 47 | `shellStore.test.ts::skips the entry that is already focused after a close fallback` | B48 |
| 48 | `shellStore.test.ts::back/forward at the ends return the same state` | B49 |
| 49 | `shellStore.test.ts::is bounded to MAX_HISTORY entries` | B50 |
| 50 | `shellStore.test.ts::hides and shows side zones; hiding the focused zone refocuses main` | B51 |
| 51 | `shellStore.test.ts::main cannot be hidden` | B52 |
| 52 | `shellStore.test.ts::togglePin flips the pin flag` | B53 |
| 53 | `shellStore.test.ts::is the focused-zone workloads tab of the window cluster` | B54 |
| 54 | `shellStore.test.ts::is null when the window has no cluster or the active tab is of another cluster` | B55 |
| 55 | `shellStore.test.ts::prefers the focused zone, then main → bottom → right, visible zones only` | B56, B92 |
| 56 | `shellStore.test.ts::ignores non-workloads active tabs` | B57 |
| 57 | `shellStore.test.ts::never mutates its input` | B58 |
| 58 | `layout.test.ts::keeps only pinned tabs (zone order, then tab order), without ids or session ids` | B59 |
| 59 | `layout.test.ts::round-trips a snapshot: pinned tabs restored pinned, no session ids, first tab active per zone` | B60 |
| 60 | `layout.test.ts::returns the initial state for non-objects and unknown versions — never throws` | B61 |
| 61 | `layout.test.ts::drops invalid entries and keeps the valid ones` | B62 |
| 62 | `layout.test.ts::caps restored tabs per zone` | B63 |
| 63 | `layout.test.ts::defaults malformed zone visibility to visible and keeps main visible` | B64 |
| 64 | `layout.test.ts::ignores prototype-pollution keys and extra fields` | B65 |
| 65 | `TabStrip.test.tsx::renders a labelled tablist with one tab per activity and roving tabindex` | B66 |
| 66 | `TabStrip.test.tsx::makes the first tab focusable when none is active` | B67 |
| 67 | `TabStrip.test.tsx::shows the context label only for tabs of another cluster; stale only for data kinds` | B68 |
| 68 | `TabStrip.test.tsx::click focuses a tab; the close button closes it` | B69 |
| 69 | `TabStrip.test.tsx::the actions menu offers Move to (other zones), Pin, Close, Close all — in order` | B70 |
| 70 | `TabStrip.test.tsx::menu items call back with the tab id / zone and close the menu` | B71 |
| 71 | `TabStrip.test.tsx::a pinned tab shows the pin marker and offers Unpin` | B72 |
| 72 | `TabStrip.test.tsx::Shift+F10 / ContextMenu / right-click open the menu; Escape closes it and refocuses the tab` | B73 |
| 73 | `TabStrip.test.tsx::arrow keys move focus between tabs (wrapping), Home/End jump; no activation` | B74 |
| 74 | `TabStrip.test.tsx::renders hostile cluster names as text` | B75 |
| 75 | `api.version.test.ts::resolves the fixture version in the camelCase wire shape` | B76 |
| 76 | `api.version.test.ts::rejects an unknown cluster with a typed notFound error (never auto-connects)` | B77 |
| 77 | `App.shell.test.tsx::connecting opens one Pods tab pinned to the cluster + default namespace in the main zone` | B78, B92, B93, B94, B99 |
| 78 | `App.shell.test.tsx::switching context keeps the old tab with its context label, marked stale (UXR-1)` | B79, B92, B99 |
| 79 | `App.shell.test.tsx::a stale tab shows the pinned ≠ window label and can switch the window back without a new tab` | B80, B94, B99 |
| 80 | `App.shell.test.tsx::Alt+← / Alt+→ walk tab history and always prevent webview navigation (UXR-14)` | B81, B97 |
| 81 | `App.shell.test.tsx::Move to Bottom panel moves the live view without resubscribing` | B82, B92, B93, B94 |
| 82 | `App.shell.test.tsx::Ctrl+J hides/shows the bottom panel; a hidden view stops watching, showing it resubscribes` | B83, B92, B93, B97 |
| 83 | `App.shell.test.tsx::Ctrl+Shift+Y hides/shows the right sidebar` | B84, B93, B97 |
| 84 | `App.shell.test.tsx::only one same-cluster Pods tab is live; the other shows paused and can resume (R5)` | B85, B92, B94 |
| 85 | `App.shell.test.tsx::Close tab on a stale tab closes only that tab` | B86, B94 |
| 86 | `App.shell.test.tsx::Close all closes unpinned tabs, stops the live subscription and offers to reopen Pods` | B87, B92, B93, B94 |
| 87 | `App.shell.test.tsx::pinned tabs survive Close all and keep their subscription` | B88 |
| 88 | `App.shell.test.tsx::closing the live tab with its close button stops the subscription` | B89, B92 |
| 89 | `App.shell.test.tsx::the banner shows the server version of the window's cluster` | B90, B98 |
| 90 | `App.shell.test.tsx::a version failure shows a dash with the sanitized reason; the banner stays connected` | B91, B98 |

B-items without an automated test: **B13** (command body — `k8x-app` has no test targets, tauri#14580) → evidence **EVD-cs-18a-3** (console steps §4.5 + real-app banner) and **EVD-cs-18a-4**; guards **B95/B96** are folded into B23/B39 and B94 as annotated; the macOS editable-focus exemption inside **B97** is a manual smoke step within **EVD-cs-18a-2** (ui-ux §9 OQ-2). Everything else maps to the tests above; cross-cutting items B92–B94, B98, B99 are asserted through the listed `App.shell` tests.

**Kept-green suites** (not CS-18a acceptance, must not regress and must not be modified — tasks.md READ-ONLY): `App.test.tsx` (4, CS-05), `App.live.test.tsx` (12, CS-06 — the B92 effect must preserve every filter/refresh/reconnect path), plus all CS-01…CS-06 Rust/UI suites (tasks.md old totals: Rust 140 · UI 103 — the Rust figure is inconsistent with the stated 150 total, §9 N1).
## 4. Flows

### 4.1 Main flow (connect → zoned live shell)

```mermaid
sequenceDiagram
  participant U as User
  participant App as App.tsx (shell + CS-06 view)
  participant SR as shellReducer / selectors (B26-B58)
  participant API as lib/api.ts (B76/B77 + CS-06 watchPods)
  participant CMD as k8x-app cluster_server_version (B13)
  participant K as k8x-kube version (B2-B12)
  participant S as K8s API

  U->>App: select context (CS-05 picker) or Reconnect
  App->>API: connect(ctx) → ClusterDto (frozen CS-05)
  App->>SR: open {workloads, cluster.id, defaultNamespace, v1/pods} (B78, dedupe B27)
  SR-->>App: shell state → liveId = liveWorkloadsId(shell, windowClusterId) (B54-B57)
  App->>API: effect on liveId: unwatch old, reset filter, watchPods(pinned scope) (B92)
  App->>API: serverVersion(pinned.id) (B98; drop late results)
  API->>CMD: commands.clusterServerVersion(clusterId)
  CMD->>CMD: validate_arg ≤253 → lock/clone/unlock → notFound if absent (no auto-connect)
  CMD->>K: server_version(&conn, 10s)
  K->>S: GET /version (timeout-bounded)
  S-->>K: Info (untrusted)
  K-->>CMD: sanitize_version → {gitVersion} | K8xError (timeout / invalid / mapped)
  CMD-->>API: ServerVersion | IpcError
  API-->>App: banner-version: v… → v1.33.2 | — + reason (B90/B91)
  Note over App: CS-06 watch path unchanged: watch-batch → liveStore → pods-view inside the active tab body
```

### 4.2 Alternative flows

1. **Context switch (UXR-1):** picker/Reconnect on cluster B while A's tab is live → connect B → `open` B's pods tab (dedupe may focus an existing one) → `windowClusterId` changes → badges recompute (A's tab: `tab-context` + `stale`), `liveId` moves to B's tab → A's subscription unwatched, B's started (B79, B92, B99). Old tabs are never re-targeted or closed.
2. **Stale tab recovery:** focus A's stale tab → `liveId = null` → current subscription unwatched, body = `stale-tab` (B80). **Switch window to A** = flow (1) in reverse but with `focus(A.id)` instead of `open` — no new tab; the kubeconfig file is never touched (DECISIONS #29). **Close tab** removes only that tab (B86). The Rust connection for the *other* cluster stays in `AppState` (no disconnect on switch — pre-existing CS-05/06 behaviour; cleanup policy out of scope, §9 Q6).
3. **Move between zones:** strip menu "Move to Bottom panel / Right sidebar / Main area" → `moveTo` (B41) → same activity id ⇒ `liveId` unchanged ⇒ **no resubscription** (B82); the destination zone becomes visible + focused; the source zone may fall empty → `empty-main` + "Open Pods" (B87/B94).
4. **Hide/show zones:** `Ctrl+J` / `Ctrl+Shift+Y` → `toggleZone` (B51/B52, ruling Q3). Hiding the zone that holds the live tab makes it ineligible → `liveId` changes (to another visible winner or `null`) → unwatch (B83/B92). Showing re-runs the effect → resubscribe with the same args. Hiding a zone without the live tab changes no subscription.
5. **Paused / resume (R5):** a second same-cluster pods tab (different zone, or Shift-open) is **paused** — body `tab-paused` + "Resume here" (B85/B94). Resume = `focus(A.id)` → zone priority moves `liveId` → old sub unwatched, new sub with equal args. Exactly one live view per cluster at all times.
6. **Close / Close all:** `tab-close` → App checks `closeRequiresConfirm` (always false in CS-18a — guard B95) → `close` (B35/B89); if the live tab closed, the effect unwatches (B92). Menu "Close all" → `closeAll {zone}` (per-zone; B37–B40, B87); pinned + live-session tabs survive (ruling Q2). If the live tab closed, `empty-main` offers "Open Pods". The global palette command `workbench.closeAllTabs` arrives with CS-16.
7. **History navigation (UXR-14):** every focus (open/click/Enter/move/navigate) records history (B26/B43–B50, bounded 50, closed tabs skipped, forward truncated on new focus). `Alt+←/→` walk it and **always** preventDefault — WebView2 back/forward would reload the page and `on_page_load` stops every watch (B81/B97). Landing in another zone re-shows + focuses it (B47).
8. **Zone-full eviction:** opening a 21st tab in a zone evicts the LRU unpinned non-session tab (B32); nothing evictable → the open is refused silently (same state, B33).
9. **Version failure paths (ruling Q5):** timeout (10 s bound) → `—` + hint tooltip; 403/RBAC → `—` + mapped reason (never a body); garbage payload → `—` + "invalid version response" hint. The banner state machine is **unaffected** (still `connected`/`Reconnecting`); reachability keeps being reported by the CS-06 watch states. Retry = reconnect or next context switch (B98 refetch); no automatic retry loop.
10. **Connect fails:** CS-05 flows unchanged — `ErrorState` in main (priority (a), B94), banner `Disconnected` + Reconnect; no tab is opened, no version fetch.
11. **Cancel / teardown:** there is no long-running cancellable UI operation added by CS-18a; `unwatch` remains the cancel (CS-06 B33/B36 semantics). Window reload/close: watches cleaned by `stop_window_watches` (CS-06); `cluster_server_version` needs no cleanup (request/response, 10 s bound — B13).
12. **Layout snapshot (internal):** `snapshotLayout`/`restoreLayout` are shipped as pure functions for CS-07's `layout.json` persistence — **not wired to any file or loader in CS-18a** (B59–B65).

### 4.3 Fixture (mock) flow

`pnpm -C ui dev` (no Tauri, no network): connect `prod-eu-west` → tab `Pods · checkout` → CS-06 mock batch (10 `MOCK_PODS`) → banner `◆ prod-eu-west ·PROD· v1.33.2 · ● connected` (`MOCK_SERVER_VERSIONS`); switch to `kind-k8x-test` → `Pods · default`, stale badges, `v1.33.12`; unknown ids reject `notFound` (B77). All zones/keys/menus work identically; statusbar keeps the `mock data` chip. This is the capture mode for **EVD-cs-18a-1/2**.

### 4.4 Live behaviour on kind (EVD-cs-18a-3)

Real Tauri app against `./.tmp/kubeconfig` (`just kind-up`; `pnpm -C ui build` + `cargo run -p k8x-app` per tasks.md §Verification — no new `just it` target): connect `kind-k8x-test` → banner shows the **real** `v1.33.x` from the kind apiserver; `Alt+←/→` never reloads the webview (watch survives — tasks.md DoD); devtools console steps below.

### 4.5 Evidence capture script (manual console steps, EVD-cs-18a-3)

Webview devtools console (fixture cluster only; positional arg per `bindings.ts`): `commands.clusterServerVersion("")` → `invalid` "`cluster_id` must not be empty …" (B13); `commands.clusterServerVersion("nope")` → `notFound` "cluster `nope` is not connected", **no auto-connect** (B13); `commands.clusterServerVersion("kind-k8x-test")` → `{gitVersion: "v1.33.x"}` + matching banner screenshot (B90). **EVD-cs-18a-1** (mock-mode video): connect prod-eu-west → switch to kind-k8x-test → old tab context label + stale → click → "Switch window to prod-eu-west". **EVD-cs-18a-2** (video): Move to Bottom/Right, `Ctrl+J`, `Ctrl+Shift+Y` (+ macOS Option+Arrow editable-exemption smoke, OQ-2), `Alt+←/→`, Close all + Open Pods. **EVD-cs-18a-4**: `just check`, `just ui-check`, `BASE_REF=44769bb just guard` logs.

## 5. States & data

UI wireframes per state: `ui-ux.md` §4 (S1–S17; cites ui-shell §7 matrix + §4.2 state machine — not redefined). Shell state = `ShellState` (activities, zones, focus, history, recency — B26–B58); version state = `{loading | ok(gitVersion) | err(reason)}` per window cluster (B90/B91/B98).

| State | Trigger | What user sees | IPC error / wire |
|---|---|---|---|
| no-context | `cluster_list_contexts` → `[]` | CS-05 placeholder "No Kubernetes contexts found" (B94d); banner `No cluster` | — |
| no-cluster | contexts exist, none connected | CS-05 placeholder "No cluster connected" (B94d); banner `No cluster`; picker | — |
| connecting | picker/Reconnect/switch-window | CS-05 skeleton (B94b); banner `◌ Connecting <ctx>…` — **no version span** | — |
| connected, version loading | connect OK, fetch in flight | live pods tab; banner `◆ <ctx> ·<chip>· v… · ● connected` | — |
| connected, version ok | `serverVersion` resolved | banner `◆ <ctx> ·<chip>· <gitVersion> · ● connected` (B90) | `{gitVersion}` |
| connected, version err | timeout / 403 / invalid payload | banner unchanged + version span `—` with tooltip reason (B91) | `IpcError` k8s (`timeout` / `Forbidden` / `invalid version response`) |
| reconnecting | CS-06 watch transient loss | CS-06 S10 frame; pill `◆ <ctx> ·<chip>· <version> · ◌ Reconnecting… (retry N)` (version span kept — B98) | `WatchStatus reconnecting` |
| disconnected | CS-05 connection-level failure | CS-05 `ErrorState` (B94a) + banner `✕ Disconnected — <ctx>` + Reconnect | per CS-05 catalog |
| stale tab focused | focus a data tab of another cluster | `stale-tab`: `stale — pinned A ≠ window B` + "Switch window to A" + "Close tab"; no pods-view; subscription stopped (B80) | — |
| tab paused | focus a same-cluster workloads tab that is not the live id | `tab-paused`: "View paused" + "Resume here" (B85) | — |
| empty main | connected, no main-zone tab | `empty-main`: "No open tabs" + "Open Pods" (B87/B94d) | — |
| zone hidden | `Ctrl+J` / `Ctrl+Shift+Y` | zone section absent from DOM; live tab's watch stopped if it was inside (B83) | — |
| tab menu open | actions button / right-click / Shift+F10 / ContextMenu | `tab-menu` items: Move to ▸ other zones · Pin/Unpin · Close · Close all (B70) | — |
| zone full | 21st open | LRU unpinned non-session tab evicted silently (B32); nothing evictable → refused (B33) | — |
| mock mode | `!isTauri() \|\| VITE_K8X_MOCK` | identical UI + `mock data` chip; fixture versions (B76) | — (fixtures only) |

Data notes: activity ids `a-<n>` monotonic, never reused (B31); history ≤ 50 (B50); tabs ≤ 20/zone (B32); version string ≤ 64 ASCII graphic chars (B4); layout bounds 253/512 (B62); `windowClusterId` derives solely from the window's `pinned` ClusterDto (B99).
## 6. Errors & messages

Rules (unchanged from CS-05/06): `IpcError` `message`/`hint`/`reason` render **verbatim** (D7) — static, sanitized strings by construction; `map_kube_error` never carries `Status.message`/bodies (ipc-contract §8.2). All UI strings are English. Never echo secrets, tokens, request bodies, or untrusted cluster text.

**Rust — `version.rs` (frozen constants + module contract; exact strings):**

| Case | Error | Exact wording |
|---|---|---|
| Timeout elapsed (B10) | `K8xError::K8s { code: Unknown, reason: "timeout", hint }` | hint: `no response from the API server within <N>s — check VPN/proxy, cluster health, or a pending exec-plugin login` (`<N>` = `timeout.as_secs()`; **10** in the app) |
| Unusable payload (B12) | `K8xError::K8s { code: Unknown, reason: "invalid version response", hint }` | hint: `the API server returned no usable version — retry; if it persists, check the server URL` |
| API/transport error (B11) | `error::map_kube_error(e, "get", "/version", None)` | CS-02/05 catalog verbatim (e.g. 403 → `Forbidden` + "check RBAC…" hint); never a body |

**Rust — command boundary (`validate_arg`, CS-05 frozen wording; B13):**

| Case | IpcError | Exact message |
|---|---|---|
| Empty/blank `cluster_id` | `invalid` | `` `cluster_id` must not be empty — provide a value and retry `` |
| `cluster_id` > 253 chars | `invalid` | `` `cluster_id` is too long (max 253 chars) — shorten the value and retry `` |
| Not connected | `notFound` | ``cluster `<id>` is not connected`` (never auto-connect) |

**UI — shell strings (frozen by tests unless marked † = designer-defined here, feature §9 last note):**

| Surface | Exact wording |
|---|---|
| Stale label (B22, ui-shell §7) | `stale — pinned <a.clusterId> ≠ window <windowClusterId ?? "none">` |
| Stale tab buttons (B80) | `Switch window to <A.clusterId>` · `Close tab` |
| Paused tab (B85) | button `Resume here`; heading `View paused` †; body `Only one pods view per cluster is live. Resume this tab to move the live view here.` † |
| Empty main (B87/B94) | heading `No open tabs`; button `Open Pods`; body `Open the pods table for <ctx>, or switch context in the title bar.` † |
| Non-workloads body (B96, guard) | `Not available yet` † |
| Tab titles (B16/B17) | `Pods · <ns>` / `Pods · all namespaces` / `<Kind label>` (`Overview, Pods, Resources, Inspector, YAML, Diff, Logs, Terminal, Sessions, Settings, Topology, AI`) + ` · <target>` when non-empty |
| Pin marker (B72) | `pinned` † (in `tab-pinned`; the frozen tests assert presence, not text) |
| Tab menu items (B70) | `Move to Main area` / `Move to Bottom panel` / `Move to Right sidebar` (other zones only, main → bottom → right order) · `Pin` / `Unpin` · `Close` · `Close all` |
| ARIA (B66/B69/B70) | tablist `<Zone label> tabs`; close button `Close <title>`; menu button `Tab actions for <title>`; zone sections `<Zone label>` (ZONE_LABELS: `Main area` / `Bottom panel` / `Right sidebar`) |
| Banner version (B90/B91) | loading `v…`; ok `<gitVersion>`; error `—` with `title` = reason and `aria-label` = `Server version unavailable: <reason>` |
| Version reason rule (B91) | `kind: "k8s"` → the error's `hint`; any other kind → its `message`; neither present → `unknown error` † |
| CS-05 placeholders kept | `No Kubernetes contexts found` / `Add a kubeconfig or set the KUBECONFIG environment variable, then restart k8x.` · `No cluster connected` / `Select a kubeconfig context in the title bar to see its pods.` · banner `◌ Connecting <ctx>…` / `✕ Disconnected — <ctx>` / `◆ <ctx> <chip> ● connected` / `◌ Reconnecting… (retry N)` / `No cluster`; env chip `PROD` (`/(prod\|prd\|live)/i`) else `unclassified` |

## 7. Security & privacy notes

Design.md §Threat model (Zone B) — all nine rows, with the enforcing B-items:

- **Hostile `/version` strings** (ESC/OSC-8 hyperlink/bidi/HTML, extreme length) from a spoofed/MITM apiserver: `sanitize_version` keeps ASCII graphic only, ≤ 64 chars; every other `Info` build field is dropped and never leaves the module (B1–B7); end-to-end test with an OSC-8 payload (B9); UI renders the result **text-only** (ui-shell §9, B75 pattern; no `dangerouslySetInnerHTML`).
- **Hung server / exec plugin awaiting login:** `tokio::time::timeout` 10 s (B10); the `connections` lock is released **before** the await (B13); no retry loops; no background task — nothing survives the request.
- **Body/token leakage in errors:** `map_kube_error` invariant (no `Status.message`) with an explicit marker test (B11); hints are static strings (B10/B12); `IpcError` never carries bodies (ipc-contract §8.2).
- **Hostile IPC args:** `validate_arg` ≤ 253 at the boundary, field named, value never echoed; unknown cluster → `notFound`, **never auto-connect** (B13/B77).
- **Resource leaks on window reload/destroy:** the command is pure request/response — no task/state/event to clean up; watches keep the CS-06 `stop_window_watches` path (B13, §4.2 flow 11).
- **Hostile `layout.json`** (read by CS-07 later): `restoreLayout` validates every field/length/count, never throws, never spreads input objects (`__proto__` immune), caps 20/zone, 253/512 bounds (B61–B65).
- **Cluster mix-up (UXR-1):** activities hard-pin `clusterId`+`namespace` at open (B16/B26); a tab of another cluster can never show the window cluster's data — it renders the stale panel instead (B80); `windowClusterId` is the single source for badges and liveness (B99); exactly one subscription, always scoped to the live tab's pinned context (B92).
- **Silent session kill (W5/W7):** `closeRequiresConfirm` protects live-session tabs in `close`/`closeAll`/LRU eviction (B23/B32/B39); the App-level refusal guard (B95) until CS-10/15 confirm flows.
- **`Alt+←` webview reload → all watches stopped:** unconditional `preventDefault` on the shell bindings (B81/B97), asserted by tests (`fireEvent.keyDown` → `false`) and by the real-app check (tasks.md DoD, EVD-2).
- **Kubeconfig is never written** and `current-context` never changed — "Switch window to <ctx>" is window state only (DECISIONS #29 / UXR-2; B80). No Zone A file is touched (tasks.md FORBIDDEN); no new dependency (Rust or npm — ruling Q7); `version.rs` logs nothing (no `tracing` added); mock mode has no network (ipc-contract §8.7).

## 8. Out of scope (implementer MUST NOT build these)

- **CS-18b auth-wait** (UXR-20 `Connecting` sub-state, browser-login/MFA message, Cancel, `cluster_connect_cancel`, `cancelled` IpcError variant — Zone A, separate branch/change); the timeout hint may *mention* exec-plugin login (frozen string) but no auth-wait UI exists.
- **`layout.json` persistence** — any file read/write, settings keys, debounce/rollback (CS-07, Zone A `k8x-config`); CS-18a ships only the pure snapshot/restore functions (B59–B65), unwired.
- **Command registry / palette / `keybindings.json` rebinding / `?` cheat-sheet / global `workbench.closeAllTabs`** → CS-16; bindings stay hardwired (as CS-06) and the strip menu's Close all is per-zone.
- **Other activity bodies:** overview, resources, inspector, YAML, diff, logs, terminal, sessions, settings, topology, AI → CS-08/09/10/13a/15/16+; only `workloads` renders a real view (others hit the B96 guard placeholder — no entry point creates them).
- **Session lifecycle & confirm dialogs** ("N sessions will stop", Stop session, Sessions panel, idle timeout) → CS-10/15 (W5/W7 rule — ui-shell §3/§13.3).
- **Drag & drop between zones, left zone receiving tabs, pop-out windows, split view, multi-window/fleet** → P2/P3 (ui-shell §2.2; demo menu items are draft — §9 N2).
- **Zone resize / draggable splitters** → P2/CS-07 (fixed ≈40 % / ≈380 px — B93, ui-ux §9 OQ-4); **per-tab filter memory / named views** → CS-06b/CS-07 (ruling Q4 — filter resets on liveId change, B92).
- **Connection GC/LRU policy for stale Rust connections** after window context switches → follow-up note (§9 Q6); CS-18a changes nothing here.
- **Interactive left sidebar / activity rail** → CS-16+ (the CS-05 static placeholder stays); namespace switcher (`workbench.switchNamespace`), breadcrumb, deep links → CS-16; per-tab namespace re-pinning → never (the pin is the contract; `-n`/`-A` filters are CS-06 view-level overrides that do not change it — design deviation 5).
- **Any change to frozen surface:** `cluster_connect`, `ClusterDto` (no version field — deviation 2), `PodRow`, `resource_*`, `App.test.tsx`/`App.live.test.tsx`, Zone A files, `zones.toml`; **no new dependencies** (crate or npm); no `cargo generate-lockfile`.

## 9. Spec conflicts / open questions

Recorded, not resolved here (designer must not pick sides). Q1–Q7 are **architect rulings** relayed in the planning conversation (2026-11-12) on design.md §"Câu hỏi mở cho architect" — baked into the B-items above, to be confirmed by `design-review.md` before implementation. N1–N2 are source notes.

- **Q1 (macOS back/forward — ruling).** design.md OQ1: ui-shell §6.3 lists macOS `Ctrl+-`/`Ctrl+Shift+-` for `navigateBack/Forward`, while CS-18a freezes `Alt+←/→` on every OS with unconditional `preventDefault`. **Ruled:** Win/Linux intercept unconditionally; **macOS exempts editable-focus targets** (input/textarea/contenteditable) so the native Option+Arrow word-jump survives, and intercepts everywhere else; `Ctrl+-`/`Ctrl+Shift+-` stay **unbound** until the CS-16 registry introduces per-OS bindings. Recorded as a temporary documented deviation (B97; ui-ux §5/§9 OQ-2).
- **Q2 (Close all semantics — confirmed).** Close all keeps pinned tabs and live-session tabs (VS Code-style) — B37–B40, B87/B88; the session-confirm flow arrives with CS-10/15.
- **Q3 (hidden zone stops the watch — confirmed).** Hiding a zone makes its active tabs ineligible for `liveId` (R5/ADR-003: only watch what is open **and visible**); showing resubscribes with the same args — B56, B83, B92. Accepted UX trade-off: the user may notice the pause; the statusline/banner surface the resubscribe (CS-06 S4 semantics).
- **Q4 (filter reset on live-tab change — confirmed).** No per-tab filter memory in CS-18a: every `liveId` change resets to `EMPTY_FILTER`/`allowLarge=false` (B92); per-tab/named/persistent views = CS-06b/CS-07.
- **Q5 (`/version` does not gate `Connected` — confirmed).** design.md deviation 1 stands: the banner is `connected` as soon as `cluster_connect` succeeds; version failure renders `—` + reason only (B91). ui-shell §4.2's "Connected = ClusterDto + /version OK" is amended by its own §4.2 CS-18a update note + ipc-contract §13.1; **finalized in CS-18b** when the connect flow is revisited.
- **Q6 (stale Rust connections after window context switch — out of scope).** Switching the window's cluster leaves the previous `ClusterConnection` in `AppState` (pre-existing CS-05/06 behaviour; stale tabs cost no watch but hold a connection). No CS currently owns a connection cleanup/LRU-idle policy — **follow-up note for the task-planner** (no UI surface in CS-18a; not a conflict, a gap).
- **Q7 (TabStrip implementation — ruled).** Hand-written `<button>` + real ARIA (roving tabindex, `role=tablist/tab/menu/menuitem`), **no new dependency** — Base UI is not in `ui/package.json`; DECISIONS #8 applies again when primitives are added by their own change (design deviation 3).
- **N1 (tasks.md Rust count mismatch — note).** tasks.md §"Trạng thái test lúc commit [red]" states old suites Rust **140** and total "Rust 150 test (10 đỏ)" — but 140 + 12 new (`server_version.rs` 11 + `wire_version.rs` 1) = **152**. The UI figures are consistent (103 + 78 = 181, 65 red ✓). The committed test files are the source of truth; no interface impact. tasks.md should be corrected at the next tick (allowed file: `openspec/changes/cs-18a-shell-foundation/**`). Same pattern as CS-06 feature §9 Q1.
- **N2 (demo HTML divergence — note).** The draft demo's tab context-menu mockup (`k8x-ui-demo.html` lines ≈928–934) shows `Move to ▸ Main · Bottom · Right sidebar · Left`, `⧉ Pop out`, `📌 Pin activity`, `■ Stop session`, `✕ Close tab (session vẫn sống)`. The frozen CS-18a menu is `Move to` (other **P1** zones only — no Left), `Pin`/`Unpin`, `Close`, `Close all` — **no Pop out (P2), no Stop session (CS-10/15)**. Approved docs win (ui-shell §1 precedence); demo v0.4 fix is its owner's task (ui-shell §11.8/§13.8).
- **Wording defined here (no source conflict):** design.md/tests freeze the strings quoted in §6; the copy marked † (empty-main body, tab-paused heading/body, pin-marker text `pinned`, "Not available yet", the non-k8s version-title fallback `unknown error`) is designer-defined — tests constrain only presence/testids, so the review may adjust wording without touching frozen surface. Close/menu sibling buttons follow their tab's roving `tabIndex` (designer-defined; tests do not constrain it) — keyboard path to a non-active tab's menu is `Shift+F10`/`ContextMenu` after arrow-focus, or Enter-to-activate then menu (ui-ux §5).





