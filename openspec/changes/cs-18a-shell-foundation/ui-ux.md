# cs-18a-shell-foundation — UI/UX

Companion to `feature.md` (same directory; B-item numbers referenced below). Follows **`docs/vi/design/ui-shell.md` v1.0 APPROVED** and **`docs/vi/design/ipc-contract.md` v1.0 APPROVED** (incl. **§13** — the CS-18a update: server version = separate command, `/version` failure never gates `Connected`); visual reference `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: on conflict the approved docs win; its tab-menu mockup diverges, feature §9 N2). Frozen interfaces: `design.md` (+ §"App wiring" 1–10) and the committed acceptance tests (commits `25d5dc5` + `3efe08b`, docs freeze `c2481a3`). No IPC command, field, keybinding, string, or testid is invented here beyond those sources; where they leave copy/layout open, this doc defines it (designer latitude — feature.md §9 last note, marked †). Architect rulings Q1–Q7 (feature §9) are baked in.

**Citation index (cite, do not redefine — ui-shell footer requires §3/§5.3/§6.3/§7/§9 per-change):**

| Source section | Governs in this doc | Honoured at |
|---|---|---|
| ui-shell §2.2 (zones) | P1 = main + bottom + right; Move-to via context menu/command; DnD + left-zone tabs = P2; zones hide/show by command; fixed sizes until resize (P2/CS-07) | §1, §2, §4 S9–S11 |
| ui-shell §3 (activity model & tab rules) | activity pins `clusterId`+`namespace` at open; context label on tab when ≠ window; data tabs `stale`, session tabs keep running; dedupe on open (Shift = new tab); 20 tabs/zone with LRU eviction of unpinned non-session; pin (D8); Close all (UXR-14); W5/W7 fallback; tab context-menu contents | §1, §3, §4 S5–S8/S12, §5 |
| ui-shell §4.1/§4.2 (banner + state machine) | banner always visible; content = context · env chip · **server version** · connection state; `No cluster` valid; prod accent; **CS-18a update note**: version via separate command, `—` + reason on failure, `Connected` not gated; connection problems always surface on the banner | §2, §4 S3/S13–S16 |
| ui-shell §5.3 (resource table + filter bar) | the live pods view inside a tab body is the **unchanged CS-06 surface** (frozen columns, chips, virtualization, density, freshness) | §2, §4 S4, §5 |
| ui-shell §6.3 (default keybindings) | `workbench.navigateBack/Forward` `Alt+←/→`, `workbench.togglePanel` `Ctrl+J`, `workbench.toggleAuxBar` `Ctrl+Shift+Y`, `workbench.closeAllTabs` (palette → CS-16); avoid `F5`/`Ctrl+R`; macOS `Ctrl+-`/`Ctrl+Shift+-` row — ruled unbound until CS-16 (Q1) | §5 |
| ui-shell §7 (state matrix — mandatory) | every applicable state has a frame below; `stale — pinned <ctx> ≠ window <ctx>` row = keep tab, dim + label + actions; skeleton for loading; D7 empty states with next step | §4 |
| ui-shell §9 (untrusted content) | text-only rendering, no `dangerouslySetInnerHTML`, ANSI/bidi stripped outside terminal (Rust-side for `/version`), CSP unchanged | §7 |
| ui-shell §10 (accessibility) | real buttons, roving tabindex, token focus ring, keyboard-only 100 %, no colour-only status (D3), reduced motion, axe-core CI | §6 |
| ui-shell §13.1/§13.3/§13.9 (review rulings) | 12-kind enum incl. `resources`; CS-18 = ruling (a) shell foundation; close-session confirm fallback; limit 20/zone; sentinel `"*"` | §1, §3, §5 |
| ipc-contract §5.2/§6.3 (🧊 CS-18a rows) | `ServerVersion { gitVersion }`; `cluster_server_version(clusterId)` — timeout 10 s, sanitized, `notFound` no auto-connect, request/response only | §3, §4 S13–S15 |
| ipc-contract §8.2/§8.4 | error fields never carry bodies/tokens; event routing is not a security boundary (CS-06 watch path unchanged) | §7 |
| ipc-contract §13 (CS-18a update) | version failure ≠ connection state; untrusted `/version` reduced in Rust | §4 S15, §7 |
| CS-05 `ui-ux.md` / CS-06 `ui-ux.md` (same repo) | shell chrome (titlebar/sidebar/statusbar), banner pill variants, `ErrorState` frames, placeholders, pods-view internals (toolbar/filter/chips/table/statusline) — reused unchanged except the version segment | §2, §4 S1–S4/S13–S17 |

**UXR coverage (ui-shell header directive — CS-18a scope):**

| UXR | How this UI meets it | Beyond frozen scope |
|---|---|---|
| **UXR-1** — activities hard-pin context + namespace (P0) | every tab records `clusterId`+`namespace` at open (B26); tabs of another context keep their meaning, show the context name + `stale` marker (S5), and their body refuses to show foreign data — `stale — pinned ≠ window` + Switch/Close actions (S6); exactly one live subscription, always scoped to the live tab's pin (B92) | inspector/log/terminal activities → CS-08/10/15 |
| **UXR-2** — never write `current-context` (P0) | "Switch window to <ctx>" is window state only (connect + focus, B80); no kubeconfig write anywhere; session tabs keep their pinned context label (B20) | terminal pinning mechanism → CS-10 (Zone A) |
| **UXR-14** — durable activities + history (P0) | bounded focus history (50) with `Alt+←/→` that never reloads the webview (S4/§5, B81/B97); Close all keeps pinned + session tabs (Q2); pinned tabs are layout-snapshot ready for CS-07 restore (B59–B65, unwired) | palette `workbench.closeAllTabs`, rebindable keys → CS-16; persistence → CS-07 |
| **UXR-20** — interactive auth (exec plugin/MFA) | **not in CS-18a** — the timeout hint mentions pending exec-plugin login (frozen string) but no `auth-wait` sub-state/Cancel exists | → **CS-18b** (Zone A) |

---

## 1. Placement

### 1.1 Where it lives in the shell

CS-05/06 chrome stays (titlebar cells, static sidebar placeholder, statusbar). CS-18a restructures the **main content column** into the three P1 zones of ui-shell §2.2 and adds the banner **version segment**:

- **Titlebar:** `BannerPill` (`banner-pill`) gains `<span data-testid="banner-version">` inside the **Connected** and **Reconnecting** variants only (ui-shell §4.1 content order: `◆ <ctx> ·<env chip>· <version> · <state>`); all other variants (Connecting/Disconnected/No cluster) are unchanged CS-05 — no version span while there is no confirmed connection. ContextPicker unchanged.
- **Page grid, main content column** (DOM order = tab order, §5): `<section data-testid="zone-main" aria-label="Main area">` — **always rendered**; `<section data-testid="zone-bottom" aria-label="Bottom panel">` — strip under main, ≈ 40 % height, rendered only when `visible && tabs.length > 0`; `<section data-testid="zone-right" aria-label="Right sidebar">` — ≈ 380 px right column, same render rule (fixed sizes; resize = P2/CS-07, §9 OQ-4). Each zone = `TabStrip.tsx` (rendered only while it has tabs — an empty strip shows nothing) + the active tab's **body**.
- **Left sidebar:** stays the static CS-05 placeholder (interactive activity rail → CS-16+; feature §8). **Bottom/right zone content** in CS-18a is only moved pods tabs (Move to ▸) — Terminal/Logs/Inspector kinds exist in the enum but have no entry point yet (feature B96 guard).
- **Statusbar:** unchanged (`● <ctx> connected` · `k8x <version>` · `mock data` chip in fixture mode).

### 1.2 How the user gets there

Launch → ContextPicker → select a context → connect → a `Pods · <defaultNamespace>` tab opens (or the identical existing tab is focused — dedupe, ui-shell §3) in the **main** zone and goes live automatically (B78); the banner starts showing `v…` → the sanitized `gitVersion` (B90/B98). Everything else is tab/zone interaction: click tabs, `tab-close`, the `tab-menu-button` (or right-click / `Shift+F10` / `ContextMenu` key) for **Move to ▸ / Pin / Close / Close all**; `empty-main` → "Open Pods"; stale tab → "Switch window to <ctx>" / "Close tab"; paused tab → "Resume here". Keys: `Alt+←/→`, `Ctrl|Cmd+J`, `Ctrl|Cmd+Shift+Y` (§5) — hardwired until the CS-16 registry (command IDs reserved: `workbench.navigateBack/Forward`, `workbench.togglePanel`, `workbench.toggleAuxBar`; the strip menu's "Close all" is per-zone — the global `workbench.closeAllTabs` palette command arrives with CS-16).

## 2. Mockup — main state (S4: connected, one live pods tab, dark theme `k8x-dark`)

Fixture values = `mock-data.ts` (`prod-eu-west` → ns `checkout`, `v1.33.2`; CS-06 ui-ux §2 rows).

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLEBAR — App.tsx (CS-05 grid; banner after main in DOM → tabs last, §5)                       │
│  k8x      [◆ prod-eu-west ·PROD· v1.33.2 · ● connected]        [ prod-eu-west           ▾]     │
│  logo      BannerPill (banner-pill) └ banner-version            ContextPicker (context-picker)  │
├──────────────┬───────────────────────────────────────────────────────────────────────────────┤
│ SIDEBAR      │ ZONE-MAIN — <section data-testid="zone-main" aria-label="Main area">            │
│ (static CS-05│ ┌───────────────────────────────────────────────────────────────────────────┐ │
│ placeholder, │ │ TABSTRIP — TabStrip.tsx (role="tablist" aria-label="Main area tabs",      │ │
│ unchanged)   │ │            data-testid="tabstrip-main")                                   │ │
│              │ │ ┌───────────────────────────────┐                                         │ │
│              │ │ │ Pods · checkout          ✕ ⋯  │ ← button role="tab" aria-selected="true"│ │
│              │ │ └───────────────────────────────┘   data-activity-id="a-1"; ✕ = tab-close │ │
│              │ │   (no tab-context / tab-stale —     ⋯ = tab-menu-button (aria-haspopup)   │ │
│              │ │    tab pinned to window cluster)                                          │ │
│              │ ├───────────────────────────────────────────────────────────────────────────┤ │
│              │ │ TAB BODY = the intact CS-06 pods view (ui-shell §5.3 — unchanged):        │ │
│              │ │  Pods · namespace: checkout ● Live · updated 3s ago [Density][⟳ Refresh]  │ │
│              │ │  [ / Filter — text · !text · /regex/ · -l · -n · -A ________________ ]    │ │
│              │ │  ┌──────────────┬────────────────────────────┬───────┬─────────┬────────┐ │ │
│              │ │  │ Status       │ Name                       │ Ready │ …       │ Age    │ │ │
│              │ │  │ ⬤ Running    │ checkout-api-6b8d7f5c9-…   │ 1/1   │ …       │ 3d     │ │ │
│              │ │  └──────────────┴────────────────────────────┴───────┴─────────┴────────┘ │ │
│              │ │   pods-view > pods-scope/live-status/density/refresh + FilterBar +        │ │
│              │ │   pods-scroll>pods-table (virtualized) — CS-06 ui-ux §2, kept green       │ │
│              │ └───────────────────────────────────────────────────────────────────────────┘ │
│              │  (zone-bottom / zone-right ABSENT from the DOM — no tabs there, §1.1)           │
├──────────────┴───────────────────────────────────────────────────────────────────────────────┤
│ STATUSBAR — App.tsx <footer>   ● prod-eu-west connected │ k8x 0.1.0  (│ mock data — S17)       │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Region → component/testid legend: titlebar = `banner-pill` (with `banner-version`) + `context-picker` · zone sections = `zone-main` / `zone-bottom` / `zone-right` · strip = `tabstrip-<zone>` > `tab` (+ `tab-context`, `tab-stale`, `tab-pinned`, `tab-close`, `tab-menu-button`, `tab-menu`) · main body = one of `pods-view` (live) / `stale-tab` / `tab-paused` / `empty-main` (+`open-pods`) / CS-05 `error-state` / `pods-skeleton` / placeholders / "Not available yet"† (guard, unreachable). All testids frozen in design.md; † = designer-defined copy (feature §6).

## 3. Components

| Component (file) | Props / data source (IPC per design.md frozen interfaces → `lib/api.ts` → `bindings.ts`) | Responsibility |
|---|---|---|
| `ui/src/App.tsx` | `useReducer(shellReducer, undefined, initialShellState)`; CS-05 `listContexts`/`connect` (frozen); CS-06 `watchPods` (unchanged adapter); **new** `serverVersion(clusterId)` → `commands.clusterServerVersion` (ipc-contract §6.3 🧊) | Owns the shell: `windowClusterId = pinned?.id ?? null` (B99); the single subscription effect keyed on `liveId = liveWorkloadsId(shell, windowClusterId)` — unwatch old, filter reset to `EMPTY_FILTER`/`allowLarge=false` (Q4), subscribe with the activity's pinned scope (B92); zone sections + main-body priority chain (B93/B94); tab callbacks (`onFocus/onClose` with the B95 session-refusal guard/`onCloseAll(zone)/onMoveTo/onTogglePin`); the single `window` keydown listener (B97); banner version fetch on `pinned` change, dropping late results (B98); connect flow now dispatches `open` instead of starting a watch directly (B78), and "Switch window to <ctx>" = connect + `focus(A.id)` (B80) |
| `ui/src/components/shell/TabStrip.tsx` (new) | props (frozen): `{zone, tabs, activeId, windowClusterId, onFocus, onClose, onCloseAll, onMoveTo, onTogglePin}`; pure — all state lives in App | One zone's strip: `tablist`/`tab` buttons with roving tabindex + `aria-selected`; `tab-context`/`tab-stale`/`tab-pinned` markers via `tabBadge`; sibling `tab-close` + `tab-menu-button`; hand-written `role="menu"` (Q7 — no new dependency) with Move-to-other-zones / Pin-Unpin / Close / Close all; keyboard: arrows/Home/End focus-only (manual activation), Shift+F10/ContextMenu/right-click open, Escape closes + refocuses (B66–B75) |
| `ui/src/lib/shell/activity.ts` (new) | — (pure) | Kinds/zones/labels/session kinds constants; `activityTitle`, `tabBadge`, `staleLabel`, `closeRequiresConfirm`, `dedupeKey` (B14–B25) |
| `ui/src/lib/shell/shellStore.ts` (new; `initialShellState` pre-implemented, do not modify) | — (pure reducer) | `shellReducer` (open/focus/close/closeAll/moveTo/togglePin/navigate/toggleZone), selectors `tabsOf/activeOf/focusedActivity/canNavigate*/liveWorkloadsId`; constants `MAX_TABS_PER_ZONE=20`, `MAX_HISTORY=50`, `PODS_TARGET="v1/pods"` (B26–B58) |
| `ui/src/lib/shell/layout.ts` (new) | — (pure; **not wired** to any file/loader in CS-18a — CS-07 persists) | `snapshotLayout` / `restoreLayout` with untrusted-input hardening (B59–B65) |
| `ui/src/lib/api.ts` | sole Tauri adapter (DECISIONS #14) | `serverVersion`: Tauri mode `unwrap(commands.clusterServerVersion(clusterId))` rethrowing `IpcError` as-is; mock mode `{gitVersion: MOCK_SERVER_VERSIONS[id]}`, unknown id → typed `notFound`, no network (B76/B77) |
| `ui/src/lib/mock-data.ts` (committed fixture, READ-ONLY) | — | `MOCK_SERVER_VERSIONS`: `kind-k8x-test` → `v1.33.12`, `prod-eu-west` → `v1.33.2` |
| `ui/src/lib/bindings.ts` | `just gen-types` — never hand-edited | Adds `ServerVersion` + `clusterServerVersion(clusterId: string)` (positional arg; regenerated at the `[red]` commit — must not drift) |
| `ui/src/index.css` | tokens only (eslint C1 — no hex) | Tab strip / tab / menu / zone styling via existing tokens (`text-warn` for stale, `border-border`, `bg-panel2`…), focus ring `--color-accent` |

Data flow per render: `shell` state → `tabsOf(s, zone)` + `activeOf(s, zone)` → `TabStrip` props (`windowClusterId` drives badges) → active tab body chosen by the priority chain (live id compare → `tabBadge.stale` → paused → guard). Version flow: `pinned` change → `serverVersion` → `banner-version` span (loading/ok/err).

## 4. States

Coverage of the ui-shell §7 matrix + template checklist (loading = S3 + S13 `v…`, skeleton immediately — CS-05, no spinner delay; empty = S1/S2/S8; populated = S4 (columns/sort/truncation/age formatting = frozen CS-06 ui-ux §2/§5.3 — not restated); error per IpcError kind = S6 actions + CS-05 `ErrorState` catalog for contexts/connect (verbatim reuse, priority (a)) + S15 for version kinds; disconnected / context switched / permission denied = S16 / S5–S6 / S15 (version 403) + CS-06 S12 (pods 403, unchanged); long data = CS-06 virtualization unchanged, 20-tab/zone cap + LRU eviction is the shell's own bound). Exact strings: feature §6. Frames show the changed regions; unchanged chrome is elided.

**S1 — no-context (`empty:no-context`) · S2 — no cluster (`NoCluster`)** — CS-05 frames unchanged (its ui-ux S1/S2): banner `No cluster`; main body = centered placeholder — S1 heading `No Kubernetes contexts found` + body `Add a kubeconfig or set the KUBECONFIG environment variable, then restart k8x.`; S2 heading `No cluster connected` + body `Select a kubeconfig context in the title bar to see its pods.` The always-present `zone-main` renders an **empty** tab strip (no tabs → strip invisible, §1.1) around the placeholder; no zones bottom/right; **no version span** (no connection).

**S3 — connecting** (picker select / Reconnect / Switch-window in flight; skeleton **immediately**, CS-05):

```
│ TITLEBAR   k8x   [◌ Connecting prod-eu-west…]                    [ prod-eu-west      ▾]     │
│                    banner-pill (info tone) — NO banner-version while connecting              │
│ ZONE-MAIN  (tab strip: tabs that exist stay visible; during first connect there are none)     │
│            ┌ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░ ┐   pods-skeleton (CS-05,     │
│            ┌ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░ ┐   static, aria-hidden)      │
```

Priority (b) of B94 — the skeleton also covers a focused stale/paused tab **while** a Switch-window connect is in flight; the tab body returns when the connect settles. On failure: CS-05 `ErrorState` (priority (a)) + banner `✕ Disconnected — <ctx>` + `Reconnect` — version span never appears.

**S4 — connected, one live pods tab** — the §2 main mockup (banner with `banner-version` = `v1.33.2` once loaded — S14; the pods body is the frozen CS-06 surface: toolbar `pods-scope`/`live-status`/`stale-label`/`density-toggle`/`refresh-pods`, FilterBar + chips, virtualized table, all states S3–S14 of CS-06 ui-ux render **inside** this tab body unchanged).

**S5 — multi-cluster tabs (context switched; UXR-1)** — window on `kind-k8x-test`, old `prod-eu-west` tab kept:

```
│ TABSTRIP — tabstrip-main                                                                      │
│ ┌──────────────────────────────────────────────┐┌───────────────────────────┐                 │
│ │ Pods · checkout [prod-eu-west][stale]    ✕ ⋯ ││ Pods · default        ✕ ⋯ │                 │
│ └──────────────────────────────────────────────┘└───────────────────────────┘                 │
│  tab a-1: aria-selected="false", data-stale="true";    tab a-2: aria-selected="true",          │
│  tab-context = "prod-eu-west" (text, --color-warn),    no tab-context/tab-stale                │
│  tab-stale = "stale" marker (text + warn tone —        (pinned to window cluster)              │
│  never colour alone, D3)                                                                      │
│ BODY = a-2's live pods-view (subscription moved to kind-k8x-test; a-1's was unwatched — B79). │
```

**S6 — stale tab focused** (`liveId = null` → the window's subscription is unwatched; no pods data of either cluster is shown — UXR-1):

```
│ TAB BODY (zone-main)                                                                          │
│ ┌────────────────────────────────────────────────────────────────────────────────────┐        │
│ │ ⚠ stale — pinned prod-eu-west ≠ window kind-k8x-test        (stale-tab, warn tone)  │        │
│ │ [ Switch window to prod-eu-west ]   [ Close tab ]                                   │        │
│ │   switch-window-context               close-stale-tab                               │        │
│ └────────────────────────────────────────────────────────────────────────────────────┘        │
│  Switch window → connect prod-eu-west (S3 skeleton) → SAME tab live again, no new tab (B80);  │
│  Close tab → only this tab closes (B86). kubeconfig/current-context never written (UXR-2).    │
```

**S7 — tab paused** (same-cluster `workloads` tab that is not the live id — R5, one live view per cluster):

```
│ TAB BODY (e.g. zone-bottom after main reopened Pods — B85)                                    │
│ ┌────────────────────────────────────────────────────────────────────────────────────┐        │
│ │ View paused                                                     (tab-paused)†      │        │
│ │ Only one pods view per cluster is live. Resume this tab to move the live view here.│        │
│ │ [ Resume here ]    resume-tab → focus(A.id): live view + subscription move here     │        │
│ └────────────────────────────────────────────────────────────────────────────────────┘        │
```

**S8 — empty main** (connected, no main-zone tab — after Move-to or Close all):

```
│ TAB BODY (zone-main; strip empty → invisible)                                                 │
│ ┌────────────────────────────────────────────────────────────────────────────────────┐        │
│ │ No open tabs                                                      (empty-main)      │        │
│ │ Open the pods table for kind-k8x-test, or switch context in the title bar.†         │        │
│ │ [ Open Pods ]   open-pods → open {workloads, windowClusterId, defaultNamespace}     │        │
│ └────────────────────────────────────────────────────────────────────────────────────┘        │
```

**S9 — bottom panel visible** (a main tab was `Move to Bottom panel`'d; strip under main, ≈ 40 % height — B93):

```
│ ZONE-MAIN (≈ 60 %)   tabstrip-main: no tabs → invisible                                         │
│ ┌────────────────────────────────────────────────────────────────────────────────────┐          │
│ │ No open tabs — [ Open Pods ]                       empty-main (S8; reopening a     │          │
│ │                                                      pods tab lands in main — B85) │          │
│ └────────────────────────────────────────────────────────────────────────────────────┘          │
│ ZONE-BOTTOM — <section data-testid="zone-bottom" aria-label="Bottom panel">                     │
│ ┌────────────────────────────────────────────────────────────────────────────────────┐          │
│ │ tabstrip-bottom (role="tablist" aria-label="Bottom panel tabs")                    │          │
│ │ [ Pods · default                          ✕ ⋯ ]   aria-selected="true"             │          │
│ ├────────────────────────────────────────────────────────────────────────────────────┤          │
│ │ TAB BODY = the live pods-view (intact CS-06). Move keeps the ONE subscription      │          │
│ │ running on its pinned scope — no unwatch/resubscribe churn during the move (B82).  │          │
│ └────────────────────────────────────────────────────────────────────────────────────┘          │
```

**S10 — right sidebar visible** (`Move to Right sidebar`, or `Ctrl+Shift+Y` while it holds tabs; ≈ 380 px column right of main — B93):

```
│ ZONE-MAIN                             │ ZONE-RIGHT — <section data-testid="zone-right"          │
│ tabstrip-main (invisible when empty)  │   aria-label="Right sidebar">   ≈ 380 px fixed          │
│ ┌───────────────────────────────────┐ │ ┌─────────────────────────────────────────────────────┐ │
│ │ No open tabs — [ Open Pods ]      │ │ │ tabstrip-right ("Right sidebar tabs")               │ │
│ │          empty-main (S8)          │ │ │ [ Pods · default        ✕ ⋯ ]  aria-selected="true" │ │
│ └───────────────────────────────────┘ │ ├─────────────────────────────────────────────────────┤ │
│                                       │ │ TAB BODY = live pods-view (intact CS-06, B82)       │ │
│                                       │ └─────────────────────────────────────────────────────┘ │
```

Both zones may be visible at once (DOM order main → bottom → right = tab order, B93); fixed sizes, no resize handles until P2/CS-07 (§9 OQ-4).

**S11 — zone hidden** (`Ctrl+J` bottom / `Ctrl+Shift+Y` right toggles `visible` off; ruling Q3):

```
│ before (S9/S10): zone section present; its active tab may hold the live pods watch              │
│ after toggle:    <section data-testid="zone-bottom"> ABSENT from the DOM — tabs stay in state   │
│                  (never closed); zone-main takes the full height                                │
│                  if the hidden zone's active tab was the live id, its watch is STOPPED          │
│                  (unwatched) — the live pods view is gone with the zone (Q3)                    │
│ after toggle again: section returns with its stored tabs (pins/badges/recency intact) and the   │
│                  subscription RESUMES on the same pinned scope (clusterId + namespace)          │
```

Hiding ≠ closing: a `visible` zone with **no** tabs is absent too (§1.1 render rule `visible && tabs.length > 0`). Banner/statusbar never change on zone toggles.

**S12 — tab context menu open** (`tab-menu-button` click, right-click on the tab — native menu suppressed —, `Shift+F10`, or the `ContextMenu` key; focus lands on the first item):

```
│ TABSTRIP (main)                                                                                  │
│ ┌──────────────────────────────────┐                                                             │
│ │ Pods · default              ✕ ⋯ │ ← tab-menu-button: aria-haspopup="menu",                    │
│ └──────────────────────────────────┘   aria-expanded="true", "Tab actions for Pods · default"    │
│   ┌───────────────────────────────┐   tab-menu (role="menu")                                     │
│   │ Move to Bottom panel        ▸ │ ← focused first item                                         │
│   │ Move to Right sidebar         │   Move-to lists ONLY the other two zones, in the fixed       │
│   │ Pin                           │   order Main → Bottom → Right minus the tab's own zone       │
│   │ Close                         │                                                              │
│   │ Close all                     │ ← per-zone: this zone's tabs only; pinned + session tabs     │
│   └───────────────────────────────┘   survive (Q2); global closeAll palette cmd → CS-16          │
```

Pinned **bottom**-tab variant (frozen order): `Move to Main area · Move to Right sidebar · Unpin · Close · Close all` — `Pin`/`Unpin` label follows the tab's current state; a pinned tab also shows the `tab-pinned` marker (text `pinned`† — D3 text cue, not colour alone). Items are real `menuitem` buttons: activation = click / `Enter` / `Space`; `↑`/`↓` wrap through items† (standard ARIA menu pattern — tests do not constrain nav keys); `Escape` closes the menu and refocuses the owning tab; activating an item closes the menu. One menu open at a time — opening from another tab (any zone) moves it.

**S13 — version loading · S14 — version ok · S15 — version failed** (only the `banner-version` segment differs; the rest of the pill is S4):

```
S13  [◆ prod-eu-west ·PROD· v…       · ● connected]  ← "v…" while serverVersion is pending (B90)
S14  [◆ prod-eu-west ·PROD· v1.33.2  · ● connected]  ← sanitized gitVersion, plain text (B2–B9/B90)
S15  [◆ prod-eu-west ·PROD· —        · ● connected]  ← pill STAYS connected: a version failure
     banner-version attributes (B91):                     never gates the connection state
     title="no response from the API server within 10s —    (ruling Q5, design deviation 1,
     check VPN/proxy, cluster health, or a pending           ipc-contract §13.1) — no tone change,
     exec-plugin login"                                      no Reconnect affordance
     aria-label="Server version unavailable: timeout"
```

S15 reason-text rule (B91, feature §6): `kind: "k8s"` → the error's `hint` · any other kind → its `message` (e.g. `invalid version response`) · neither present → `unknown error`†. The span keeps its place in the pill (no layout jump); switching the window's cluster refetches → `v…` again, and a late response from the previous cluster is dropped (B98).

**S16 — reconnecting** (CS-06 watch reconnect loop; warn pill — the version span is **kept** in this variant, B98):

```
│ TITLEBAR  [◆ prod-eu-west ·PROD· v1.33.2 · ◌ Reconnecting… (retry 2)]                           │
│            banner-pill warn variant      version = last fetched value, frozen — NO refetch      │
│                                          until the window's cluster changes (B98); had the      │
│                                          fetch failed, this reads `—` (S15 attributes)          │
│ PODS BODY / statusbar: unchanged CS-06 S10 (last data + stale warning, retry backoff)           │
```

**S17 — mock mode** (`pnpm -C ui dev` — no Tauri, no network; capture mode for EVD-cs-18a-1/2):

```
│ TITLEBAR   k8x   [◆ prod-eu-west ·PROD· v1.33.2 · ● connected]      [ prod-eu-west      ▾]     │
│ STATUSBAR  ● prod-eu-west connected │ k8x 0.1.0 │ mock data                                     │
```

Every frame S3–S16 renders identically in mock mode; versions come from `MOCK_SERVER_VERSIONS` (`prod-eu-west` → `v1.33.2`, `kind-k8x-test` → `v1.33.12` — B76); an unknown cluster id rejects with a typed `notFound` **without any network call** (B77) → S15 whose reason is that message. Zones, keys, menus and badges behave exactly as in Tauri mode; the `mock data` statusbar chip is the only visible difference.

## 5. Interaction

### 5.1 Pointer

| Target | Action |
|---|---|
| `tab` (click) | focus **and** activate the tab (`aria-selected="true"`, body swaps, activation enters focus history — B43/B46) |
| `tab-close` ✕ (`Close <title>`) | close this tab; if it was the live pods view, its watch stops (test `closing the live tab with its close button stops the subscription`); session kinds refuse (B95 guard — unreachable in CS-18a) |
| `tab-menu-button` ⋯ (`Tab actions for <title>`) | open S12 menu at the button; `aria-expanded` tracks it |
| right-click on a `tab` | same menu — the native context menu is suppressed (`contextMenu` → `preventDefault`) |
| `menuitem` (click) | callback with tab id / target zone (Move-to) and the menu closes (frozen test); `Close all` is scoped to the menu's own zone (`onCloseAll(zone)`) |
| body buttons | `open-pods` (S8), `switch-window-context` / `close-stale-tab` (S6), `resume-tab` (S7) |
| `reconnect` | Disconnected pill only — unchanged CS-05 |

No drag & drop (tab reorder/move = P2, ui-shell §2.2) and no zone resize handles (P2/CS-07) — neither affordance is drawn, so nothing mouse-only exists.

### 5.2 Keyboard

Single `keydown` listener on `window`, registered once, removed on unmount (B97); matching is case-insensitive on `event.key` with modifier guards. Strip/menu keys are handled inside `TabStrip`.

| Keys | Scope | Action | `preventDefault` |
|---|---|---|---|
| `Alt+←` / `Alt+→` (no Ctrl/Meta/Shift) | window | walk the tab focus history (bounded 50, B43–B50/B81); no-op at the ends — never reloads/navigates the webview (UXR-14) | **always** (Q1). macOS exemption: when focus is in `input`/`textarea`/`[contenteditable]`, the native Option+Arrow word-jump wins (manual smoke — EVD-2, §9 OQ-2) |
| `Ctrl\|Cmd+J` (no Shift/Alt) | window | toggle the bottom zone (S11 — watch stops/resumes, Q3) | **always** |
| `Ctrl\|Cmd+Shift+Y` | window | toggle the right sidebar (S11) | **always** |
| `←` / `→` on a tab | tablist | move **focus** between tabs, wrapping; `Home` / `End` → first/last — no activation (manual-activation pattern) | — |
| `Enter` / `Space` on a tab | tablist | activate the focused tab (native button semantics) | — |
| `Shift+F10` / `ContextMenu` on a tab | tablist | open its menu, focus the first item (S12) | — |
| `↑` / `↓` in the menu † | menu | wrap through `menuitem`s (standard ARIA menu pattern — nav keys not constrained by tests) | — |
| `Escape` in the menu | menu | close it and refocus the owning tab | — |
| `/`, `r`, `Esc`, … inside a live pods body | pods-view | unchanged CS-06 surface (CS-06 ui-ux §5); the window listener's modifier guards never swallow unmodified keys | — |

Deliberately **unbound** (ui-shell §6.3): `F5` / `Ctrl+R` (avoided — refresh is the pods-view's `r`/button); macOS `Ctrl+-` / `Ctrl+Shift+-` — ruled unbound until the CS-16 registry (Q1). Command IDs are reserved (`workbench.navigateBack/Forward`, `workbench.togglePanel`, `workbench.toggleAuxBar`); bindings are hardwired until CS-16 makes them rebindable.

**Tab order (DOM order, §2 mockup note):** `context-picker` (titlebar col 3) → `zone-main`: tablist entry tab (roving, §6) → each tab's ✕/⋯ (which follow their tab's roving value † — the strip stays one tab stop per tab) → the active body's controls (CS-06 order: scope → filter → density → refresh → table) → `zone-bottom` (same pattern) → `zone-right` (same pattern) → banner cell, rendered **after** `<main>` in CS-05's DOM, so its `Reconnect` button (when present) is the last stop. Statusbar/footer has no focusables.

### 5.3 Selection & focus model

- Per zone: one **active** tab (renders the body, `aria-selected="true"`) and one **focused** tab (roving `tabIndex=0`); with no active tab, the first tab is the focusable one (frozen test).
- Click activates; arrows only move focus (manual activation) — activation pushes onto the bounded focus history that `Alt+←/→` walks (B43–B50).
- **One live pods view per cluster (R5):** `liveWorkloadsId(shell, windowClusterId)` (B57/B92) picks the single workloads tab pinned to the window's cluster that owns the subscription; every other workloads tab shows `tab-paused` (S7, same cluster) or `stale-tab` (S6, other cluster). Focusing a stale tab **stops** the window's current watch (frozen test — no foreign or half-relevant data flows while it is focused, UXR-1).
- Switching the live id resets the filter to `EMPTY_FILTER` / `allowLarge=false` (Q4) — filters never carry across tabs; per-tab filter memory = CS-06b/CS-07.

### 5.4 Close semantics

- **Close** (✕ or menu `Close`): removes the tab, prunes it from history, stops its watch if live; focus moves to the neighbour/recency per B33–B36.
- **Close all** (menu, per zone): closes that zone's unpinned non-session tabs; **pinned tabs survive with their subscriptions** (Q2 — frozen tests `Close all closes unpinned tabs, stops the live subscription and offers to reopen Pods`, `pinned tabs survive Close all and keep their subscription`); if the live tab went away, main shows `empty-main` with `Open Pods` (S8).
- Session tabs (logs/terminal kinds) would require confirmation before closing (`closeRequiresConfirm`, ui-shell §13.3 fallback) — **unreachable in CS-18a** (no entry point creates one; B95/B23/B39 guards); the confirm dialog ships with CS-10/15.

## 6. Accessibility

- **Roles & accessible names:** zone `section`s — `aria-label` `Main area` / `Bottom panel` / `Right sidebar`; strips — `role="tablist"` labelled `<Zone> tabs`; tabs — real `button role="tab"` with `aria-selected`; menu — `role="menu"` + `menuitem`s (hand-written, Q7); icon buttons named `Close <title>` and `Tab actions for <title>` (+ `aria-haspopup="menu"`, `aria-expanded`); body buttons named by their text (`Open Pods`, `Switch window to <ctx>`, `Close tab`, `Resume here`).
- **Roving tabindex:** only the strip's entry tab has `tabIndex=0`, the rest `-1` (asserted `[-1, 0, -1]` around the active tab); each tab's ✕/⋯ follow their tab's roving value † so a strip of *n* tabs stays *n* tab stops, never 3*n*.
- **Live regions:** the banner pill keeps `role="status"` `aria-live="polite"` (CS-05) — connect/disconnect and the version swap (`v…` → `v1.33.2` → `—`) are announced without stealing focus; the failed span adds `aria-label="Server version unavailable: <reason>"` so screen readers get the reason, not a bare dash (S15).
- **No colour-only status (D3):** stale = the text marker `stale` + `data-stale` + the context label; pinned = the `tab-pinned` text marker (`pinned`†); environment = word chips (`PROD` / `unclassified`); connection = symbol **and** word (`● connected`, `◌ Reconnecting… (retry N)`, `✕ Disconnected — <ctx>`).
- **Visible focus:** token focus ring (`--color-accent`) on tabs, buttons and menu items; `index.css` changes are token-only (eslint C1 — no hex); focus is never trapped — `Escape` from the menu returns to the owning tab.
- **Keyboard 100 %:** every affordance in §5.1 has a keyboard path in §5.2 (right-click menu ≡ ⋯ button ≡ `Shift+F10`); no hover-only controls.
- **Motion:** CS-18a adds **no** animation (menu appears/disappears instantly; zone show/hide is a layout change, not a transition); the CS-05 skeleton stays static and `aria-hidden`; the global reduced-motion posture is untouched.
- **Contrast/theme:** `k8x-dark` only (C1); strip/menu/zone styling reuses audited tokens (`text-warn`, `text-muted`, `border-border`, `bg-panel2`…), so CS-05/06 contrast budgets hold; axe-core (ui-shell §10) sweeps the new markup via `just ui-check` — evidence is dark-only (§9 OQ-3).

## 7. Untrusted content rendering

Per ui-shell §9 + ipc-contract §8 — cluster output is DATA, never markup:

- **Text-only rendering:** every cluster-derived string (context name, namespace, `gitVersion`, error `message`/`hint`) renders as a text node; no `dangerouslySetInnerHTML`, no data-driven `href`/`src`. Frozen proof: the hostile cluster name `<img src=x onerror=alert(1)>` appears as inert text inside `tab-context` (`TabStrip::renders hostile cluster names as text` — B75).
- **Rust-side reduction before IPC:** the `/version` payload is reduced to a sanitized `gitVersion` (≤ 64 ASCII graphic chars; control, ANSI and bidi characters stripped — B2–B9) so the UI never parses raw server JSON; `kind`/`reason` enums are closed sets. Event routing is not a security boundary (ipc-contract §8.4) — the CS-06 watch path is unchanged.
- **Errors carry no bodies:** the version failure surfaces only the static hint or the sanitized `message` (feature §6 tables); response bodies, tokens and headers are never displayed, logged or put in `title`/`aria-label`; `validate_arg` names the offending field but never echoes its value (B13).
- **Layout restore is hardened but unwired:** `restoreLayout` treats snapshot JSON as untrusted — unknown kinds/zones rejected, caps (`MAX_TABS_PER_ZONE`, id/length bounds) enforced, no code paths from data (B59–B65); CS-18a wires it to **no** file/loader (persistence = CS-07), so the hardening is pre-positioned, not reachable.
- **Platform posture unchanged:** CSP and Tauri allowlist untouched; no new remote content; **no kubeconfig writes anywhere** (UXR-2 — `Switch window to <ctx>` is connect + focus in window state only); no filesystem access from the UI; test targets are the fixture clusters only (kind + mock).

## 8. Test & evidence mapping

Full 90-test → B-item index: feature.md §3.1 (files: `server_version.rs` 11, `wire_version.rs` 1, `activity.test.ts` 12, `shellStore.test.ts` 33, `layout.test.ts` 7, `api.version.test.ts` 2, `TabStrip.test.tsx` 10, `App.shell.test.tsx` 14). Below: frame/interaction → the tests that pin it → evidence (design.md §Evidence plan; capture scripts feature §4.3–§4.5). Evidence is dark-theme only (§9 OQ-3).

| Frame / interaction | Acceptance tests (committed — frozen) | Evidence |
|---|---|---|
| S1/S2 placeholders | kept-green CS-05 `App.test.tsx` (unmodified) | — |
| S3 connecting skeleton / ErrorState on fail | kept-green CS-05/06 `App.test.tsx`, `App.live.test.tsx` | EVD-cs-18a-1 |
| S4 connect → live pinned tab | `App.shell::connecting opens one Pods tab pinned to the cluster + default namespace in the main zone` | EVD-cs-18a-1/-3 |
| S5 multi-cluster strip badges | `App.shell::switching context keeps the old tab with its context label, marked stale (UXR-1)`; `TabStrip::shows the context label only for tabs of another cluster; stale only for data kinds` | EVD-cs-18a-1 |
| S6 stale body + actions | `App.shell::a stale tab shows the pinned ≠ window label and can switch the window back without a new tab`; `::Close tab on a stale tab closes only that tab` | EVD-cs-18a-1 |
| S7 paused / resume (R5) | `App.shell::only one same-cluster Pods tab is live; the other shows paused and can resume (R5)` | EVD-cs-18a-2 |
| S8 empty-main + Open Pods | `App.shell::Close all closes unpinned tabs, stops the live subscription and offers to reopen Pods` | EVD-cs-18a-2 |
| S9/S10 Move-to + zone sections | `App.shell::Move to Bottom panel moves the live view without resubscribing`; `TabStrip::the actions menu offers Move to (other zones), Pin, Close, Close all — in order`; `::menu items call back with the tab id / zone and close the menu` | EVD-cs-18a-2 |
| S11 hide/show + watch stop/resume (Q3) | `App.shell::Ctrl+J hides/shows the bottom panel; a hidden view stops watching, showing it resubscribes`; `::Ctrl+Shift+Y hides/shows the right sidebar` | EVD-cs-18a-2 |
| S12 menu open / Escape / pin marker | `TabStrip::Shift+F10 / ContextMenu / right-click open the menu; Escape closes it and refocuses the tab`; `::a pinned tab shows the pin marker and offers Unpin` | EVD-cs-18a-2 |
| Strip focus model (roving, arrows, click) | `TabStrip::renders a labelled tablist with one tab per activity and roving tabindex`; `::makes the first tab focusable when none is active`; `::arrow keys move focus between tabs (wrapping), Home/End jump; no activation`; `::click focuses a tab; the close button closes it` | EVD-cs-18a-2 |
| `Alt+←/→` history, always-preventDefault (Q1) | `App.shell::Alt+← / Alt+→ walk tab history and always prevent webview navigation (UXR-14)` | EVD-cs-18a-2 + macOS editable-exemption smoke (§9 OQ-2) |
| Close-all pin protection (Q2) / live-tab close | `App.shell::pinned tabs survive Close all and keep their subscription`; `::closing the live tab with its close button stops the subscription` | EVD-cs-18a-2 |
| S13/S14 version `v…` → gitVersion, refetch on switch | `App.shell::the banner shows the server version of the window's cluster` | EVD-cs-18a-1 (switch segment) + EVD-cs-18a-3 |
| S15 `—` + reason, pill stays connected (Q5) | `App.shell::a version failure shows a dash with the sanitized reason; the banner stays connected` | EVD-cs-18a-3 |
| S16 Reconnecting keeps version span | kept-green `App.live.test.tsx` (pill variant) + span retention via B98 in `App.shell::the banner shows…` | EVD-cs-18a-1 |
| S17 mock-mode versions / typed notFound | `api.version.test.ts::resolves the fixture version in the camelCase wire shape`; `::rejects an unknown cluster with a typed notFound error (never auto-connects)` | EVD-cs-18a-1/-2 (capture mode) |
| Hostile cluster name inert (§7) | `TabStrip::renders hostile cluster names as text` | — |
| Rust sanitize/probe behind S13–S15 | `server_version.rs` (11: sanitize 1–6, probe/timeout/403/empty 7–11), `wire_version.rs::server_version_wire_shape_is_a_single_camel_case_key` | EVD-cs-18a-4 (`just check`) |
| Command body B13 (`k8x-app`, no test targets — tauri#14580) | — (manual by design) | EVD-cs-18a-3 console steps (feature §4.5) + real-kind banner screenshot |
| Reducer/selector/layout core (B26–B58, B59–B65, B14–B25) | `shellStore.test.ts` (33), `layout.test.ts` (7), `activity.test.ts` (12) — unit-level, surfaced through the frames above | EVD-cs-18a-4 (`just ui-check`) |
| Guards B95/B96 (unreachable) | folded into `activity.test.ts::is true only for session kinds…` + Close-all tests; code review | EVD-cs-18a-2 Close-all segment |

**Evidence items** (design.md §Evidence plan): **EVD-cs-18a-1** mock-mode video — connect `prod-eu-west` → switch `kind-k8x-test` → stale label → Switch window; **EVD-cs-18a-2** video — Move to Bottom/Right, `Ctrl+J`, `Ctrl+Shift+Y` (+ macOS Option+Arrow smoke), `Alt+←/→`, Close all + Open Pods; **EVD-cs-18a-3** real kind app — banner `kind-k8x-test · … · v1.33.x · connected` screenshot + devtools console steps (feature §4.5); **EVD-cs-18a-4** `just check` / `just ui-check` / `BASE_REF=44769bb just guard` logs.

## 9. Out of scope / open questions

**Out of scope (implementer must not build; full list with sources in feature.md §8):** drag & drop tab reorder/move + left-zone activity tabs (P2, ui-shell §2.2); zone resize handles + layout persistence (P2/CS-07 — `layout.ts` exists but is wired to nothing); command palette / rebindable keys / `workbench.closeAllTabs` global command / `?` cheat-sheet (CS-16 — bindings hardwired, IDs reserved); `auth-wait` connecting sub-state + Cancel (CS-18b, Zone A — the timeout hint's "pending exec-plugin login" wording is the only nod); logs/terminal/inspector entry points (CS-08/10/15 — kinds exist in the enum, B96 guard keeps their bodies inert: non-workloads tab → `Not available yet`†); per-tab filter memory (CS-06b/CS-07 — Q4 resets on live-id change); light theme / theme engine (CS-07); multi-window/fleet (P2+).

**Open questions (UI-specific — none contradicts frozen interfaces or tests):**

- **OQ-1 (demo-HTML menu divergence).** `k8x-ui-demo.html` (draft) shows a tab menu with `Pop out` / `Stop session` / `Move to Left` (≈ lines 928–934) — items that are **not** in the frozen menu, which the acceptance tests pin as *Move-to (other zones, Main → Bottom → Right order) / Pin-Unpin / Close / Close all* (S12). Per ui-shell §1 precedence the approved docs + tests win; recorded as feature §9 N2. No implementer action.
- **OQ-2 (macOS exemption is manual-only).** Q1's editable-focus exemption for `Alt+←/→` (B97) cannot be expressed in jsdom; it is a manual smoke step inside EVD-cs-18a-2 (macOS build: Option+← inside the filter input moves by word; outside inputs it walks tab history). Win/Linux behaviour is fully automated.
- **OQ-3 (dark-only evidence).** Template §8 asks for light + dark evidence; only `k8x-dark` exists until CS-07 (ui-shell §8) — all screenshots/videos are dark, as in CS-05 OQ-3 / CS-06 OQ-3.
- **OQ-4 (fixed zone sizes).** ≈ 40 % height (bottom) and ≈ 380 px (right) are design targets; the implementer picks exact values within the token system (no hex, eslint C1). Resize = P2/CS-07 — no handles may be rendered.
- **OQ-5 (stale Rust connections).** After a context switch the Rust connection map may still hold the previous cluster's handle (ruling Q6) — out of CS-18a scope, no UI impact (banner/tabs always reflect window state); follow-up noted in feature §9.
- Cross-cutting source notes (tasks.md test-count mismatch N1, ruling records Q1–Q7) live in **feature.md §9** — not repeated or resolved here.

---

*Cites ui-shell §3 / §5.3 / §6.3 / §7 / §9 (footer mandate) plus §2.2 / §4 / §10 / §13 and ipc-contract §5.2 / §6.3 / §8 / §13 — see the citation index in the header. † = designer-defined copy (feature.md §9 last note).*

