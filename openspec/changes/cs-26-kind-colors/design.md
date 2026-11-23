# cs-26-kind-colors - 7 group colours, two-line tab titles, user palette, tab/inspector pin, Terminal button, panel pin

- Zones: **A** (26-0 and 26-0b, `crates/k8x-config/*` - `zones.toml` `[zone_a]`), C (26-1..26-6, `ui/`). Verified against `zones.toml`; no Zone B file is touched except the planner-owned wire pin `crates/k8x-core/tests/wire_settings.rs`.
- Implementers: 26-0 / 26-0b Claude Opus writes, Claude Fable 5.2 `security-reviewer` approves before merge (DECISIONS #41). 26-1..26-6 cheap model / Sonnet; Opus reviews the 26-2/26-3 diff (both themes) and the 26-4/26-6 diff.
- New dependencies: NONE.
- Mockup: **v7 APPROVED 2026-11-19** - `mockup.html` in this folder (maintainer, verbatim: "duyệt v7 và #45"). It supersedes v3 (https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS, "thiết kế đã oke" 2026-11-18) and adds Terminal button, tab preview/pin, Inspector preview/pin, panel pin. See `feature.md` and `ui-ux.md`.
- Design gate: colours R-26-1..4 APPROVED 2026-11-18; R-26-5..9 below APPROVED as part of mockup v7 (2026-11-19) - the maintainer approved the UI behaviour; Opus G1 review (DECISIONS #46) 2026-11-19 confirmed the technical rulings and accepted the recommendations for OQ-26-14..19 (see design-review.md).

## Context

CS-21 added the resource sidebar (`Sidebar.tsx`, groups from `lib/nav/tree.ts`); CS-18a the tab strip (`TabStrip.tsx`, titles from `activityTitle`); CS-ui-q1 the L1 settings store (`k8x-config::settings`, `config_get/set/reset`, `config-changed` broadcast). The first draft of this change used 12 per-kind slots + 4 hashed CRD slots. The maintainer replaced it on 2026-11-18: "chỉ chia 7 màu cho 7 loại tab giống như trên menu resource, bảng màu cho phép user thay đổi trong setting". Everything slot-based (old OQ-26-1, -2, -6) is superseded.

## Rulings (APPROVED 2026-11-18)

- **R-26-1 7 colours = the 7 sidebar groups.** Ids in sidebar order: `cluster, workloads, config, network, storage, access, custom`. Colour of a kind = its sidebar group, via ONE lookup `navGroupOf(group, resource)` in `tree.ts` built from the same table `buildNavTree` uses (no second copy). CRDs (`apiextensions.k8s.io/customresourcedefinitions`) and every kind whose API group contains a dot and is outside the table -> `custom`. Core / dotless built-ins outside the table (`replicationcontrollers`, `podtemplates`, `apps/controllerrevisions`) -> `null` = neutral. Tool tabs (terminal, settings, overview, sessions, topology, yaml/diff without an object) -> neutral; a logs tab of a pod -> `workloads`. Tokens `--color-group-<id>` and `--color-group-neutral` live in `@theme` (dark) and the `:root[data-theme="k8x-light"]` block of `ui/src/index.css`; all 8 pairwise distinct, >= 4.5:1 on bg/bg2/panel/panel2 in both themes. The old `--color-kind-*` tokens must not exist.
- **R-26-2 The label stays the kind.** Tab small line = kubectl-style short name (`pod, deploy, ds, sts, rs, job, cj, cm, sec, svc, ep, epslice, ing, ingclass, netpol, pvc, pv, sc, sa, role, crole, rb, crb, node, ns, ev, quota, limits, hpa, pdb, pc, rtc, lease, mwc, vwc, crd`), else the lowercase plural truncated to `SHORT_KIND_MAX` = 8 (first 7 + `…`, `certificates` -> `certifi…`). Main line: object name / namespace (`all namespaces` for `*`) / pod name for logs (prefix `pod/` stripped) / tool label. Sidebar: a 6px round decorative dot (`aria-hidden`) before every item label in the group colour; group headers MAY have a dot (not pinned).
- **R-26-3 Setting `workbench.groupColors`.** Object, optional keys = the 7 ids, values strict `^#[0-9a-fA-F]{6}$`, stored/sent lowercase. Unknown key, wrong type, bad value -> rejected (patch) / whole key falls back to `{}` with an `InvalidValue` warning that never echoes the value (file). Absent key = the theme default; one override applies to both themes. A patch REPLACES the whole object (no per-group merge on the Rust side; the UI sends the full new object, or `config_reset(["workbench.groupColors"])` when it becomes empty). The UI writes overrides as inline `--color-group-<id>` on `document.documentElement` from validated values only.
- **R-26-4 Settings "Tab colors" section.** In `SettingsPanel.tsx` (with `SettingRow.tsx` and `settings.ts` labels): 7 rows (group label + swatch + native `<input type="color">` + per-row reset). Dragging = live preview only; the native `change` event commits one `onChange`. Read-only store disables everything. Other windows follow via `config-changed`.

- **R-26-5 Preview / pinned model (main + right zone), slice 26-4.** An activity is a PREVIEW tab iff `!pinned`, kind is not a session kind (`SESSION_KINDS`) and not `closeRequiresConfirm`, and its zone is `main` or `right`. At most one preview tab per zone is created by the new path. `OpenRequest` gains `preview?: boolean` (default `false` = today's behaviour for every existing caller). Reducer rule for `open` with `preview: true` (and `newTab` not true):
  1. zone `right` (inspector): dedupe against ALL tabs (today's rule: same `dedupeKey` -> focus it, pinned or not);
  2. zone `main`: dedupe only against UNPINNED tabs; a PINNED tab with the same `dedupeKey` does not match, so a second tab for the same resource opens (the maintainer's "nhiều tab cho 1 resource");
  3. no dedupe hit: if a preview tab exists in the zone, REPLACE it in place (new activity id, same index in `zones[zone].tabs`, old id removed from `activities`/`recency`/`history`, new id focused); else append (after the active tab for `main`) as today;
  4. `withRoom` / 20-tab cap unchanged; a zone full of pinned tabs refuses the open (as today).
  `open` with `newTab: true` (already exists) always appends. New action `{ type: "duplicate"; id: string }`: appends a copy (same kind/cluster/namespace/target/route/columns, new id, no `sessionId`) right after the source, marks BOTH pinned, focuses the copy; no-op for session kinds / unknown id.
  Callers: `onNavOpen` (sidebar) -> `preview: true`, `newTab` on Ctrl/Cmd+click or middle-click; `openInspector`, `openObjectInspector` (App.tsx) -> `preview: true`. All other `open` callers (yaml, logs, terminal, palette goto, restore) are unchanged.
- **R-26-6 Inspector pin is not persisted.** `snapshotLayout` writes no `zone: "right"` entries; `restoreLayout` drops any `right` entry of an older file. Main-zone pinned tabs persist as today (`ui-shell` D8). `LAYOUT_VERSION` stays (the shape is unchanged; right entries are simply ignored).
- **R-26-7 TabStrip contract (additive, 26-4).** New OPTIONAL prop `onDuplicate?: (id: string) => void` (frozen `TabStrip.test.tsx` renders without it; when absent the Duplicate item is omitted). Each tab `<button role="tab">` gets `data-preview="true"` (iff preview) and `data-pinned="true"` (iff pinned); the name span gets `italic` only when preview; a pin `<button aria-label="Pin tab"|"Unpin tab" aria-pressed data-testid="tab-pin-toggle">` calls `onTogglePin`. Context menu items in order: Pin/Unpin, Duplicate, existing Move/Close entries, disabled `Open in new window - P2-4`. `TabStripProps` otherwise unchanged. `Sidebar` `onOpen` becomes `onOpen(id: string, opts?: { newTab?: boolean })` (additive; frozen callers still compile).
- **R-26-8 Terminal button, slice 26-5.** New command `workbench.newTerminal` in `lib/commands/registry.ts` (`when: "clusterConnected"`, `mutating: false`, `agentAllowed: false`, `cliEquivalent: null`) + default keybinding (OQ-26-14). Handler in `App.tsx` dispatches `open` with `{ kind: "terminal", clusterId: pinned cluster, namespace: live namespace or cluster default, target: "", zone: "bottom" }` and `newTab: true` - the same request `workbench.toggleTerminal` uses for the first shell, so the session binds to the window's context exactly as DECISIONS #35 requires; the bottom zone is made visible (`focusCore` does this). The button lives in a new `components/shell/NewTerminalButton.tsx` (props `{ onClick: () => void; disabled: boolean; shortcut: string }`) placed after `NewWindowButton` in the titlebar. `workbench.toggleTerminal` is NOT changed.
- **R-26-9 Panel pin settings, slices 26-0b (Zone A) + 26-6 (UI).** Three boolean settings `workbench.sideBar.pinned`, `workbench.panel.pinned`, `workbench.auxBar.pinned`, default `true`, strict JSON booleans (a string/number -> rejected on patch; invalid in file -> default + `InvalidValue` warning without echoing the value). Wire fields (camelCase of the existing convention): `workbenchSideBarPinned`, `workbenchPanelPinned`, `workbenchAuxBarPinned`. `SettingKey::ALL` grows 5 -> 8 on top of 26-0; `Settings` and `SettingsPatch` stay `Copy`. UI (26-6) maps left = sideBar, bottom = panel, right = auxBar; "hidden" (collapsed to rail) is session state, NOT persisted; unpinned = auto-hide overlay with the timings in `feature.md` F4; keep-mounted rule preserved (panels are hidden with CSS, never unmounted).

## Open questions (Opus G1 2026-11-19: every bracketed recommendation below is ACCEPTED as the ruling)

- **OQ-26-14 Terminal chord.** The mockup shows Ctrl+` (macOS Cmd+`). [Use `mod+\`` for `workbench.newTerminal`; if `keybindings.ts` cannot express the backtick or it clashes with an existing chord, fall back to `mod+shift+\`` and tell the maintainer. Registry/keybinding tests are frozen pins: planner updates them in the red-test pass (integrity-ack).]
- **OQ-26-15 Mockup contradiction on pin persistence.** Card "Tab xem trước và tab đã pin" says pinned tabs are kept when the app reopens; card "Inspector" says pin state is not saved across restarts ("như tab chính"). [Resolved by R-26-6: main-zone pinned tabs persist (existing behaviour), Inspector pins do not, per the maintainer request for Inspector. Ask the maintainer only if he wanted main pins non-persistent too.]
- **OQ-26-16 Unsaved YAML edits and preview replacement.** Replacing a preview `yaml` tab would discard edits (CS-09 R4 guard). [Exclude `yaml` (and `diff`) from preview eligibility: they are not replaced and a new tab opens. Only workloads/resources/inspector/overview kinds are preview-eligible.]
- **OQ-26-17 Palette "go to resource" and registry handlers.** [Only `onNavOpen` and the two inspector entry points set `preview: true`; palette goto stays as today (dedupe + append) so command tests stay frozen.]
- **OQ-26-18 Duplicate pins both tabs** (mockup `tabAct("dup")`). [Keep, as in the mockup.]
- **OQ-26-19 Panel pin default and first-run.** [All three default `true` (mockup card "Mặc định khi cài mới"); no migration needed - absent key = default.]

- **OQ-26-4 (kept)** line content per activity kind - see R-26-2; tool tabs: `term` / target or `Terminal`, others `app` / label.
- **OQ-26-5 (kept)** application: tab small line text in the group colour, active tab 2px top bar in the group colour + `data-active="true"`; inline style values only `var(--color-group-<id>)` / `var(--color-group-neutral)`; `data-kind-color` carries the token name for tests.
- **OQ-26-7 (new) CSR & co. land in `custom`.** Dotted built-in groups outside the table (`certificates.k8s.io`, `coordination.k8s.io/leases` if not tabled, `flowcontrol...`) become `custom`. [Accept: the sidebar shows them there too, so sidebar and tab agree.]
- **OQ-26-8 (kept)** tab height +~10px; accepted.
- **OQ-26-9 (new) IpcError kind for a bad `workbench.groupColors` patch.** The serde failure happens in `SettingsPatch` deserialization at the IPC layer; expected to surface like any other bad patch today (existing `patch_rejects_unknown_fields_and_bad_values` path). [No new error kind.]
- **OQ-26-10 (new) User colours are not contrast-checked.** A user may pick an illegible colour; the label text + `title` remain. [Accept; follow-up if asked.]
- **OQ-26-11 (new) Duplicate inner keys** in the `groupColors` object of settings.json are last-wins (serde default); only duplicate ROOT keys are `Corrupt`. [Accept; pinned nowhere.]
- **OQ-26-12 (new) bindings split.** `#[specta(optional)]` + `skip_serializing_if` makes tauri-specta emit `Settings_Serialize`/`_Deserialize` (and `SettingsSnapshot_*`, `ConfigChanged_*`, `GroupColors_*`). `settings.ts` re-exports `Settings`, `SettingsSnapshot`, `GroupColors` = the `_Serialize` variants; UI code imports from `settings.ts`, never the split names.
- **OQ-26-13 (new) Colour input value when not overridden.** `<input type="color">` needs a `#rrggbb` value; the theme default lives in CSS. [Read the token with `getComputedStyle(document.documentElement).getPropertyValue("--color-group-<id>")`, accept it only if `isHexColor`, else fall back to a value built without a hex string literal (the C1 lint bans them); no `eslint-disable`.]

## Frozen interfaces (do not change signatures)

### Rust - `crates/k8x-config/src/settings.rs` (26-0, Zone A)

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(try_from = "String", into = "String")]
#[specta(type = String)]
pub struct HexColor([u8; 3]);
pub struct InvalidHexColor;                       // Display/Error; carries no value
impl HexColor {
    pub fn parse(text: &str) -> Option<HexColor>; // strict ^#[0-9a-fA-F]{6}$
    pub fn to_hex(self) -> String;                // lowercase #rrggbb
}
impl TryFrom<String> for HexColor { type Error = InvalidHexColor; }
impl From<HexColor> for String;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GroupColors {  // each: #[serde(default, skip_serializing_if = "Option::is_none")] #[specta(optional)]
    pub cluster: Option<HexColor>, pub workloads: Option<HexColor>, pub config: Option<HexColor>,
    pub network: Option<HexColor>, pub storage: Option<HexColor>, pub access: Option<HexColor>,
    pub custom: Option<HexColor>,
}
pub enum SettingKey { /* ... */ #[serde(rename = "workbench.groupColors")] WorkbenchGroupColors }
impl SettingKey { pub const ALL: [SettingKey; 5]; }
pub struct Settings      { /* ... */ pub workbench_group_colors: GroupColors }          // still Copy
pub struct SettingsPatch { /* ... */ pub workbench_group_colors: Option<GroupColors> }  // still Copy
```

Implementer finishes: `HexColor::parse`/`to_hex`, `SettingsPatch::keys` arm, `parse_inner` arm (decode `GroupColors`, invalid -> warning + default), `entries` encoding (a patch writes `"workbench.groupColors"` as an object of the set groups only, lowercase - pinned by `cs26_group_colors_write_replace_and_reset_through_the_store`; `config_reset` removes the key from the file), `is_applied_in`, the duplicate-root-key `known` array grows from `[&str; 5]` (`SETTINGS_VERSION_KEY` + 4 keys) to `[&str; 6]` with `SettingKey::WorkbenchGroupColors.as_str()`, and the module doc line "Nested objects are unknown keys" is reworded (this key's value is the one allowed nested object). Then `just gen-types`.

### TS (26-0 UI wire tail, Zone C)

```ts
// ui/src/lib/theme/groupColors.ts
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export function isHexColor(value: unknown): value is string;            // 26-0
export function isGroupColors(value: unknown): value is GroupColors;    // 26-0: plain object, own keys ⊆ 7 ids, values isHexColor
export function applyGroupColors(colors: unknown, root?: HTMLElement): void; // 26-3
export function withGroupColor(colors: GroupColors, id: NavGroupId, hex: string | null): GroupColors; // 26-3
// ui/src/lib/settings/settings.ts
export type Settings = Settings_Serialize; export type SettingsSnapshot = SettingsSnapshot_Serialize;
export type GroupColors = GroupColors_Serialize;
// isSettingsSnapshot: exactly 5 value keys, workbenchGroupColors must pass isGroupColors
// mock store (web demo): set replaces the whole object, reset -> {}; copies never shared
```

### TS (26-1, Zone C)

```ts
// ui/src/lib/nav/tree.ts (additive)
export const NAV_GROUP_IDS = ["cluster","workloads","config","network","storage","access","custom"] as const;
export type NavGroupId = (typeof NAV_GROUP_IDS)[number];
export const NAV_GROUP_LABELS: Readonly<Record<NavGroupId, string>>;
export function navGroupOf(group: string, resource: string): NavGroupId | null;
// ui/src/lib/nav/kindMeta.ts
export const SHORT_KIND_MAX = 8;
export const NEUTRAL_COLOR_VAR = "--color-group-neutral";
export type GroupColorVar = `--color-group-${NavGroupId}`;
export type KindMeta = { group: NavGroupId | null; colorVar: GroupColorVar | typeof NEUTRAL_COLOR_VAR; short: string; label: string };
export function groupColorVar(group: NavGroupId): GroupColorVar;
export function kindMetaOfGvr(gvr: string): KindMeta;            // never throws; unparseable -> neutral
export function toolKindMeta(kind: ActivityKind): KindMeta;      // always neutral
export function shortenKind(text: string, max?: number): string;
// ui/src/lib/shell/tabTitle.ts (unchanged signature)
export type TabTitleParts = { kindShort: string; name: string; colorVar: string };
export function tabTitleParts(activity: Activity): TabTitleParts;
```

`activityTitle`, `TabStripProps`, `SidebarProps`, `SettingsPanelProps` are unchanged.

### DOM contracts

- **Sidebar (26-2)** item `<li data-testid="nav-item-<id>">` gets `data-kind-color="<colorVar>"` and contains `<span data-testid="nav-kind-dot" aria-hidden="true" style="background-color: var(<colorVar>)">` before the label.
- **TabStrip (26-2)** `<button role="tab">` gets `data-kind-color` and `data-active="true"` when selected; inside, in order: `tab-kind` span, `tab-name` span (inside an `aria-hidden` wrapper), an `sr-only` span with the full `activityTitle`, then the existing markers. Inline styles use only `var(--color-group-*)`, never a literal colour. `title`, aria-labels, keyboard, menu unchanged.
- **Settings (26-3)** `<section data-testid="settings-group-colors">` with heading "Tab colors", placed AFTER the typed-delete row and BEFORE the "On cluster switch" row (frozen `SettingsPanel.focus.test.tsx` pins Tab order Close -> Theme -> Table density -> typed delete, and "On cluster switch" as the last focusable control); rows `data-testid="group-color-row-<id>"` in `NAV_GROUP_IDS` order showing `NAV_GROUP_LABELS[id]`; swatch `data-testid="group-color-swatch-<id>"` `aria-hidden="true"` with `var(--color-group-<id>)` in its style; `<input type="color" aria-label="<Label> color">` whose value is the override (lowercase) or a valid hex default; reset button `"Reset <Label> color to default"` only when overridden -> `onChange({workbenchGroupColors: withGroupColor(colors, id, null)})`, or `onReset(["workbench.groupColors"])` when that leaves `{}`. `input` events -> `applyGroupColors` preview on `<html>`, no `onChange`; native `change` event -> exactly one `onChange({workbenchGroupColors: <whole object>})`. `!writable` -> every input/button in the section disabled. Invalid snapshot values are never rendered nor applied.
- **App (26-3)** on load and on every `config-changed`, `applyGroupColors(snapshot.values.workbenchGroupColors)`.

## Threat model (Zone A + inline style sink)

| Asset / sink | Threat | Control |
|---|---|---|
| `settings.json` (user-writable, untrusted) | malformed / hostile `workbench.groupColors` (CSS injection `red;background:url(...)`, huge strings, unknown keys, nested objects) | `HexColor` can only be built by strict `parse`; `deny_unknown_fields`; bad value -> whole key default + `InvalidValue` warning without the value; never `unwrap`/`panic`; file size limit of the store unchanged |
| IPC `config_set` patch (renderer is untrusted, DECISIONS) | same as above via the webview | same serde types; patch rejected, file untouched; no partial write |
| Logs / warnings | echoing attacker-controlled text | `InvalidHexColor` and warnings carry no value; nothing logged |
| `style.setProperty` on `<html>` | CSS injection (`url()` exfil, `expression`, breaking out of the declaration) | UI re-validates (`isSettingsSnapshot` -> `isGroupColors` -> `HEX_COLOR_RE`) before any write; only the 7 fixed property names; invalid input fails closed (removes all 7 overrides) |
| `config-changed` broadcast | forged / stale payload | existing `isSettingsSnapshot` gate (rejects -> refetch); same validation |
| Cluster data (names, CRD plurals) | HTML/style injection in tab/sidebar | text nodes only; inline style values only `var(--color-group-<fixed id>)` |

| `workbench.{sideBar,panel,auxBar}.pinned` (26-0b, Zone A) | non-boolean / hostile values in the file or patch | strict `bool` serde type, patch with a non-bool is rejected, file value invalid -> default + `InvalidValue` warning without the value; same parse path and store limits as the other keys |
| `workbench.newTerminal` (26-5) | agent or page script spawning a local shell with the user's credentials | `agentAllowed: false` (registry refuses agents, DECISIONS #34/#35); `when: clusterConnected`; same request shape and context pin as `toggleTerminal`; no argument accepted |
| Layout snapshot (26-4) | persisting Inspector object names / ids | right-zone entries are never written; ids and session ids stay stripped (existing tests) |
| Preview replacement (26-4) | replacing a tab that owns a live session or unsent edits | session kinds, `closeRequiresConfirm` tabs and `yaml`/`diff` are never preview-eligible (OQ-26-16) |

Not in scope of the threat: user picking an illegible colour (OQ-26-10).

## Frozen interfaces added for v7 features

```ts
// ui/src/lib/shell/shellStore.ts (26-4)
export type OpenRequest = { /* existing */ preview?: boolean };
export type ShellAction = /* existing */ | { type: "duplicate"; id: string };   // `open` keeps `newTab?: boolean`
export function isPreviewActivity(activity: Activity): boolean;                 // R-26-5 eligibility && !pinned
export function previewIdOf(state: ShellState, zone: ZoneId): string | null;    // main/right only
// ui/src/lib/shell/layout.ts (26-4): snapshotLayout skips zone "right"; restoreLayout ignores "right" entries
// ui/src/components/shell/TabStrip.tsx (26-4): + onDuplicate?: (id: string) => void
// ui/src/components/shell/Sidebar.tsx (26-4):   onOpen(id: string, opts?: { newTab?: boolean }): void
// ui/src/components/shell/NewTerminalButton.tsx (26-5)
export default function NewTerminalButton(props: { onClick: () => void; disabled: boolean; shortcut: string }): JSX.Element;
// ui/src/lib/commands/registry.ts (26-5): CommandId += "workbench.newTerminal"
// ui/src/lib/shell/dock.ts (26-6, pure)
export type DockId = "left" | "bottom" | "right";
export type DockMode = "docked" | "hidden" | "auto";
export function dockMode(pinned: boolean, hidden: boolean): DockMode;
export const DOCK_PEEK_DELAY_MS = 150; export const DOCK_LEAVE_DELAY_MS = 400;
export function shouldAutoHide(focusInsidePanel: boolean): boolean;            // false while focus is inside
```

```rust
// crates/k8x-config/src/settings.rs (26-0b, Zone A) - on top of 26-0
pub enum SettingKey { /* ... */
    #[serde(rename = "workbench.sideBar.pinned")] WorkbenchSideBarPinned,
    #[serde(rename = "workbench.panel.pinned")]   WorkbenchPanelPinned,
    #[serde(rename = "workbench.auxBar.pinned")]  WorkbenchAuxBarPinned }
impl SettingKey { pub const ALL: [SettingKey; 8]; }
pub struct Settings      { /* ... */ pub workbench_side_bar_pinned: bool, pub workbench_panel_pinned: bool, pub workbench_aux_bar_pinned: bool } // default true
pub struct SettingsPatch { /* ... */ pub workbench_side_bar_pinned: Option<bool>, pub workbench_panel_pinned: Option<bool>, pub workbench_aux_bar_pinned: Option<bool> }
```
The `known` duplicate-key array grows to 9 entries; wire pin `wire_settings.rs` gains the three camelCase booleans (all `true`). UI tail (`settings.ts` `isSettingsSnapshot` exactly 8 value keys, mock store, labels) belongs to 26-0b. Rust stubs and the red tests for 26-0b are NOT in this pass (planner follow-up, see tasks.md).

## Tests (acceptance, committed red by the planner)

- Rust `crates/k8x-config/tests/settings.rs`: `cs26_hex_color_parse_is_strict_and_normalizes_to_lowercase`, `cs26_settings_and_patch_stay_copy_and_specta`, `cs26_group_colors_wire_shape_omits_absent_groups`, `cs26_patch_accepts_group_colors_and_rejects_bad_ones`, `cs26_group_colors_parse_from_file`, `cs26_invalid_group_colors_fall_back_whole_key_and_never_echo`, `cs26_group_colors_write_replace_and_reset_through_the_store`, `cs26_group_colors_write_keeps_an_invalid_untouched_entry_and_refuses_newer_files` + updated pins. They compile and fail at runtime.
- `crates/k8x-core/tests/wire_settings.rs` pin (`"workbenchGroupColors": {}`).
- UI 26-0: `lib/theme/groupColors.test.ts` (26-0 describe), `lib/settings/settings.test.ts` ("CS-26 workbench.groupColors").
- UI 26-1: `lib/nav/kindMeta.test.ts`, `lib/shell/tabTitle.test.ts`, `kindColors.css.test.ts`.
- UI 26-2: `components/shell/Sidebar.kind.test.tsx`, `components/shell/TabStrip.kind.test.tsx`.
- UI 26-3: `lib/theme/groupColors.test.ts` (26-3 describes), `components/settings/SettingsPanel.groupColors.test.tsx`, `App.settings.test.tsx` ("App — tab colours (CS-26)").

### Acceptance tests still to write for the v7 features (red, planner follow-up; listed per slice in tasks.md)

Rust 26-0b in `crates/k8x-config/tests/settings.rs`; UI tests `shellStore.preview.test.ts`, `layout.right.test.ts`, `TabStrip.pin.test.tsx`, `Sidebar.open.test.tsx`, `App.preview.test.tsx`, `NewTerminalButton.test.tsx`, `registry.newTerminal.test.ts`, `App.newTerminal.test.tsx`, `dock.test.ts`, `Dock.test.tsx`, `App.dock.test.tsx`.

## Evidence plan (docs/agent/04-evidence.md)

- EVD-cs-26-1: web demo (VITE_K8X_DEMO=1), dark: sidebar dots + tab strip with Pod/Deployment/Service/ConfigMap/Secret/CRD/terminal tabs.
- EVD-cs-26-2: same, light.
- EVD-cs-26-3: Settings > Tab colors with one override applied (tab colour changed live), then reset.
- EVD-cs-26-4: main tabs - preview italic replaced by a sidebar click, pin, second tab of the same resource, Duplicate; Inspector - click rows, replace, pin, reopen switches.
- EVD-cs-26-5: Terminal button opens a second terminal; disabled without a cluster.
- EVD-cs-26-6: each panel unpinned -> rail -> hover overlay -> auto-hide; focus inside terminal keeps it open.
- Deferred to the first demo per DECISIONS #32 (batched maintainer review).
