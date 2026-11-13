# CS-UI-Q1 — Design: selectable content, reduced motion, k8x-light, themed surfaces, SVG icons

- **Zone:** **C** only (`ui/**`, docs). **Zone A: not touched. Zone B: not touched** (no Rust, no IPC, no dependency, `bindings.ts` unchanged).
- **Implementer đề xuất:** cheap model (OpenCode qwen) — CSS, two pure helpers, one icon component, mechanical glyph → `<Icon>` replacement in 13 files. Escalation: Claude **Sonnet** (`implementer`) after 2 CI failures. `security-reviewer`: not required (Zone C, no I/O); Claude review checks the threat model below.
- **Phụ thuộc:** none beyond `2027e5a` (`ai/cc/p1-integration`).
- **Deps mới:** none.
- **Design gate (DECISIONS #28):** touches `ui/` → `feature.md` + `ui-ux.md` (designer) + `design-review.md` `VERDICT: APPROVED` (Claude) before code. The planner does not write them.

## Planner rulings (binding)

### R1 — Selectable content, non-selectable chrome
`body` loses `user-select: none`. One rule in `@layer base` sets `user-select: none` on chrome only; it MUST include `button`, `[role="tab"]`, `nav`, `th` and MUST NOT include content elements (`td`, `tr`, `table`, `p`, `pre`, `code`, `li`, `span`, `div`, `.mono`, `input`, `textarea`). Reference list: `button, [role="button"], [role="tab"], [role="tablist"], [role="menuitem"], [role="toolbar"], nav, th, kbd`. `header` is **not** chrome (the Inspector header carries the pod name). `@layer base` so a component can still opt in/out with Tailwind `select-text` / `select-none` (utilities layer wins over base; unlayered CSS would beat them). Masking unchanged: no masked value relies on `user-select` (grep at `2027e5a`: no `mask|text-security|user-select` dependency in `ui/src`); Secret values are masked in the DOM text itself and copied only via the audited `reveal` (ui-shell §9.4).

### R2 — Reduced motion keeps non-motion feedback
Inside `@media (prefers-reduced-motion: reduce)`, on `*, *::before, *::after`:
`animation: none !important;` (skeleton `animate-pulse` becomes a static skeleton — "skeleton without shimmer"), `transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, opacity, box-shadow !important;` (hover/focus colour changes, focus ring, opacity fades stay; transform/position/size never animate), `scroll-behavior: auto !important;`. **No** `*-duration` override below 100 ms anywhere in the block (the blanket `0.01ms` rule is removed). Motion inventory at `2027e5a`: one `animate-pulse` (LogsView skeleton), three `transition-colors`; no smooth `scrollIntoView`.

### R3 — Theme mechanism (ui-shell §8 left it unspecified; §13 #7 fixed the default)
- **Attribute:** `data-theme` on `<html>` (`document.documentElement`), value `k8x-dark` | `k8x-light` — always the **resolved** theme, never `auto`.
- **CSS:** `@theme` keeps the k8x-dark values (Tailwind emits them in `@layer theme`). `@layer base { :root { color-scheme: dark } :root[data-theme="k8x-light"] { color-scheme: light; --color-…: … (every token) } }`. `@layer base` beats `@layer theme` regardless of specificity; one palette block, no duplicate media-query copy.
- **Default `auto`** (ui-shell §13 #7): `applyTheme("auto")` resolves via `matchMedia("(prefers-color-scheme: light)")` and follows its `change` events. No `matchMedia` (jsdom) or unknown ⇒ `k8x-dark`.
- **Boot:** `main.tsx` calls `applyTheme(DEFAULT_THEME_PREFERENCE)` once, **before** `createRoot(...).render`; the cleanup is not needed (app lifetime). Before JS runs there is no attribute ⇒ dark (`@theme`), same as the window theme ⇒ no light flash.
- **Persistence / setting / switch UI:** CS-07 (`workbench.theme = auto | k8x-dark | k8x-light | <user theme>`); `isThemePreference` is the guard CS-07 will use on the untrusted settings value.
- **Zone A follow-up (Claude, not in this change):** `crates/k8x-app/tauri.conf.json` sets window `"theme": "Dark"`; Tauri applies the window theme to the WebView, so `prefers-color-scheme` is very likely pinned to dark in the desktop app ⇒ `auto` resolves dark in-app until CS-07 drops the fixed window theme or drives it from the setting. In `pnpm dev` (browser) `auto` follows the OS. For light screenshots before CS-07: devtools `document.documentElement.dataset.theme = "k8x-light"`.

### R4 — Token contrast policy (WCAG 2.2 AA, both themes) — drives `index.css.test.ts`
| Set | Tokens | Against | Min |
|---|---|---|---|
| Surfaces | `bg`, `bg2`, `panel`, `panel2` | — | — |
| Text | `fg`, `muted`, `faint`, `accent`, `ok`, `warn`, `err`, `info`, `prod`, `ai` | every surface | 4.5:1 |
| Tinted notes/rows | text `{tint, fg, muted}` on `tint` composited at α over `bg`/`bg2`: `warn` 0.10, `err` 0.10, `accent` 0.10, `info` 0.15 (the `bg-x/NN` actually rendered) | — | 4.5:1 |
| Focus ring | token of `:focus-visible` outline | every surface | 3:1 |
| Scrollbar thumb | first token of `scrollbar-color` | every surface | 3:1 |
| Excluded | `border`, `border2` | — | decorative separators; components are identified by text/position, not by the border (SC 1.4.11 does not apply) |

Consequence: dark `--color-faint` `#5c6472` (3.19:1 on `bg`, 2.71:1 on `panel2`) **must change** — it carries real content (Age/Node cells, log timestamps, counts, freshness, palette hints). Reference `#808898` (4.54:1 on `panel2`); other dark tokens unchanged. Tint composites are sRGB alpha-over (`blendOver`) — Tailwind mixes in oklab; the difference at ≤ 15 % is below the margin, real screenshots + axe confirm (EVD).

Reference k8x-light palette (passes every row above; implementer may tune, the tests decide):
`bg #ffffff · bg2 #f6f8fa · panel #f0f3f6 · panel2 #e8ecf0 · border #d0d7de · border2 #afb8c1 · fg #1f2328 · muted #4f5862 · faint #5a636d · accent #0a58c2 · ok #17702f · warn #7d5200 · err #b4232b · info #0a5bb8 · prod #b3261e · ai #7136d6` (worst text pair 5.14:1).
All token values stay `#rrggbb` (contrast-checkable; OKLCH = CS-07). Colours outside `@theme` / the light block come only from `var(--color-*)` (+ `transparent`, `color-mix` of tokens) — C1, enforced by test.

### R5 — Themed browser surfaces
In `@layer base`: `::selection { background-color: color-mix(in srgb, var(--color-accent) 35%, transparent); color: var(--color-fg) }`; `:root { caret-color: var(--color-accent) }` (or `input, textarea`); `:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 1px }` — base layer so existing `outline-none` + `focus-visible:ring-*` utilities keep winning (no double ring); `:root { scrollbar-color: var(--color-faint) transparent }` (Chromium/WebView2 121+) **and** `::-webkit-scrollbar { width/height }`, `::-webkit-scrollbar-thumb { background-color: var(--color-faint); border-radius }`, `::-webkit-scrollbar-track { background: transparent }` (WebKit — macOS WKWebView, Linux WebKitGTK; Chromium ignores these once `scrollbar-color` is set); `table { font-variant-numeric: tabular-nums }` (Ready/Restarts/Age are not `mono`).

### R6 — Icons (DECISIONS #36, ui-quality §4)
One component, one file: `<Icon name=… className=… />`, every drawing authored as JSX inside `Icon.tsx` (no strings, no `dangerouslySetInnerHTML`, no `<use>`/`<image>`/`href`/`url()`/`xmlns` attribute, no dependency). `aria-hidden="true"`, `focusable="false"`, `data-icon={name}`, `viewBox="0 0 16 16"`, `width="1em" height="1em"`, `fill`/`stroke` only `currentColor`|`none` (colour from the caller's `text-*` token class; D3 colour + icon + text). The caller keeps its text label; icon-only buttons keep their `aria-label`. Each icon has its own drawing.

## Glyph inventory (code at `2027e5a`) — every glyph used as an icon

| File:line | Glyph | Surface | → `name` |
|---|---|---|---|
| `App.tsx:507` | ⚠ | `error-state` heading | `warning` |
| `App.tsx:1799` (`statusGlyph`, rendered `:1825`) | ● / ✕ / ◌ | `live-status` | `status-dot` / `error` / `pending` |
| `App.tsx:1850` | ⟳ | `refresh-pods` ("Refresh", "Refresh (busy)") | `refresh` |
| `App.tsx:1880` | ✕ | `ns-failures` (one per failed namespace) | `error` |
| `App.tsx:1912` | ⚠ | `large-list-warning` | `warning` |
| `App.tsx:1997` | ⚠ | `stale-tab` | `warning` |
| `App.tsx:2232, 2253, 2283` | ◌ | `banner-pill` auth-wait / connecting / reconnecting | `pending` |
| `App.tsx:2263` | ✕ | `banner-pill` disconnected | `error` |
| `App.tsx:2280, 2292` | ◆ | `banner-pill` pinned context | `context` |
| `App.tsx:2295` | ● | `banner-pill` connected | `status-dot` |
| `App.tsx:2312, 2314, 2316, 2318, 2320` | ● | statusbar (`footer`) | `status-dot` |
| `FilterBar.tsx:175, 186` | ⚠ | `filter-error`, `filter-server-error` | `warning` |
| `FilterBar.tsx:197` | ⓘ | ignored-from-paste note | `info` |
| `FilterBar.tsx:209` | ✓ / ✕ | copy-as-kubectl status | `check` / `error` |
| `inspector/InspectorEvents.tsx:159` / `:199` | ⚠ | events error / Warning event | `warning` |
| `inspector/InspectorPodSpec.tsx:161` / `:202` | ⚠ | pod-spec error / hostPath volume | `warning` |
| `inspector/InspectorUsage.tsx:229` | ⚠ | usage error | `warning` |
| `inspector/InspectorView.tsx:164` / `:355` | ⚠ | describe error / OOMKilled | `warning` |
| `inspector/InspectorView.tsx:287` | ⟳ | Refresh / Refreshing… | `refresh` |
| `logs/LogsView.tsx:459` / `:467` | ↑ / ↓ | previous / next match (icon-only, `aria-label` kept) | `arrow-up` / `arrow-down` |
| `PodsTable.tsx:535` | ⬤ | status chip | `status-dot` |
| `ResourceTable.tsx:518, 674, 694` | ⚠ | error / filter error / error | `warning` |
| `shell/Breadcrumb.tsx:37` | ▸ | separator | `chevron-right` |
| `shell/TabStrip.tsx:257` / `:269` | × / ⋯ | tab close / tab actions (icon-only, `aria-label` kept) | `close` / `more` |
| `palette/CheatSheet.tsx:90` | × | cheat-sheet close (icon-only) | `close` |

**Not rendered at `2027e5a`:** ✦ (Ask AI) and 🔒 (terminal gutter) — no icon is added for them now; the change that first renders them adds `sparkle` / `lock` to `ICON_NAMES` (same contract).
**Kept (typography / placeholder, not icons):** `·` `—` `…` `→` `≤` inside labels (tests assert e.g. `"Pods · namespaces: web, api, jobs"`); `⇄` in the static sidebar placeholder "Terminal ⇄ UI" (replaced by CS-16 nav); `/` ASCII key hint in FilterBar; arrow key names `←→↑↓` in `lib/commands/keybindings.ts` (rendered as text in `<kbd>`); sort arrows (CSS only, CS-06b-2b).
**Detector** (`ui/src/testing/glyphs.ts`): bans U+2600–27BF, U+25A0–25FF, U+2B00–2BFF, U+27F0–27FF, U+2460–24FF, U+22EF, U+00D7, U+FE0F, U+1F000–1FAFF in non-comment production source, plus a `.tsx` line that is only an arrow (U+2190–21FF).

Replacement pattern: `<span className="inline-flex items-center gap-1"><Icon name="warning" className="shrink-0" />{text}</span>` or `<Icon … /> {text}` — keep every test id, role, text and class that carries meaning; the old `<span aria-hidden="true">glyph</span>` wrappers go away (the svg is itself `aria-hidden`). Accessible names lose the glyph ("⟳ Refresh" → "Refresh").

## Frozen interfaces (stubs committed in `[red]`)

### `ui/src/components/icons/Icon.tsx`
```ts
export const ICON_NAMES = ["warning","error","close","check","info","status-dot","pending","context","refresh","chevron-right","more","arrow-up","arrow-down"] as const;
export type IconName = (typeof ICON_NAMES)[number];
export interface IconProps { name: IconName; className?: string }
export function Icon(props: IconProps): ReactElement | null;   // body = implementer
export default Icon;
```

### `ui/src/lib/theme/theme.ts`
```ts
export const THEME_NAMES = ["k8x-dark", "k8x-light"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];
export type ThemePreference = "auto" | ThemeName;
export const THEME_ATTRIBUTE = "data-theme";
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "auto";
export const SYSTEM_LIGHT_QUERY = "(prefers-color-scheme: light)";
export interface ColorSchemeQuery { readonly matches: boolean; addEventListener(type: "change", l: () => void): void; removeEventListener(type: "change", l: () => void): void }
export function isThemePreference(value: unknown): value is ThemePreference;
export function resolveTheme(pref: ThemePreference, systemPrefersLight: boolean | null): ThemeName;
export function systemColorSchemeQuery(): ColorSchemeQuery | null;          // globalThis.matchMedia?.(SYSTEM_LIGHT_QUERY) ?? null
export function applyTheme(pref: ThemePreference, root?: HTMLElement /* = document.documentElement */, query?: ColorSchemeQuery | null /* = systemColorSchemeQuery() */): () => void;
```
`applyTheme`: sets `root[data-theme]` to `resolveTheme(pref, query?.matches ?? null)`; for `auto` with a query, adds one `change` listener that re-resolves; the returned cleanup removes it and keeps the attribute; explicit themes add no listener. Never throws, no logging.

### `ui/src/lib/theme/contrast.ts`
```ts
export interface Rgb { r: number; g: number; b: number }   // 0–255
export const AA_TEXT = 4.5; export const AA_NON_TEXT = 3;
export function parseHexColor(text: string): Rgb | null;       // #rgb | #rrggbb, trimmed, case-insensitive
export function relativeLuminance(color: Rgb): number;         // WCAG 2.x sRGB (0.04045 / 12.92 / 2.4)
export function contrastRatio(a: string, b: string): number | null;
export function blendOver(top: string, alpha: number, bottom: string): string | null; // alpha clamped, rounded, lower-case #rrggbb
```

### Test infra (planner-owned, READ-ONLY for the implementer)
- `ui/src/testing/cssRules.ts` — tiny structural CSS reader (`parseCss`, `selectorsOf`, `declOf`, `colorTokensOf`, `tokenRefs`).
- `ui/src/testing/glyphs.ts` — `ICON_GLYPH`, `STANDALONE_ARROW_LINE`.
- `ui/vite.config.ts` — `test.css.include: [/[\\/]src[\\/]index\.css(\?|$)/]`: without it Vitest stubs `index.css?raw` to `""` (measured). Only `main.tsx` imports `index.css` and no test imports `main.tsx` ⇒ no effect on other tests (1104 old tests re-run green with it).

## Superseded tests (explicit, justified — DECISIONS #36 removes the glyphs they assert)

| # | File | Old assertion | New assertion |
|---|---|---|---|
| S1 | `ui/src/components/inspector/InspectorView.events.test.tsx:156,160` | Warning row `textContent` contains `⚠`; Normal row does not | Warning row contains `svg[data-icon="warning"][aria-hidden="true"]`; Normal row has no `svg[data-icon]` (text "Warning"/"Normal" assertions unchanged) |
| S2 | `ui/src/components/inspector/InspectorView.podSpec.test.tsx:173,175` | hostPath volume contains `⚠`; volume-0 does not | hostPath volume contains `svg[data-icon="warning"]`; volume-0 has no `svg[data-icon]` |
| S3 | `ui/src/components/shell/Breadcrumb.test.tsx:37-39` | 2 `[aria-hidden]` separators with text `▸` | 2 `svg[aria-hidden]` separators with `data-icon="chevron-right"`; nav text has no `▸` |

Intent preserved in all three: status/flag is icon + text (D3), separators are decorative.

## Mini threat model (Zone C)

| Threat | Mitigation |
|---|---|
| SVG/markup injection via icons | Drawings are static JSX in one file; no string → SVG, no `dangerouslySetInnerHTML` (ESLint + test), no `href`/`url()`/`<use>`/remote refs (test); `name` is a closed union. |
| Masked value exposed by making text selectable | Masking is in the rendered text (never the raw value in DOM); `user-select` was never a masking control (grep). Copy of Secret values only via audited `reveal` (§9.4) — unchanged. |
| Clipboard / data exfiltration | No new clipboard code; selection copy is a user action of already-rendered text. |
| Theme value from untrusted settings (CS-07) | `isThemePreference` closed guard; attribute only ever set to `THEME_NAMES`. |
| CSP | No change needed: inline SVG via React DOM, no `style` attribute, no URL, no inline `<style>`. |

## Sự thật đã kiểm (code at `2027e5a`)

1. `index.css`: `body { user-select: none }` (line 38), `.mono { user-select: text }`, reduced-motion `0.01ms !important` (56–62), only dark tokens in `@theme`; no scrollbar/selection/caret/focus rules.
2. Vitest stubs every `.css` import (even `?raw`) to `""` unless `test.css.include` matches — measured with a probe; with the include, `?raw` returns the source untouched (no Tailwind).
3. jsdom has no `matchMedia`; `vi.stubGlobal("matchMedia", …)` is what the theme tests use ⇒ read it as `globalThis.matchMedia` and **call it as a method** (`g.matchMedia(q)`): an unbound `window.matchMedia` throws "Illegal invocation" in real browsers while jsdom stubs would not catch it.
4. ESLint C1 bans `"#rrggbb"` literals in every `.ts/.tsx` including tests ⇒ tests build colours with a helper; token values live only in `index.css`.
5. Old tests asserting glyphs: only S1–S3 (grep of `ui/src/**/*.test.*` for the icon set). No test matches the glyph-prefixed text exactly (e.g. `"● connected"`), so removing glyphs keeps the rest green — confirmed by the reference implementation (scratchpad patch, not committed).
6. Dark contrast at `2027e5a`: `faint` 3.19/3.04/2.90/2.71 on bg/bg2/panel/panel2; every other text token ≥ 4.82; `border` 1.15–1.36, `border2` 1.33–1.57.

## Open questions (defaults applied)

1. **Type-scale tokens + right-aligned numeric columns** (ui-quality §5 last line, checklist #8): default **follow-up `cs-ui-q2`** — keeps this change about the 4 gaps + icons; type scale touches every component's text classes.
2. **Theme switch before CS-07** (palette command `workbench.setTheme`)? Default **no** — CS-07 owns the setting; devtools attribute for screenshots.
3. **Tauri window `"theme": "Dark"`** — Zone A follow-up for Claude (R3); default leaves it, so the desktop app stays dark under `auto` until CS-07.
4. **Dark `faint` visual delta** (#5c6472 → ≈#808898, closer to `muted`): default **accept** (AA beats hierarchy); if the designer wants more separation, raise `muted`/`fg` rather than dropping `faint` below 4.5:1.
