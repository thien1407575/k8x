# cs-26-kind-colors - 7 group colours, two-line tab titles, user palette

- Zones: **A** (26-0, `crates/k8x-config`), C (26-1..26-3, `ui/`). Verified against `zones.toml`.
- Implementers: 26-0 Claude Opus writes, Claude Fable 5.2 `security-reviewer` approves before merge (DECISIONS #41). 26-1..26-3 cheap model / Sonnet; Opus reviews the 26-2/26-3 diff (both themes).
- New dependencies: NONE.
- Mockup v3 (approved): https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS - 7 group colours on sidebar + tabs, Settings > Tab colors.
- Design gate: **APPROVED by the maintainer 2026-11-18** ("thiết kế đã oke"), relayed to the planner by the coordinator agent. R-26-1..4 below are APPROVED, not provisional.

## Context

CS-21 added the resource sidebar (`Sidebar.tsx`, groups from `lib/nav/tree.ts`); CS-18a the tab strip (`TabStrip.tsx`, titles from `activityTitle`); CS-ui-q1 the L1 settings store (`k8x-config::settings`, `config_get/set/reset`, `config-changed` broadcast). The first draft of this change used 12 per-kind slots + 4 hashed CRD slots. The maintainer replaced it on 2026-11-18: "chỉ chia 7 màu cho 7 loại tab giống như trên menu resource, bảng màu cho phép user thay đổi trong setting". Everything slot-based (old OQ-26-1, -2, -6) is superseded.

## Rulings (APPROVED 2026-11-18)

- **R-26-1 7 colours = the 7 sidebar groups.** Ids in sidebar order: `cluster, workloads, config, network, storage, access, custom`. Colour of a kind = its sidebar group, via ONE lookup `navGroupOf(group, resource)` in `tree.ts` built from the same table `buildNavTree` uses (no second copy). CRDs (`apiextensions.k8s.io/customresourcedefinitions`) and every kind whose API group contains a dot and is outside the table -> `custom`. Core / dotless built-ins outside the table (`replicationcontrollers`, `podtemplates`, `apps/controllerrevisions`) -> `null` = neutral. Tool tabs (terminal, settings, overview, sessions, topology, yaml/diff without an object) -> neutral; a logs tab of a pod -> `workloads`. Tokens `--color-group-<id>` and `--color-group-neutral` live in `@theme` (dark) and the `:root[data-theme="k8x-light"]` block of `ui/src/index.css`; all 8 pairwise distinct, >= 4.5:1 on bg/bg2/panel/panel2 in both themes. The old `--color-kind-*` tokens must not exist.
- **R-26-2 The label stays the kind.** Tab small line = kubectl-style short name (`pod, deploy, ds, sts, rs, job, cj, cm, sec, svc, ep, epslice, ing, ingclass, netpol, pvc, pv, sc, sa, role, crole, rb, crb, node, ns, ev, quota, limits, hpa, pdb, pc, rtc, lease, mwc, vwc, crd`), else the lowercase plural truncated to `SHORT_KIND_MAX` = 8 (first 7 + `…`, `certificates` -> `certifi…`). Main line: object name / namespace (`all namespaces` for `*`) / pod name for logs (prefix `pod/` stripped) / tool label. Sidebar: a 6px round decorative dot (`aria-hidden`) before every item label in the group colour; group headers MAY have a dot (not pinned).
- **R-26-3 Setting `workbench.groupColors`.** Object, optional keys = the 7 ids, values strict `^#[0-9a-fA-F]{6}$`, stored/sent lowercase. Unknown key, wrong type, bad value -> rejected (patch) / whole key falls back to `{}` with an `InvalidValue` warning that never echoes the value (file). Absent key = the theme default; one override applies to both themes. A patch REPLACES the whole object (no per-group merge on the Rust side; the UI sends the full new object, or `config_reset(["workbench.groupColors"])` when it becomes empty). The UI writes overrides as inline `--color-group-<id>` on `document.documentElement` from validated values only.
- **R-26-4 Settings "Tab colors" section.** In `SettingsPanel.tsx` (with `SettingRow.tsx` and `settings.ts` labels): 7 rows (group label + swatch + native `<input type="color">` + per-row reset). Dragging = live preview only; the native `change` event commits one `onChange`. Read-only store disables everything. Other windows follow via `config-changed`.

## Open questions (remaining; planner recommendation in brackets)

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

Not in scope of the threat: user picking an illegible colour (OQ-26-10).

## Tests (acceptance, committed red by the planner)

- Rust `crates/k8x-config/tests/settings.rs`: `cs26_hex_color_parse_is_strict_and_normalizes_to_lowercase`, `cs26_settings_and_patch_stay_copy_and_specta`, `cs26_group_colors_wire_shape_omits_absent_groups`, `cs26_patch_accepts_group_colors_and_rejects_bad_ones`, `cs26_group_colors_parse_from_file`, `cs26_invalid_group_colors_fall_back_whole_key_and_never_echo`, `cs26_group_colors_write_replace_and_reset_through_the_store`, `cs26_group_colors_write_keeps_an_invalid_untouched_entry_and_refuses_newer_files` + updated pins. They compile and fail at runtime.
- `crates/k8x-core/tests/wire_settings.rs` pin (`"workbenchGroupColors": {}`).
- UI 26-0: `lib/theme/groupColors.test.ts` (26-0 describe), `lib/settings/settings.test.ts` ("CS-26 workbench.groupColors").
- UI 26-1: `lib/nav/kindMeta.test.ts`, `lib/shell/tabTitle.test.ts`, `kindColors.css.test.ts`.
- UI 26-2: `components/shell/Sidebar.kind.test.tsx`, `components/shell/TabStrip.kind.test.tsx`.
- UI 26-3: `lib/theme/groupColors.test.ts` (26-3 describes), `components/settings/SettingsPanel.groupColors.test.tsx`, `App.settings.test.tsx` ("App — tab colours (CS-26)").

## Evidence plan (docs/agent/04-evidence.md)

- EVD-cs-26-1: web demo (VITE_K8X_DEMO=1), dark: sidebar dots + tab strip with Pod/Deployment/Service/ConfigMap/Secret/CRD/terminal tabs.
- EVD-cs-26-2: same, light.
- EVD-cs-26-3: Settings > Tab colors with one override applied (tab colour changed live), then reset.
- Deferred to the first demo per DECISIONS #32 (batched maintainer review).
