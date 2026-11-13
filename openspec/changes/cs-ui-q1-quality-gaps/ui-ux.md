# cs-ui-q1-quality-gaps — UI/UX

Follows `docs/vi/design/ui-shell.md` §8 (theme, mechanism fixed in §26), §9 (untrusted content), §10 (a11y), and `docs/vi/design/ui-quality.md` §2.3, §2.6, §4, §5. No IPC command, event or payload field is invented (UI-only change; `bindings.ts` unchanged). Statements marked **(proposal)** are the designer's suggestions where the frozen contract is silent; acceptance tests do not pin them. B-ids refer to `feature.md` §3; test names `T1`-`T7`, `S1`-`S3` are defined in `feature.md` header.

## 1. Placement

- Surface: the **whole UI shell** through the global stylesheet (every view), plus the existing surfaces that currently draw a glyph as an icon: error state heading, live status line, Refresh buttons (pods, Inspector), `ns-failures`, `large-list-warning`, `stale-tab`, banner pill, statusbar, filter bar notes, Inspector sections (events, pod spec, usage, describe), logs match navigation, pods status chip, resource tables, breadcrumb, tab strip, palette cheat sheet. No new activity, view, panel, tab type, dialog, command ID or keybinding.
- How the user gets there: nothing to open. Theme follows the system (`auto`); selection and copy work in any view; icons appear where the glyphs were.
- Theme switching before CS-07: none. For light screenshots set `document.documentElement.dataset.theme = "k8x-light"` in devtools (design.md R3).
- New command IDs / default keybindings: **none**.

## 2. Mockup

All wireframes are ASCII. Icons are drawn as `[icon:name]`: an inline `<svg data-icon="name" aria-hidden="true">` sized `1em`, coloured by `currentColor` from the caller's `text-*` token class; it is never a glyph character (checklist 11, DECISIONS #36). Colour names (`text-warn`, `text-err`, ...) are token names, not values. Text inside the boxes is illustrative unless it appears in a test (`Too many pods`, `Refresh`, `Live`, `connected`, `prod-eu-west`, `CrashLoopBackOff`, `Warning`, `Normal`). Component names are those used in code.

### 2.1 Main state - pods view, dark theme (`<html data-theme="k8x-dark">`)

```
+--------------------------------------------------------------------------+
| banner-pill: [icon:context] prod-eu-west  [icon:status-dot] connected    |
+--------------------------------------------------------------------------+
| Breadcrumb: prod-eu-west [icon:chevron-right] checkout [icon:chevron-right] deployments |
+--------------------------------------------------------------------------+
| live-status: [icon:status-dot] Live         [refresh-pods] [icon:refresh] Refresh |
+--------------------------------------------------------------------------+
| PodsTable                       th = chrome: not selectable              |
| Status          | Name            | Ready | Restarts | Age               |
|-----------------+-----------------+-------+----------+-------------------|
| [icon:status-dot] CrashLoopBackOff | <pod name>  | 1/1  | 7 (tabular) | 3d (faint, >= 4.5:1) |
|   td text: SELECTABLE; the pod name can be drag-selected and copied      |
+--------------------------------------------------------------------------+
| footer (statusbar): [icon:status-dot] <state text>                       |
+--------------------------------------------------------------------------+
```

- `Status`, `Name`, ... `th` cells and the `[refresh-pods]` button are chrome: `user-select: none` (B2). `td` cells, the status text, the banner text and the pod names are content: selectable (B1, B3).
- Digits in `Ready`, `Restarts`, `Age` use tabular figures (B17); they are **not** right-aligned in this change (feature.md §8).
- Status is colour + icon + text (D3): the `status-dot` icon carries the status token colour, the text `CrashLoopBackOff` stays (B46).

### 2.2 Same view, light theme (`<html data-theme="k8x-light">`)

```
+--------------------------------------------------------------------------+
| banner-pill: [icon:context] prod-eu-west  [icon:status-dot] connected    |   bg: light token
+--------------------------------------------------------------------------+
| (same layout as 2.1; every --color-* token resolves to its light value;  |
|  color-scheme: light, so native controls and scrollbars are light)       |
+--------------------------------------------------------------------------+
```

- Only token values change; no component code branches on the theme (B9, B18).
- Text tokens are >= 4.5:1 on all four surfaces and on the status tints in both themes (B19, B20). Focus ring and scrollbar thumb are >= 3:1 on all four surfaces (B15, B16). Reference palettes: design.md R4 (the tests decide).

### 2.3 Header region, dark vs light (side by side)

```
k8x-dark                                      k8x-light
+-----------------------------------+         +-----------------------------------+
| [icon:context] prod-eu-west       |         | [icon:context] prod-eu-west       |
|  (accent/neutral tokens, dark)    |         |  (same tokens, light values)      |
| Status | Name | Ready | Restarts  |         | Status | Name | Ready | Restarts  |
|  th: muted text on panel          |         |  th: muted text on panel          |
+-----------------------------------+         +-----------------------------------+
 selection  : accent 35% over transparent, fg text (both themes)  (B13)
 caret      : accent                                              (B14)
 focus ring : 2px accent outline, offset 1px                      (B15)
 scrollbar  : thumb = faint token, transparent track              (B16)
```

### 2.4 Reduced motion (OS "reduce motion" on)

```
normal                              prefers-reduced-motion: reduce
LogsView skeleton: ==== (pulsing)   LogsView skeleton: ==== (static block, same shape)
button hover: colour fades          button hover: colour still changes (transition-property limited to colour/opacity/box-shadow)
focus ring: appears                 focus ring: still appears
transform/position/size motion      never animates; scroll-behavior: auto
```

- No `*-duration` below 100 ms and no `0.01ms` anywhere (B5); `animation: none` for all elements (B7); transitions limited to colour-like properties (B6).
- State change stays visible: colour, opacity, focus ring (checklist 7).

### 2.5 Icon + text pairs (D3: colour + icon + text; the icon never stands alone)

```
error-state heading : [icon:warning] <heading text>
large-list-warning  : [icon:warning] Too many pods - ...           (text kept, B51)
ns-failures         : [icon:error] jobs - <reason>                  (one icon per failed namespace, B52)
stale-tab (App note): [icon:warning] <stale label>   on bg-warn/10  (the only warning icon here)
tab-stale (TabStrip badge): text `stale` on bg-warn/15, NO icon added (inventory has no glyph there; only its contrast is checked, B20)
banner-pill         : [icon:pending] connecting | [icon:error] disconnected | [icon:context] pinned | [icon:status-dot] connected
live-status         : [icon:status-dot] Live | [icon:error] <failed> | [icon:pending] <waiting>
Refresh button      : [icon:refresh] Refresh        accessible name = "Refresh" (B53, B59)
Inspector events    : [icon:warning] Warning ...    |    Normal ...   (no icon on Normal, S1/B54)
Inspector volumes   : [icon:warning] hostPath /var/log (DirectoryOrCreate)   (volume-0: no icon, S2/B55)
Inspector Refresh   : [icon:refresh] Refresh / Refreshing...
Breadcrumb          : a [icon:chevron-right] b [icon:chevron-right] c        (decorative, S3/B56)
logs match nav      : [icon:arrow-up] / [icon:arrow-down]   icon-only, aria-label kept
tab strip           : [icon:close] (tab close), [icon:more] (tab actions)    icon-only, aria-label kept
cheat sheet         : [icon:close]                                           icon-only, aria-label kept
filter bar          : [icon:warning] <message> | [icon:info] <ignored-from-paste note> | [icon:check] / [icon:error] <copy status>
pods status chip    : [icon:status-dot] <status text>                        (B46)
resource tables     : [icon:warning] <error / filter error>
```

- Every pair keeps its test id, role, text and meaningful class (design.md replacement pattern: `<span className="inline-flex items-center gap-1"><Icon .../>{text}</span>` or `<Icon .../> {text}`; the old `<span aria-hidden="true">glyph</span>` wrappers go away).
- Warning tokens used for the icon colour follow the surface's existing token class; the icon inherits via `currentColor`.

### 2.6 Select and copy, chrome vs content

```
drag across:  [Tab 1][Tab 2][Tab 3]   -> nothing selected (role="tab" is chrome)
drag across:  checkout-api-7d9f8b6c4-x2k9p   -> pod name selected, copy gives the text
drag across:  Inspector header with the pod name -> selectable (header is NOT chrome)
masked value: rendered as its mask in the text itself -> selection copies the mask
```

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ui/src/index.css` | tokens in `@theme` (k8x-dark) and `:root[data-theme="k8x-light"]` in `@layer base` | Chrome-only `user-select`, reduced-motion block, light palette + `color-scheme`, `::selection`, caret, `:focus-visible`, scrollbar, `table` tabular figures, dark `--color-faint` >= 4.5:1 |
| `ui/src/main.tsx` | `applyTheme(DEFAULT_THEME_PREFERENCE)` | Boot call before `createRoot(...).render` (only change) |
| `ui/src/lib/theme/theme.ts` | `ThemePreference`, `matchMedia` query (injectable) | `isThemePreference`, `resolveTheme`, `systemColorSchemeQuery`, `applyTheme` (writes `data-theme`, follows `change`, cleanup) |
| `ui/src/lib/theme/contrast.ts` | hex strings | WCAG helpers for the token contrast tests: `parseHexColor`, `relativeLuminance`, `contrastRatio`, `blendOver`, `AA_TEXT`, `AA_NON_TEXT` |
| `ui/src/components/icons/Icon.tsx` | `{ name: IconName; className?: string }` | 13 inline SVG drawings in JSX; `aria-hidden`, `focusable="false"`, `data-icon`, `viewBox="0 0 16 16"`, `1em`, `currentColor` |
| `ui/src/App.tsx` | existing | Icons in error state, live status, Refresh, `ns-failures`, `large-list-warning`, `stale-tab`, banner pill, statusbar |
| `ui/src/components/FilterBar.tsx` | existing | `warning` (syntax and server error), `info` (ignored-from-paste), `check` / `error` (copy status) |
| `ui/src/components/PodsTable.tsx` | existing | `status-dot` in the status chip |
| `ui/src/components/ResourceTable.tsx` | existing | `warning` in the three error surfaces |
| `ui/src/components/inspector/InspectorEvents.tsx` | existing | `warning` for the error and the Warning event |
| `ui/src/components/inspector/InspectorPodSpec.tsx` | existing | `warning` for the error and the hostPath volume |
| `ui/src/components/inspector/InspectorUsage.tsx` | existing | `warning` for the usage error |
| `ui/src/components/inspector/InspectorView.tsx` | existing | `warning` (describe error, OOMKilled), `refresh` (Refresh / Refreshing...) |
| `ui/src/components/logs/LogsView.tsx` | existing | `arrow-up` / `arrow-down` (icon-only, `aria-label` kept) |
| `ui/src/components/palette/CheatSheet.tsx` | existing | `close` (icon-only) |
| `ui/src/components/shell/Breadcrumb.tsx` | existing | `chevron-right` separator |
| `ui/src/components/shell/TabStrip.tsx` | existing | `close`, `more` (icon-only, `aria-label` kept) |

Test infra (planner-owned, read-only): `ui/src/testing/{cssRules,glyphs}.ts`, `ui/vite.config.ts` (`test.css.include` so `index.css?raw` is readable). Existing test ids (verified present in `2027e5a` source; surface names such as `inspector-event-<n>` / `inspector-volume-<n>` are the ids used by S1/S2) reused: `error-state`, `live-status`, `refresh-pods`, `ns-failures`, `large-list-warning`, `stale-tab`, `tab-stale`, `banner-pill`, `filter-error`, `filter-server-error`, `pod-row-<name>`, `inspector-event-<n>`, `inspector-volume-<n>`, `breadcrumb`. No new test id is needed.

## 4. States

- **loading:** unchanged (skeleton / `Syncing…`). Under reduced motion the logs skeleton is a static block of the same shape, no shimmer (B7); no centered spinner is added.
- **empty:** unchanged; no new text, no new call to action (not specified by the frozen contract).
- **populated:** unchanged columns, sort and formatting; digits in tables use tabular figures (B17); dark `faint` cells (Age, Node, timestamps, counts, freshness) are brighter (B19, B63).
- **error (per `IpcError` kind):** unchanged text and retry actions; the leading glyph of each error surface becomes `[icon:warning]` or `[icon:error]` (B57). No re-mapping of kinds.
- **disconnected / context switched / permission denied:** banner pill variants map to icons (`pending`, `error`, `context`, `status-dot`, B57); text unchanged.
- **long data:** unchanged (virtualized tables). Selection of long cluster strings is now possible; truncation and tooltips are unchanged.
- **theme states:** `auto` light, `auto` dark, `auto` unknown => dark, `auto` flip without reload, explicit theme, before JS => dark (B21-B31, feature.md §5). Desktop app under `auto` may resolve dark until the Zone A window-theme follow-up (B64).
- **interactive icon-only controls:** logs previous/next match, tab close, tab actions, cheat-sheet close keep their existing default/hover/focus-visible/active/disabled behaviour and their `aria-label`; only the glyph inside becomes an `svg`.

## 5. Interaction

- **Mouse:** drag-select and copy any content text (B1-B3); chrome (buttons, tabs, `nav`, `th`, `kbd`, `role=button|tab|tablist|menuitem|toolbar`) does not start a selection (B2). A component can opt in/out with `select-text` / `select-none`, which beat the base layer.
- **Keyboard:** no new key and no new command. All existing actions stay reachable; the focus ring (2px accent outline, offset 1px) is visible on every focusable element that has no ring of its own (B15); existing `outline-none` + `focus-visible:ring-*` utilities keep winning, so there is no double ring.
- **Focus order:** unchanged. Icons are `aria-hidden` and `focusable="false"`, so they never take focus.
- **Control states (checklist 5):** this change adds no new interactive component. For each existing control touched (Refresh, Inspector Refresh, logs arrows, tab close/actions, cheat-sheet close): default/hover/focus-visible/active/disabled are unchanged; the icon inherits the control's text colour via `currentColor`. Disabled reasons (D6) are unchanged.
- **Selection model, context menu:** unchanged; none added.
- **Motion (checklist 7):** no new motion. Existing motion inventory at `2027e5a` (design.md R2): one `animate-pulse` (logs skeleton) and three `transition-colors`. Under `prefers-reduced-motion: reduce` keyframes stop and only colour/opacity/box-shadow transitions remain (B6, B7); the skeleton stays visible as a static block. The existing transition durations are not changed here and are not specified by the frozen contract.

## 6. Accessibility

- Every icon is `aria-hidden="true"`, `focusable="false"` (B42) and sits next to a text label; icon-only controls keep their `aria-label` (B57). No status is conveyed by colour alone: `warning` + text, `error` + text, `status-dot` + text (D3).
- Accessible names lose the glyph: "⟳ Refresh" -> "Refresh" (B53, B59), better for screen readers; nothing else renames.
- Contrast (checklist 12, verified automatically on tokens): text tokens >= 4.5:1 on `bg`, `bg2`, `panel`, `panel2` and status/fg/muted text >= 4.5:1 on the tints `warn` 0.10 / 0.15, `err` 0.10, `accent` 0.10, `info` 0.15 in k8x-dark and k8x-light (B19, B20); focus ring and scrollbar thumb >= 3:1 (B15, B16). `border` / `border2` are decorative separators, not in the 3:1 set (open question 5). Real rendering, axe and Windows high contrast are EVD items (deferred).
- Sizing: icons are `1em`, so they scale with text; the layout must hold at 200% zoom and the minimum window size with `min-width: 0` on text flex children (checklist 13; EVD).
- `color-scheme: dark | light` follows the theme, so native controls and scrollbars match.
- Live regions: unchanged by this change (`live-status` is `aria-live="off"` and the banner pill variants `aria-live="polite"` at `2027e5a`; neither is touched).

## 7. Untrusted content rendering

- Icons are static JSX in one file; `name` is a closed union; no string-to-SVG, no `dangerouslySetInnerHTML`, no `href` / `url()` / `<use>` (B42, B45). No cluster text reaches an icon.
- Cluster-sourced strings (pod names, event messages, error text, namespaces) stay React text nodes; making them selectable changes no rendering. Masked/redacted values stay masked in the rendered text, so a selection or tooltip copies the mask; a Secret value is copied only through the audited `reveal` (ui-shell §9.4; checklist 1, 9).
- Theme preference from a future settings file is untrusted: `isThemePreference` is the closed guard (B22); the attribute is only set to `THEME_NAMES`.
- No `console.*`, no logging, no clipboard code added.

## 8. Test & evidence mapping

UI acceptance tests (names `file › describe › it`; B-ids from `feature.md`):

| State / behaviour | Test | B |
|---|---|---|
| root never non-selectable; chrome non-selectable; content selectable | `index.css.test.ts` › "content is selectable; chrome is not (ui-quality §2.6)" › "no root-level rule disables selection", "chrome (buttons, tabs, nav rails, table headers) is non-selectable in @layer base", "content elements are never made non-selectable" | B1-B3 |
| reduced motion | `index.css.test.ts` › "reduced motion keeps non-motion feedback (ui-quality §2.3)" (4 tests) | B4-B7 |
| light palette | `index.css.test.ts` › "k8x-light tokens (ui-shell §8)" (5 tests) | B8-B12 |
| themed surfaces, tabular, C1 | `index.css.test.ts` › "themed browser surfaces (ui-quality §2.6, checklist #14)" (6 tests) | B13-B18 |
| token contrast, both themes | `index.css.test.ts` › "WCAG 2.2 AA token contrast in both themes (checklist #12)" (2 tests x 2 themes) | B19, B20 |
| theme helper | `theme.test.ts` › "theme constants", "isThemePreference", "resolveTheme", "systemColorSchemeQuery", "applyTheme" (11 tests) | B21-B31 |
| contrast helper | `contrast.test.ts` › "parseHexColor", "relativeLuminance", "contrastRatio", "blendOver" (9 tests) | B32-B40 |
| icon component | `Icon.test.tsx` › "Icon" (17 tests, 13 per-name) | B41-B45 |
| PodsTable / FilterBar icons | `usage.test.tsx` › "icons in components" (2 tests) | B46, B47 |
| no glyph in production source | `noGlyphIcons.test.ts` › "no glyph icons" (3 tests) | B48-B50 |
| App icons | `App.icons.test.tsx` › "App icons (cs-ui-q1)" (3 tests) | B51-B53 |
| superseded: events, pod spec, breadcrumb | `InspectorView.events.test.tsx`, `InspectorView.podSpec.test.tsx`, `Breadcrumb.test.tsx` (S1-S3) | B54-B56 |
| not covered by an acceptance test (review items) | remaining glyph inventory surfaces, `main.tsx` boot call, Inspector Refresh name, 1101 old tests green, no `sparkle`/`lock`, typography kept, brighter `faint`, desktop `auto` under window theme | B57-B64 |

Evidence (DECISIONS #32 - GUI evidence deferred until the first demo; `docs/agent/04-evidence.md`):
- **EVD-cs-ui-q1-1** (GUI) - status **`deferred (pre-demo)`**: screenshots of pods view + Inspector + palette in **k8x-dark and k8x-light** (light via devtools `document.documentElement.dataset.theme = "k8x-light"` until CS-07), **200% zoom**, select and copy a pod name and an event message, **OS reduce-motion on** (hover still changes colour, skeleton static), scrollbar / selection / focus ring themed in both themes, **axe** without contrast errors, keyboard-only pass.
- **EVD-cs-ui-q1-2** - real logs of `just ui-check` and `BASE_REF=2027e5a just guard` (no Rust file in the diff, so `just check` is not required).

Automatic gate logs (EVD-2) are the merge evidence now; the GUI screenshots are produced at the first demo.

## 9. Out of scope / open questions

Out of scope (feature.md §8): type-scale tokens and right-aligned numeric columns (`cs-ui-q2`), theme persistence / `workbench.theme` / switch UI (CS-07), user themes and OKLCH (CS-07), high-contrast (P4), icons `sparkle` and `lock` (come with the first change that renders the Ask AI sparkle / terminal lock; not rendered at `2027e5a`), `tauri.conf.json` (Zone A follow-up), any Rust/IPC/dependency change.

**Blocking: none.** All design.md rulings R1-R6 and open-question defaults 1-5 are RESOLVED (accepted by Claude; feature.md §9): type scale + numeric right-align -> `cs-ui-q2`; no theme command before CS-07; window `"theme": "Dark"` is a Claude Zone A follow-up, so desktop `auto` may resolve dark until fixed; `--color-faint` raised to >= 4.5:1 in both themes (visible change); borders decorative, not in the 3:1 set. Spec-review MINORs recorded in feature.md §9: (a) cs-16b spec still names `▸` as the breadcrumb separator (superseded by DECISIONS #36 + S3; Claude adds a spec note at merge); (b) the warn/15 tint added by ruling `4d619a2`; (c) component file count is 12.

Self-check against the `[doc]` items of `docs/agent/ui-quality-checklist.md` (deviations; each non-blocking):
- **D1 (item 1, long strings):** no new cluster-text column; truncation, tooltips and the Inspector are unchanged. Masked values stay masked in tooltip, Inspector and copy (Secret value only via audited `reveal`). Satisfied; no deviation.
- **D2 (item 2, accent):** accent is used only for selection, caret and focus ring (global surfaces) and existing state colours; the scrollbar thumb uses the neutral `faint` token; inactive items stay neutral. Satisfied.
- **D3 (item 3, affordances):** no new button/chip/badge style; icons sit inside existing patterns. Satisfied; no deviation.
- **D4 (item 4, modal):** no modal, dialog or popover added. Not applicable.
- **D5 (item 5, control states):** no new interactive component; touched controls keep their existing states and `aria-label`; disabled reasons unchanged. Satisfied (stated in §5).
- **D6 (item 6, loading / empty):** loading and empty states are unchanged; the logs skeleton keeps its shape under reduced motion (static, no shimmer); empty-state next actions are the existing text. Not respecified here.
- **D7 (item 7, motion):** no new motion; reduced motion keeps colour/opacity/focus-ring feedback and has no blanket zero-duration. The 150-250 ms range for the three existing `transition-colors` is not verified by this change and the durations are not specified by the frozen contract. Disposition: accept, no change here.
- **D8 (item 8, type scale and numeric columns):** **deviation, accepted:** the token type scale and right-aligned numeric columns are **not** delivered; only `tabular-nums` is (B17). Follow-up `cs-ui-q2` (design.md open question 1). Mono usage is unchanged.
- **D9 (item 9, copyable text):** satisfied: `user-select: none` is limited to chrome in `@layer base` (B1-B3); masked values stay masked when copied.
- **D10 (item 10, buttons and errors):** the Refresh accessible name becomes "Refresh" (names the action); error text and `IpcError.kind` mapping are unchanged. No deviation.
- **D11 (item 11, glyph icons):** satisfied for every glyph **rendered** at `2027e5a` (inline SVG, `aria-hidden`, JSX in repo, no dependency, text label kept; B41-B50). **Deviation, accepted:** `✦` (Ask AI) and `🔒` (terminal gutter) are mentioned in `ui-shell.md` but not rendered at this base, so no `sparkle` / `lock` icon exists yet; the first change that renders them adds those names to `ICON_NAMES`.
- **D12 (items 12-15, `[code/EVD]`):** contrast on tokens is checked automatically (B19, B20) but real rendering, 200% zoom and minimum window size, themed scrollbar/selection/caret/focus ring in the WebView, keyboard-only pass, live-region and high-contrast status checks are Claude's code-review / EVD items (EVD-cs-ui-q1-1, deferred). Disposition: accept.

Not specified by the frozen contract (proposals only): the exact SVG geometry and stroke width of the 13 icons, the exact order of CSS selectors and the `::-webkit-scrollbar` width/height/radius, any copy for new text (none is added), the final light palette values (design.md R4 gives a reference; "the tests decide"), and how the Inspector Refresh button is announced beyond dropping the glyph.
