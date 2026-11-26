# cs-52-settings-ia — Settings IA + empty state

- Zone: C
- Implementer: claude/sonnet (UI lane, serial: 52-1 → 52-2 → 52-3)
- New dependencies: NONE
- Reviewer: Claude (no `security-reviewer`: no Zone A/B file, no IPC)

## Context

Settings: `ui/src/components/settings/SettingsPanel.tsx` (pure view, 890 lines), `SettingRow.tsx`, `ClustersSection.tsx`. Empty state: `MainPlaceholder` usage in `App.tsx` (~5864–5878 after the p1-integration sync), footer text (~6659), `ClusterBanner.tsx`, `banner-pill` (~6527–6620).

## Decisions

### D1 — Nav model: scroll-spy over ONE scroll container (not the mockup's page-per-section)
The mockup swaps the section shown. Copying that removes the other sections' controls from the DOM, which (a) breaks every existing test that queries them, (b) loses local state (width draft, colour-input listeners, weaken confirm). Instead: all sections stay mounted in one scroll pane; a nav button scrolls its section into view (`scrollIntoView({ block: "start" })`) and the active section follows the scroll position (`aria-current="true"` on its nav button; click sets it immediately). Each section is `<section aria-labelledby>` with a real `<h3>`.
Visual result matches the mockup (left nav, header per section); only "one section at a time" is dropped. While a search query is active, non-matching rows and sections are `hidden`, so the pane shows only matches (as the mockup does). Guard `scrollIntoView`/scroll handlers for jsdom (no layout): active section is computed from `offsetTop` vs `scrollTop`, never from `IntersectionObserver`.

### D2 — Section map (UI-only names; existing keys only)

| Section id | Label | Rows (existing keys) |
|---|---|---|
| `appearance` | Appearance | `workbench.theme`, `table.density`, Tab colors (`workbench.groupColors`, h4 inside) |
| `safety` | Safety | `confirm.typedDelete` (+ force-delete hint) |
| `inspector` | Inspector | the 7 `inspector.*` rows, order unchanged |
| `table` | Table | `table.sortCycle`, `table.confirmTypeThreshold`, `table.hiddenRowsOnFilter`, `table.rowMenuHover` |
| `terminal` | Terminal | `terminal.windowsShell` — only when `showWindowsShell` |
| `window` | Window | `window.onClusterSwitch` |
| `clusters` | Clusters | `ClustersSection` — only when `safeClusters` is passed |

`workbench.*.pinned` keys have no row today and stay without one. Nav lists only the sections that are rendered, each with `aria-label` = the section label (the row-count badge is `aria-hidden`).

DOM order (= Tab order) of the controls: Theme → Table density → Tab colors → typed delete → Inspector → Table → shell → **On cluster switch (last control when no `safeClusters`)** → Clusters. This keeps the pinned orders "Tab colors < Inspector < On cluster switch" (`SettingsPanel.inspector.test.tsx:57-65`) and "On cluster switch is the last select" (`…windowsShell.test.tsx:71-76`, `…focus.test.tsx:61-70`). The only moved control is typed delete (now after Tab colors) — Integrity-ack I-1.

### D3 — Nav and search in the focus order
DOM order: header (title · search · Close) → nav → pane. Initial focus stays the **Theme select** (programmatic; pinned by `SettingsPanel.focus.test.tsx:23-26`), read-only ⇒ Close. The custom Tab trap's `FOCUSABLE` matches every `button` (even `tabindex=-1`), so a roving tabindex would not remove nav buttons from the cycle: accept nav buttons as Tab stops (≤ 7) and make the trap skip elements inside `[hidden]`. Resulting cycle: search → Close → nav ×N → Theme → … → On cluster switch → (Clusters) → search. Integrity-ack I-1 covers the rewritten "Close → Theme → Table density → typed delete" sequence.

### D4 — Search = pure module + text-node highlight
New `ui/src/lib/settings/settingsIndex.ts` (React-free):
```ts
export type SectionId = "appearance"|"safety"|"inspector"|"table"|"terminal"|"window"|"clusters";
export const SETTINGS_SECTIONS: readonly { id: SectionId; label: string }[];
export type IndexRow = { id: string; section: SectionId; label: string; hint?: string; keys: readonly SettingKey[] };
export const SETTINGS_INDEX: readonly IndexRow[];   // single-key rows: id === key, label === SETTING_LABELS[key]
export function matchRows(query: string, rows?: readonly IndexRow[]): ReadonlySet<string>; // row ids; "" / whitespace ⇒ all
export function splitHighlight(text: string, query: string): readonly { text: string; match: boolean }[];
```
- Match = case-insensitive substring of `label + " " + hint`. No regex is built from the query, so `(`, `[`, `\` are safe. Trim; empty ⇒ all rows.
- Highlight renders `<mark>` around matched text nodes in the row label (React children, never `innerHTML`). The label keeps the same text content, so the accessible name is unchanged.
- Tab colors and Clusters are one index row each (`workbench.groupColors`, `clusters`); their hint text carries the sub-labels (group names; "safe", "auto-flag") so "network" finds Tab colors.
- Search is local `useState<string>`; not persisted. Escape while the query is non-empty clears it (focus stays in search); with an empty query Escape behaves as today (confirm → Keep on, else close). `role="status"` shows `No settings match “<query>”.` when nothing matches.

### D5 — Row grid, hints, switches (slice 52-2)
- `SettingRow` becomes a grid `grid-cols-[minmax(0,1fr)_12.5rem_5.5rem]`: label (+ optional hint `<p>` under it) · control column · fixed slot for the "Modified" chip + icon Reset (right-aligned, empty when unmodified). Selects / number inputs are `w-full` in the 12.5rem column; switches are right-aligned. `extra` (weaken confirm, "Reset remembered sections") goes on a full-width second grid row. Root gets `data-testid="setting-row-<settingKey>"`. The label stays a single `<label htmlFor>` (so `group.querySelectorAll("label")` in the Inspector test keeps matching) — the hint is a `<p>`, never a label.
- `hint?: string` prop: the typed-delete hint moves from the free `<p>` into its row (same `id`, `aria-describedby` wiring unchanged); the Windows-shell hint likewise.
- Boolean rows (`confirm.typedDelete`, `inspector.rememberCollapsed`, 4 inspector flags) keep a **native `<input type="checkbox">`** (role, `.checked` and change events stay; many tests pin them), restyled as a switch with `appearance-none` classes + `data-switch="true"`; same 38×20 size and tokens as `ClustersSection`'s button switch. No `role="switch"` (it would change the role tests query); not unified with the button `Switch` (Clusters tests pin it) — OQ-4.
- Tab colors: delete the swatch `<span>` (critique "chấm thừa"); the native colour input already shows the colour. Integrity-ack I-3.
- Type-scale tokens only; no new colours; control hit target ≥ `h-7` (28px); visible focus ring kept.
- Modal `h-[32.5rem] max-h-[80vh] w-full max-w-[47.5rem]` (760×520 at 16px root; rem per convention C1); nav column `w-[11.875rem]`.

### D6 — Empty state (slice 52-3)
"No cluster" strings today: titlebar `ClusterBanner` (unbound text), `banner-pill`, footer `no cluster`, `MainPlaceholder` "No cluster connected".
- **Keep** `banner-pill` as the single statement: it is the live region for connecting / auth-wait / reconnect and is pinned by `App.authwait`, `App.live`, `App.shell`, `App.icons` tests.
- **Drop** the unbound text of `ClusterBanner`: render `null` when `cluster === null` (the bound-cluster button is unchanged) → Integrity-acks I-2, I-4, I-5. This supersedes the unbound half of CS-23's frozen contract OQ-23-4-3 (`cluster-banner` text = "No cluster"); the bound half (text = context name, button "Change cluster: <name>") stays frozen (G1 ruling).
- **Drop** the footer's unbound item (text and dot); render the `|` separator only when a connection item is shown.
- **Main area** via new `ui/src/components/shell/EmptyMain.tsx`, used when `pinned === null` instead of the two `MainPlaceholder` calls:
  - `contexts === null` (loading): `role="status"` "Loading contexts…", no heading, no CTA — fixes the false "No cluster connected" flash.
  - `contexts.length > 0`: `h1` "Connect to a cluster", body "Pick a kubeconfig context to see its pods.", CTA **"Choose a context"** → existing `focusPicker` (focuses the titlebar `context-picker`; never connects by itself — #34 unaffected).
  - `contexts.length === 0` (also the missing-file case: `list_contexts` returns `[]` when no kubeconfig exists; a file that exists but fails to parse stays on the existing `error:config` panel, unchanged): `h1` "No Kubernetes contexts found", body "Add a kubeconfig file at the default location (~/.kube/config), then reload. To use KUBECONFIG instead, set it and restart k8x.", CTA **"Reload contexts"** → existing `reloadContexts` (re-calls `listContexts`; no new IPC). The body never says "set KUBECONFIG, then reload": the process environment is read at launch, so a KUBECONFIG change needs a restart (G1 copy fix).
  - CTAs are text buttons (allowed: empty-state CTAs, #57), visible focus ring, ≥ 28px high.
```ts
export type EmptyMainProps = {
  contextCount: number | null;   // null = still loading
  onChooseContext: () => void;   // App: focusPicker
  onReload: () => void;          // App: reloadContexts
};
```
- The `pinned !== null` "No open tabs" branch is unchanged. `MainPlaceholder` stays for its other callers.

## Frozen (do not change)
`SettingsPanel` props, `SETTING_KEYS`, `SETTING_LABELS`, every accessible name, test ids `settings-panel`, `settings-group-colors|inspector|table`, `group-color-row-*`, `settings-readonly|warnings|error`, `setting-modified-*`, `settings-weaken-confirm`, `banner-pill`, `context-picker`, `empty-main` (the `pinned !== null` "No open tabs" branch; `EmptyMain` must not reuse this id), `open-pods`, `cluster-banner` when bound.

## Integrity-ack list (decided now, not by the implementer)
- **I-1** `ui/src/components/settings/SettingsPanel.focus.test.tsx:33-43` — Tab sequence changes (search/nav are new stops; typed delete moves after Tab colors). Allowed edit: replace that single test with the new sequence "Close → first nav button" and "Theme → Table density → (first Tab colors input)"; nothing else in the file.
- **I-1b** (added in fix round 1, needs G2 approval) `SettingsPanel.focus.test.tsx` "Tab wraps inside the dialog (focus trap, disabled controls skipped)" — read-only: search box and nav buttons stay focusable, so Close is no longer the only stop. Replacement: Tab from the last nav button → search box; Shift+Tab from search → last nav button.
- **I-1c** (added in fix round 1, needs G2 approval) `SettingsPanel.focus.test.tsx` "Tab wraps from the last control back to the Close button" — header order is title · search · Close (D3), so the wrap target is the search box. Replacement: Tab from "On cluster switch" → search box; Shift+Tab returns to the select.
- **I-2** `ui/src/App.stickyns.test.tsx:217-222` — "an unbound window shows 'No cluster' as text": replace with `queryByTestId("cluster-banner") === null`, the pill shows "No cluster", and no "Change cluster" button.
- **I-4** (added at G1) `ui/src/components/shell/ClusterBanner.test.tsx:30-34` — "'No cluster' stays non-interactive text, even with onChange": replace with `render(<ClusterBanner cluster={null} onChange={vi.fn()} />)` → `container.firstChild === null`, `queryByRole("button") === null`, `queryByTestId("cluster-banner") === null`. The other tests in the file (bound cases) stay.
- **I-5** (added at G1) `ui/src/App.window.test.tsx:102-106` — "an unbound window shows 'No cluster' and the ContextPicker as the call to action": keep `await picker()`; replace `expect(banner().textContent).toContain("No cluster")` with `queryByTestId("cluster-banner") === null` and `getByTestId("banner-pill").textContent === "No cluster"`. Every other `banner()` call in the file runs bound and stays.
- **I-3** `ui/src/components/settings/SettingsPanel.groupColors.test.tsx:51-53` — swatch assertions: replace with `queryByTestId("group-color-swatch-<id>") === null`; keep the label and colour-input assertions.
- Commit each replacement alone as `test(cs-52): integrity-ack replacements I-n [integrity-ack]`. No other existing test may change; any other failure is reported, not edited.

## Evidence plan
- EVD-cs-52-settings-ia-1: Settings, nav on "Inspector" + search "density" with highlight (deferred, DECISIONS #32).
- EVD-cs-52-settings-ia-2: unbound window, both branches (deferred, #32). Visual reference now: `mockup.html` in this directory.

## Security
No Zone A/B. Search text and all labels/hints are rendered as React text nodes; no `innerHTML`; the query never becomes a regex. Nothing persisted or logged.
