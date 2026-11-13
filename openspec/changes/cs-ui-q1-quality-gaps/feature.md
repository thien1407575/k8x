# cs-ui-q1-quality-gaps — Feature description

- Surfaces: UI only (global stylesheet, theme helper, one icon component, glyph replacement in 12 component/App files). No CLI command. **No new IPC command, event or payload field, no Rust, no dependency; `bindings.ts` unchanged. Zone C only** (design.md header, proposal.md §Impact).
- Depends on: base `2027e5a` (`ai/cc/p1-integration`); no other change. Reuses existing surfaces only (pods view, Inspector, logs, tab strip, palette cheat sheet, banner pill, statusbar).
- Source of truth: `proposal.md`, `design.md` (rulings R1-R6, glyph inventory, frozen interfaces, superseded tests S1-S3, mini threat model, open questions), `tasks.md`, `specs/ui-quality/spec.md`; frozen stub headers (`ui/src/components/icons/Icon.tsx`, `ui/src/lib/theme/{theme,contrast}.ts`); planner-owned test infra (`ui/src/testing/{cssRules,glyphs}.ts`, `ui/vite.config.ts`); `docs/vi/design/ui-shell.md` §8 + §26; `docs/vi/design/ui-quality.md` §4-§5; DECISIONS #28 (design gate), #32 (GUI evidence deferred until the first demo), #36 (UI quality, no glyph icons). Acceptance tests (READ-ONLY, committed in `32ea230` and `4d619a2` `[red]`), 67 new UI tests + 3 superseded assertions:
  - T1 = `ui/src/index.css.test.ts` (22 tests; includes the warn/15 tint added by the ruling in `4d619a2`)
  - T2 = `ui/src/noGlyphIcons.test.ts` (3 tests)
  - T3 = `ui/src/App.icons.test.tsx` (3 tests)
  - T4 = `ui/src/lib/theme/theme.test.ts` (11 tests)
  - T5 = `ui/src/lib/theme/contrast.test.ts` (9 tests)
  - T6 = `ui/src/components/icons/Icon.test.tsx` (17 tests)
  - T7 = `ui/src/components/icons/usage.test.tsx` (2 tests)
  - S1 (superseded, edited by the planner in `[red]`) = `ui/src/components/inspector/InspectorView.events.test.tsx` › "Warning is text + icon (never colour alone); Normal has no icon"
  - S2 (superseded) = `ui/src/components/inspector/InspectorView.podSpec.test.tsx` › "hostPath volumes are flagged with icon + text (never colour alone); others are not"
  - S3 (superseded) = `ui/src/components/shell/Breadcrumb.test.tsx` › "Breadcrumb" › "is a labelled nav with one button per level, in order, separated by ▸" (assertions at lines 37-39 per design.md; the `it` title still names `▸`, which is a test title, not production source, and is unchanged)

## 1. Goal

Today the UI has four quality gaps recorded in `ui-quality.md` §5 plus unicode glyphs used as icons: cluster text (pod names, errors, events) cannot be selected or copied, reduced motion removes every state feedback, only the dark theme exists (the dark `--color-faint` text token is 3.19:1 on `bg`, below AA), and scrollbars, selection, caret and focus ring use the WebView defaults. After this change the operator can select and copy any content text, keeps colour/opacity feedback under reduced motion, gets a built-in `k8x-light` theme selected by `data-theme` (default `auto` = follow the system), sees themed browser surfaces and tabular numbers in tables, and every status/warning/separator is an inline SVG icon next to its text label instead of a glyph.

## 2. Users & entry points

- Who: cluster operator / developer in the desktop UI (all users, no opt-in). No AI-agent entry point; no MCP tool, no registry command.
- Entry points (all existing surfaces; nothing new to click):
  - Global stylesheet `ui/src/index.css` (every view).
  - Boot: `main.tsx` calls `applyTheme(DEFAULT_THEME_PREFERENCE)` once before `createRoot(...).render` (R3).
  - Icons on: error state heading, live status line, Refresh buttons, `ns-failures`, `large-list-warning`, `stale-tab`, banner pill, statusbar, filter bar notes, Inspector sections (events, pod spec, usage, describe), logs previous/next match, pods status chip, resource tables, breadcrumb, tab strip, cheat sheet (full table in B57).
- Theme switching before CS-07: **none** (no command, no setting, no UI). For light screenshots: devtools `document.documentElement.dataset.theme = "k8x-light"` (design.md R3).
- IPC: none.

## 3. Behaviour

Every acceptance test maps to at least one B-item; every B-item maps to a test or is listed in the "no dedicated test" group. Notation: `Tn › describe › it`; `it(...)` names are quoted from the committed files (long names shortened where noted).

**Selectable content, non-selectable chrome (index.css; R1)**

- B1. Given the stylesheet, no rule whose selector list contains `html`, `body`, `#root`, `:root` or `*` sets `user-select` or `-webkit-user-select` to `none` (the old `body { user-select: none }` is removed). -> T1 › "content is selectable; chrome is not (ui-quality §2.6)" › "no root-level rule disables selection".
- B2. A rule in `@layer base` sets `user-select: none` and its selector list contains at least the chrome selectors `button`, `[role="tab"]`, `nav`, `th` (design.md reference list: `button, [role="button"], [role="tab"], [role="tablist"], [role="menuitem"], [role="toolbar"], nav, th, kbd`). Because it is in `@layer base`, a Tailwind utility `select-text` / `select-none` still wins. -> T1 › same describe › "chrome (buttons, tabs, nav rails, table headers) is non-selectable in @layer base".
- B3. No rule with `user-select: none` lists any of `td`, `tr`, `table`, `p`, `pre`, `code`, `li`, `span`, `div`, `.mono`, `input`, `textarea`. `header` is not chrome (the Inspector header carries the pod name). -> T1 › same describe › "content elements are never made non-selectable".

**Reduced motion keeps non-motion feedback (index.css; R2)**

- B4. Given `@media (prefers-reduced-motion: reduce)`, the stylesheet contains at least one block inside it. -> T1 › "reduced motion keeps non-motion feedback (ui-quality §2.3)" › "has a prefers-reduced-motion block".
- B5. The text `0.01ms` appears nowhere in `index.css`; any `transition-duration` / `animation-duration` declared inside the block is >= 100 ms. -> T1 › same describe › "does not zero every duration (no blanket 0.01ms override)".
- B6. Inside the block a `*` rule sets `transition-property` to a list that contains `color`, `background-color`, `border-color`, `opacity` and contains none of `all`, `transform`, `translate`, `scale`, `rotate`, `top`, `left`, `right`, `bottom`, `inset`, `margin`, `width`, `height` (design.md R2 reference list: `color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, opacity, box-shadow`). Hover and focus colour changes stay; nothing moves. -> T1 › same describe › "restricts transitions to colour/opacity for every element".
- B7. Inside the block a `*` rule sets `animation: none` (or `animation-name: none`) and a rule sets `scroll-behavior: auto`. The logs skeleton (`animate-pulse`) becomes a static skeleton. -> T1 › same describe › "stops keyframe animation (skeleton shimmer, spin, ping) and smooth scrolling".

**k8x-light tokens (index.css; R3, R4)**

- B8. `@theme` (k8x-dark) still defines every known token: `bg`, `bg2`, `panel`, `panel2`, `border`, `border2`, `fg`, `muted`, `faint`, `accent`, `ok`, `warn`, `err`, `info`, `prod`, `ai` (as `--color-<name>`). -> T1 › "k8x-light tokens (ui-shell §8)" › "k8x-dark @theme still defines every known token".
- B9. `:root[data-theme="k8x-light"]` inside `@layer base` overrides exactly the same set of `--color-*` tokens as `@theme` (no missing, no extra). -> T1 › same describe › `` `:root[data-theme="k8x-light"] in @layer base overrides exactly every @theme colour token` ``.
- B10. Every token of both palettes is `#rrggbb` hex (contrast-checkable; OKLCH waits for CS-07). -> T1 › same describe › "every token of both palettes is a hex colour (contrast-checkable)".
- B11. Light is a real palette: `--color-bg`, `--color-panel`, `--color-fg`, `--color-muted` differ from dark. -> T1 › same describe › "light is a real palette, not a copy of dark".
- B12. `color-scheme` follows the theme: a `:root` rule in `@layer base` declares `color-scheme: dark`, the light block declares `color-scheme: light` (native controls and scrollbars follow). -> T1 › same describe › "color-scheme follows the theme (native controls, scrollbars)".

**Themed browser surfaces and tabular numbers (index.css; R5)**

- B13. A `::selection` rule sets its background from a token (`color-mix` of `--color-accent` allowed; design.md R5 reference: 35% accent over transparent, text `--color-fg`). -> T1 › "themed browser surfaces (ui-quality §2.6, checklist #14)" › "::selection uses tokens".
- B14. Every rule that sets `caret-color` references exactly one token (reference: `:root { caret-color: var(--color-accent) }`). -> T1 › same describe › "caret-color uses a token".
- B15. A `:focus-visible` rule in `@layer base` draws the outline from exactly one token (reference: `outline: 2px solid var(--color-accent); outline-offset: 1px`), and that token is >= 3:1 on `bg`, `bg2`, `panel`, `panel2` in both k8x-dark and k8x-light. Base layer, so existing `outline-none` + `focus-visible:ring-*` utilities keep winning (no double ring). -> T1 › same describe › "focus ring is a token outline on :focus-visible in @layer base, >= 3:1 on every surface in both themes".
- B16. `scrollbar-color` is built only from tokens and/or `transparent` (reference: `var(--color-faint) transparent`; Chromium/WebView2 121+); its first token (the thumb) is >= 3:1 on every surface in both themes; a `::-webkit-scrollbar-thumb` rule takes its background from exactly one token (WebKit: macOS WKWebView, Linux WebKitGTK). -> T1 › same describe › "scrollbars are themed for Chromium (scrollbar-color) and WebKit (::-webkit-scrollbar-thumb), thumb >= 3:1".
- B17. `table` (or `td`) has `font-variant-numeric: tabular-nums` (Ready/Restarts/Age are not `mono`). Right-alignment of numeric columns is **not** part of this change (§8). -> T1 › same describe › "numbers in tables are tabular".
- B18. Outside `@theme` and the light block, no rule defines a `--color-*` property and no declaration value contains a hex literal or an `rgb()/rgba()/hsl()/hsla()/oklch()/oklab()/lab()/lch()` colour (C1: colours only via `var(--color-*)`, `transparent`, `color-mix` of tokens). -> T1 › same describe › "colours outside the token definitions come only from tokens (C1)".

**WCAG 2.2 AA token contrast, both themes (index.css + contrast.ts; R4)**

- B19. For each of k8x-dark and k8x-light, every text token (`fg`, `muted`, `faint`, `accent`, `ok`, `warn`, `err`, `info`, `prod`, `ai`) is >= 4.5:1 on every surface (`bg`, `bg2`, `panel`, `panel2`). Consequence: dark `--color-faint` must change (it is 3.19 / 3.04 / 2.90 / 2.71 on bg / bg2 / panel / panel2 at the base); reference `#808898` (4.54:1 on `panel2`); every other dark token unchanged. -> T1 › "WCAG 2.2 AA token contrast in both themes (checklist #12)" › "%s: every text token >= 4.5:1 on every surface" (runs twice: `k8x-dark`, `k8x-light`).
- B20. For each theme, on each tint composited (`blendOver`, sRGB alpha-over) over `bg` and over `bg2`, the tint's own text token, `fg` and `muted` are >= 4.5:1. Tints (the `bg-x/NN` actually rendered): `warn` 0.10, `err` 0.10, `accent` 0.10, `info` 0.15, and `warn` 0.15 (ruling `4d619a2`: the TabStrip `tab-stale` badge renders `bg-warn/15`). `border` / `border2` are decorative separators and are not in any contrast set. -> T1 › same describe › "%s: status/fg/muted text >= 4.5:1 on the tinted rows/notes" (runs twice).

**Theme helper (theme.ts; R3)**

- B21. The constants are frozen: `THEME_NAMES = ["k8x-dark", "k8x-light"]`, `THEME_ATTRIBUTE = "data-theme"`, `DEFAULT_THEME_PREFERENCE = "auto"`, `SYSTEM_LIGHT_QUERY = "(prefers-color-scheme: light)"`. -> T4 › "theme constants" › "are the frozen names".
- B22. `isThemePreference` accepts exactly `auto`, `k8x-dark`, `k8x-light` and rejects `""`, `"dark"`, `"light"`, `"K8X-LIGHT"`, `" auto"`, `"k8x-light "`, `null`, `undefined`, `1`, `{}`, `["auto"]` (the closed guard CS-07 will use on the untrusted settings value). -> T4 › "isThemePreference" › "accepts exactly auto | k8x-dark | k8x-light".
- B23. `resolveTheme("auto", true)` = `k8x-light`; `("auto", false)` and `("auto", null)` = `k8x-dark` (unknown system preference => dark). -> T4 › "resolveTheme" › "auto follows the system preference; unknown ⇒ dark".
- B24. An explicit theme wins over the system: `("k8x-light", false)` and `("k8x-light", null)` = `k8x-light`; `("k8x-dark", true)` = `k8x-dark`. -> T4 › "resolveTheme" › "an explicit theme wins over the system".
- B25. Without `matchMedia` (jsdom, or `globalThis.matchMedia` undefined), `systemColorSchemeQuery()` is `null`. -> T4 › "systemColorSchemeQuery" › "is null without matchMedia (jsdom)".
- B26. With `matchMedia`, `systemColorSchemeQuery()` returns the query object and calls `matchMedia` with `"(prefers-color-scheme: light)"`; it must be called as a method of the global (`g.matchMedia(q)`), because an unbound call throws "Illegal invocation" in real browsers (design.md fact 3). -> T4 › same describe › "asks matchMedia for the light query".
- B27. `applyTheme("auto", root, query)` writes `data-theme` = `k8x-light` when `query.matches`, follows `change` events (light => dark => light) and, after the returned cleanup runs, the listener count is 0, later changes are ignored and the attribute is kept. -> T4 › "applyTheme" › "auto writes the resolved theme and follows system changes until cleanup".
- B28. An explicit theme writes the attribute, never calls `addEventListener`, ignores later system changes, and its cleanup does not throw. -> T4 › same describe › "an explicit theme ignores the system and subscribes to nothing".
- B29. `applyTheme("auto", root, null)` writes `k8x-dark` and its cleanup is callable. -> T4 › same describe › "auto without a system query falls back to dark".
- B30. With defaults, `applyTheme("auto")` targets `document.documentElement` and the system query (stubbed `matchMedia` returning a matching query => `k8x-light`). -> T4 › same describe › "defaults to <html> and the system query".
- B31. Re-applying replaces the theme: after the previous cleanup, `applyTheme("k8x-light", root, query)` stays `k8x-light` when the system flips to dark. -> T4 › same describe › "re-applying replaces the theme (the caller runs the previous cleanup)".

**Contrast helpers (contrast.ts; design.md frozen interface)**

- B32. `parseHexColor` parses `#rrggbb` and `#rgb`, case-insensitive, trimmed (e.g. the dark `bg` token value `0d1015` => `{ r: 13, g: 16, b: 21 }`; `f80` => `{ r: 255, g: 136, b: 0 }`). -> T5 › "parseHexColor" › "parses #rrggbb and #rgb, case-insensitive, trimmed".
- B33. `parseHexColor` rejects everything else: `""`, `"red"`, 5/7/8-digit hex, `rgb(0,0,0)`, `var(--color-bg)`, `#ggg`, and hex without `#`. -> T5 › same describe › "rejects everything else".
- B34. `relativeLuminance` is 0 for black, 1 for white, uses the WCAG sRGB curve (`#808080` ~ 0.21586) and the linear segment (`c / 12.92`) for low channels. -> T5 › "relativeLuminance" › "is 0 for black, 1 for white and uses the WCAG sRGB curve".
- B35. `contrastRatio`: black on white = 21, identical colours = 1, symmetric. -> T5 › "contrastRatio" › "black on white is 21, identical colours are 1, and it is symmetric".
- B36. `contrastRatio` known values to 2 decimals: `767676` on `ffffff` = 4.54, `d9dee7` on `0d1015` = 14.11, `5c6472` on `0d1015` = 3.19 (the base dark `faint`). -> T5 › same describe › "matches known values (2 decimals)".
- B37. `contrastRatio` is `null` when either colour does not parse (`var(--color-fg)`, `transparent`). -> T5 › same describe › "is null when a colour does not parse".
- B38. `AA_TEXT = 4.5`, `AA_NON_TEXT = 3`. -> T5 › same describe › "exposes the AA thresholds".
- B39. `blendOver(top, alpha, bottom)` composites per channel in sRGB and returns lower-case `#rrggbb` (`ffffff` at 0.5 over `000000` => `808080`; `FF0000` at 0.1 over `FFFFFF` => `ffe6e6`; alpha 1 => top; alpha 0 => bottom). -> T5 › "blendOver" › "composites per channel in sRGB and rounds to lower-case #rrggbb".
- B40. `blendOver` clamps alpha (2 => top, -1 => bottom) and returns `null` for an unparseable colour. -> T5 › same describe › "clamps alpha and rejects unparseable colours".

**Icon component (Icon.tsx; R6)**

- B41. `ICON_NAMES` is exactly, in order: `warning`, `error`, `close`, `check`, `info`, `status-dot`, `pending`, `context`, `refresh`, `chevron-right`, `more`, `arrow-up`, `arrow-down`. -> T6 › "Icon" › "has the frozen name set".
- B42. For each of the 13 names, `<Icon name=... />` renders a root `<svg>` with `aria-hidden="true"`, `focusable="false"`, `data-icon={name}`, `viewBox="0 0 16 16"`, `width="1em"`, `height="1em"`, empty `textContent`, at least one shape (`path, circle, rect, line, polyline, polygon, ellipse`), none of `use, image, foreignObject, script, style, a, text`; every `fill` / `stroke` is `currentColor` or `none`; no `href`, `xlink:href`, `style` or `on*` attribute; no value containing `url(`, `http:`, `https:` or `data:`. -> T6 › "Icon" › "%s is a decorative, self-contained, token-coloured <svg>" (13 runs, one per name).
- B43. All 13 drawings differ from each other (`innerHTML` set size = 13). -> T6 › same describe › "every icon has its own drawing".
- B44. `className` is passed through unchanged: `"shrink-0 text-warn"` gives `class="shrink-0 text-warn"` (size and colour from token classes). -> T6 › same describe › "passes className through for size/colour tokens".
- B45. `Icon.tsx` is authored as JSX: its non-comment source has no `innerHTML`, no string that starts an `<svg`, no `http(s):`, no `xlink`, no `<use`, no `<image`, no `import ... .svg`. -> T6 › same describe › "is authored as JSX: no string SVG, raw HTML, remote or <use> references".

**Components render icon + text (T7, T2, T3)**

- B46. In `PodsTable`, the status chip of `checkout-api-7d9f8b6c4-x2k9p` has `svg[data-icon="status-dot"][aria-hidden="true"]`, the row text still contains `CrashLoopBackOff`, and the row text matches no glyph (D3: colour + icon + text). -> T7 › "icons in components" › "PodsTable status chip: status-dot icon + status text (D3)".
- B47. In `FilterBar`, `filter-server-error` (server message "the API server rejected the selector") and `filter-error` (typed `nginx -l`, message contains `-l`) each contain `svg[data-icon="warning"][aria-hidden="true"]`, keep their message text, and contain no glyph. -> T7 › same describe › "FilterBar syntax and server errors: warning icon + message".
- B48. The production-source scan covers the real files (`./App.tsx`, `./components/PodsTable.tsx`, `./components/icons/Icon.tsx` are included; no `.test.` file; `testing/**` and `lib/bindings.ts` excluded). -> T2 › "no glyph icons" › "scans the production UI sources".
- B49. The detector bans the icon glyphs (`⚠ ✕ ✓ ⓘ ● ⬤ ◌ ◆ ⟳ ▸ ⋯ × ✦ 🔒` and `⚠` + U+FE0F) and keeps typography (`· — … → ← ↑ ↓ ≤ ≥ ⇄ ⇒ Σ § –`, `a/b`); a `.tsx` line that is only an arrow is flagged, an arrow inside a string is not. -> T2 › same describe › "the detector bans the icon glyphs and keeps typography".
- B50. No non-test production `.ts/.tsx` under `src/` (comments stripped) contains a banned icon glyph on any line, nor a `.tsx` line that is only an arrow (the 12 files of the glyph inventory are the known offenders). -> T2 › same describe › "no production source renders a glyph icon (use <Icon name=…> + a text label)".
- B51. With a pods scope over the large-list threshold (tooLarge count 5000, limit 2000), `large-list-warning` contains `svg[data-icon="warning"][aria-hidden="true"]`, its text contains `Too many pods`, and it contains no glyph. -> T3 › "App icons (cs-ui-q1)" › "large-list warning: warning icon + text, no glyph".
- B52. With one of three namespaces failed (`-n web,jobs,api`, `jobs` Forbidden), `ns-failures` contains exactly one `svg[data-icon="error"][aria-hidden="true"]`, its text contains `jobs`, and it contains no glyph. -> T3 › same describe › "isolated namespace failures: error icon per failed namespace + text, no glyph".
- B53. When connected to `prod-eu-west`: `banner-pill` has a `context` icon and a `status-dot` icon and its text contains `prod-eu-west` and `connected`; `live-status` has a `status-dot` icon and text containing `Live`; the `footer` (statusbar) has a `status-dot` icon; `refresh-pods` has a `refresh` icon and its accessible name is exactly `Refresh`; the document text contains no glyph. -> T3 › same describe › "connected banner, live status line and statusbar use icons; the Refresh button is named by its text".

**Superseded assertions (design.md §Superseded tests)**

- B54. (S1) In the Inspector events list, the Warning event row contains `svg[data-icon="warning"][aria-hidden="true"]` and the text `Warning`; the Normal row contains the text `Normal` and **no** `svg[data-icon]`. Intent preserved: Warning is icon + text, never colour alone. -> S1 `InspectorView.events.test.tsx` (old assertion: `textContent` contains `⚠`).
- B55. (S2) In the pod spec, the hostPath volume (`inspector-volume-4`) contains `svg[data-icon="warning"]` and the text `hostPath /var/log (DirectoryOrCreate)`; `inspector-volume-0` has no `svg[data-icon]`. -> S2 `InspectorView.podSpec.test.tsx`.
- B56. (S3) The breadcrumb has exactly 2 `svg[aria-hidden="true"]` separators, each `data-icon="chevron-right"`, and the nav text does not contain `▸`. -> S3 `Breadcrumb.test.tsx` › "Breadcrumb" › "is a labelled nav with one button per level, in order, separated by ▸".

**Behaviours without a dedicated acceptance test (stated in design.md; verified by review/EVD)**

- B57. Every glyph in the design.md §Glyph inventory is replaced by the mapped icon, keeping every test id, role, `aria-label`, text and meaningful class. Surfaces **without** a dedicated icon assertion (covered only by B50 "no glyph" + the 1101 old tests staying green): `App.tsx` error-state heading (`warning`), `live-status` variants (`status-dot` / `error` / `pending`), `stale-tab` (App note; `warning`; the TabStrip `tab-stale` badge gets **no** icon, only its `bg-warn/15` contrast is checked, B20), `banner-pill` variants (`pending` auth-wait / connecting / reconnecting, `error` disconnected, `context` pinned), statusbar variants (`status-dot`); FilterBar ignored-from-paste note (`info`) and copy-as-kubectl status (`check` / `error`); `InspectorEvents` error (`warning`), `InspectorPodSpec` error (`warning`), `InspectorUsage` error (`warning`), `InspectorView` describe error + OOMKilled (`warning`) and Refresh/Refreshing... (`refresh`); `LogsView` previous/next match (`arrow-up` / `arrow-down`, icon-only, `aria-label` kept); `ResourceTable` error / filter error (`warning`); `TabStrip` tab close (`close`) and tab actions (`more`), both icon-only with `aria-label` kept; `CheatSheet` close (`close`, icon-only). No test.
- B58. `main.tsx` calls `applyTheme(DEFAULT_THEME_PREFERENCE)` exactly once, before `createRoot(...).render`, with no cleanup (app lifetime); nothing else in `main.tsx` changes. Verified by `tsc --noEmit` and review. No test (no test imports `main.tsx`).
- B59. The old accessible name "⟳ Refresh" becomes "Refresh" on the pods Refresh button and on the Inspector Refresh/Refreshing... button (better for screen readers). The pods button is pinned by B53; the Inspector button text is review-only. No dedicated test for the Inspector button.
- B60. The 1101 pre-existing tests that are not superseded stay green without edits (tasks.md: 1171 total = 67 new + 1104 old, 3 of the old are S1-S3). Gate: `just ui-check`. No dedicated test.
- B61. `✦` (Ask AI) and `🔒` (terminal gutter) are **not rendered** at `2027e5a`, so no icon is added for them; `ICON_NAMES` stays at 13 names. The first change that renders them adds `sparkle` / `lock` to `ICON_NAMES` under the same contract. No test (negative scope; guarded by B41, which pins the 13 names).
- B62. Typography stays: `·` `—` `…` `→` `≤` inside labels (tests assert e.g. `"Pods · namespaces: web, api, jobs"`), `⇄` in the static sidebar placeholder `Terminal ⇄ UI` (replaced by CS-16 nav), the ASCII `/` key hint in FilterBar, arrow key names `←→↑↓` in `lib/commands/keybindings.ts` rendered as text in `<kbd>`, CSS-only sort arrows (CS-06b-2b). Guarded by B49 (detector keeps typography).
- B63. Visual change that is expected: dark `faint` text (Age/Node cells, log timestamps, counts, freshness, palette hints) is brighter, closer to `muted` (design.md open question 4 accepted). EVD review only.
- B64. Under `auto` in the desktop app the window theme `"Dark"` in `crates/k8x-app/tauri.conf.json` very likely pins `prefers-color-scheme` to dark, so `auto` resolves dark until the Zone A follow-up (§9). In `pnpm dev` (browser) `auto` follows the OS. Verified in EVD only.

Test coverage check (67 new + S1-S3): T1 22 -> B1-B20 (B19 and B20 run twice each: 3 + 4 + 5 + 6 + 2 + 2 = 22); T2 3 -> B48-B50; T3 3 -> B51-B53; T4 11 -> B21-B31; T5 9 -> B32-B40; T6 17 -> B41-B45 (B42 is 13 runs: 1 + 13 + 1 + 1 + 1 = 17); T7 2 -> B46-B47; S1-S3 -> B54-B56. 22 + 3 + 3 + 11 + 9 + 17 + 2 = 67. B57-B64 are the review/EVD-only group.

## 4. Flows

Boot / theme resolution (R3):

1. Before JS runs `<html>` has no `data-theme`, so `@theme` (k8x-dark) applies: dark, same as the window theme, no light flash.
2. `main.tsx` calls `applyTheme("auto")` before `createRoot(...).render`.
3. `systemColorSchemeQuery()` returns the `(prefers-color-scheme: light)` query, or `null` (no `matchMedia`).
4. `resolveTheme("auto", query?.matches ?? null)` gives `k8x-light` only if the query matches; otherwise `k8x-dark`. The result is written to `<html data-theme>`.
5. A `change` event on the query re-resolves and rewrites the attribute without a reload (B27).
6. Alternative: explicit preference (CS-07 later) writes the attribute once and subscribes to nothing (B28). Cleanup keeps the attribute (B27).

Select and copy: the user drag-selects a pod name, error message or event message in a view => text is selected (B1-B3) with the themed selection colour (B13) => the user copies it (browser copy; no new code). Dragging across a tab strip, button, nav rail or table header selects nothing (B2). Secret values are masked in the rendered text itself, so a selection copies the mask; the audited `reveal` stays the only path to a real Secret value (ui-shell §9.4; design.md R1).

Reduced motion: OS "reduce motion" on => `animation: none`, transitions limited to colour/opacity/box-shadow properties, `scroll-behavior: auto` (B4-B7). Hover still changes colour, the focus ring still appears, the logs skeleton stays as a static block, nothing moves.

Icon replacement: each surface keeps its text label; the icon is a sibling `svg` (`aria-hidden`, `currentColor`) coloured by the caller's `text-*` token class; icon-only controls keep their `aria-label` (B57). Cancel / retry / reconnect flows are untouched.

## 5. States & data

| State | Trigger | What the user sees | IPC error |
|---|---|---|---|
| theme: auto, system prefers light | `matchMedia` query matches | `<html data-theme="k8x-light">`, every `--color-*` takes its light value, `color-scheme: light` | none |
| theme: auto, system prefers dark | query does not match | `<html data-theme="k8x-dark">` | none |
| theme: auto, system flips | query `change` event | attribute rewritten live, no reload | none |
| theme: auto, preference unknown | no `matchMedia` or `matches` unreadable | `k8x-dark` | none |
| theme: explicit (CS-07 later) | `applyTheme("k8x-light" \| "k8x-dark")` | that theme; no listener | none |
| theme: before JS | page load | dark from `@theme` | none |
| theme: desktop app under `auto` | window theme `"Dark"` pins the WebView | dark until the Zone A follow-up (B64) | none |
| reduced motion | `prefers-reduced-motion: reduce` | no keyframes, colour/opacity/box-shadow transitions kept, static skeleton | none |
| selection | drag-select content text | accent 35% selection, `fg` text; chrome not selectable | none |
| keyboard focus | `:focus-visible` | 2px accent outline (utilities with their own ring still win) | none |
| scrollbar | any overflow container | token-coloured thumb, transparent track | none |
| icon states | status/warning/separator surfaces | icon + text label, icon never the only carrier of meaning | unchanged |
| loading / empty / error / disconnected / permission denied / long data | unchanged by this change | as before; only the glyph in headings and notes becomes an icon | unchanged |

## 6. Errors & messages

This change adds **no user-facing string and no error mapping**. Exact strings that stay (from tests/design.md only): `Too many pods` (large-list warning, B51), `Refresh` (accessible name, B53), `Warning` / `Normal` (event types, B54), `hostPath /var/log (DirectoryOrCreate)` (B55), `connected` / `Live` / `prod-eu-west` (B53), `CrashLoopBackOff` (B46), `the API server rejected the selector` (B47). Accessible names lose the glyph ("⟳ Refresh" -> "Refresh", B59). `IpcError` kinds are not re-mapped. Any other wording is "not specified by the frozen contract" and unchanged from `2027e5a`.

## 7. Security & privacy notes

- **Icons:** static JSX in one file; `name` is a closed union; no string-to-SVG, no `dangerouslySetInnerHTML` (ESLint + B45), no `href` / `url()` / `<use>` / remote references (B42), no dependency. CSP needs no change (inline SVG through React DOM, no `style` attribute, no URL, no inline `<style>`).
- **Masking:** selectable text does not expose masked values: masking is in the rendered text and `user-select` was never a masking control (grep at `2027e5a`). Secret values are copied only through the audited `reveal`; copy of selection is a user action on already-rendered text; no new clipboard code.
- **Theme value:** `isThemePreference` is the closed guard for the untrusted settings value CS-07 will read (B22); `data-theme` is only ever set to a member of `THEME_NAMES`. No logging, no `console.*`, no I/O in `theme.ts`.
- **CSS:** no remote `url()`; colours only from tokens (B18).
- **Zone:** C only; `security-reviewer` not required (design.md); Claude review checks the mini threat model.

## 8. Out of scope

- Type-scale tokens and right-aligned numeric columns (ui-quality §5 last line, checklist #8) -> follow-up `cs-ui-q2` (design.md open question 1). This change only adds `tabular-nums` (B17).
- Theme persistence, setting `workbench.theme`, a palette command or UI to switch theme -> CS-07 (open question 2: no `workbench.setTheme` before CS-07).
- User themes (`themes/*.json`), OKLCH -> CS-07 theme engine; high-contrast theme -> P4.
- Icons `sparkle` / `lock` for the Ask AI sparkle and the terminal lock overlay (not rendered at `2027e5a`; added by the first change that renders them).
- Editing `crates/k8x-app/tauri.conf.json` (Zone A follow-up for Claude), any Rust, IPC, `bindings.ts`, `api.ts`, `ui/index.html`, dependencies, icon libraries, SVG files, `style` attributes on icons, `console.*`.
- Changing any existing text, test id, role or `aria-label` beyond removing the glyph (tasks.md FORBIDDEN).
- Border contrast: `border` / `border2` are decorative and outside the 3:1 set (open question 5).

## 9. Spec conflicts / open questions

**Blocking: none.** Everything below is RESOLVED (accepted by Claude as planner) or an informational note.

Resolved rulings (design.md; binding): R1 (selectable content, chrome-only `user-select` in `@layer base`), R2 (reduced motion keeps colour/opacity feedback), R3 (theme mechanism: `data-theme` on `<html>`, resolved value only, default `auto`), R4 (token contrast policy and the exclusion of `border`/`border2`), R5 (themed browser surfaces), R6 (one `<Icon>` component, JSX only).

Open-question defaults 1-5 (accepted by Claude):
1. Type-scale tokens and numeric right-align -> follow-up `cs-ui-q2`.
2. No theme command or switch UI before CS-07; devtools attribute for light screenshots.
3. `tauri.conf.json` window `"theme": "Dark"` is a Claude Zone A follow-up; until then desktop `auto` may resolve dark.
4. `--color-faint` is raised to >= 4.5:1 in both themes (visible change, B19, B63); if more hierarchy is wanted, raise `muted`/`fg` instead of lowering `faint`.
5. Borders are decorative and not in the 3:1 set.

Superseded tests (explicit, justified; DECISIONS #36 removes the glyphs they asserted):

| # | File | Old assertion | New assertion | B |
|---|---|---|---|---|
| S1 | `InspectorView.events.test.tsx:156,160` | Warning row text contains `⚠`; Normal row does not | Warning row contains `svg[data-icon="warning"][aria-hidden="true"]`; Normal row has no `svg[data-icon]` | B54 |
| S2 | `InspectorView.podSpec.test.tsx:173,175` | hostPath volume contains `⚠`; volume-0 does not | hostPath volume contains `svg[data-icon="warning"]`; volume-0 has no `svg[data-icon]` | B55 |
| S3 | `Breadcrumb.test.tsx:37-39` | 2 `[aria-hidden]` separators with text `▸` | 2 `svg[aria-hidden]` separators with `data-icon="chevron-right"`; nav text has no `▸` | B56 |

Intent preserved in all three: status/flag is icon + text (D3), separators are decorative.

Spec-review notes (qwen spec-review MINORs, accepted):
- (a) The cs-16b spec text still names `▸` as the breadcrumb separator. It is superseded by DECISIONS #36 and S3; Claude adds a spec note at merge. Not a designer action.
- (b) The warn/15 tint (TabStrip `tab-stale` renders `bg-warn/15`) was added by the ruling in `4d619a2` to the test's `TINTS` (B20). The design.md R4 table lists only `warn` 0.10, `err` 0.10, `accent` 0.10, `info` 0.15, so the test is authoritative for warn 0.15; design.md reads as incomplete, not as a conflict.
- (c) The component file count is 12 (corrected in `4d619a2`), matching the 12 files of the glyph inventory and tasks.md.

Informational notes (non-blocking):
- The reference light palette in design.md R4 (e.g. `bg #ffffff`, `fg #1f2328`, `accent #0a58c2`, worst text pair 5.14:1) is a reference only: "implementer may tune, the tests decide". Dark `faint` reference is `#808898`.
- Tint composites are sRGB alpha-over (`blendOver`) while Tailwind mixes in oklab; at <= 15% the difference is below the margin; real screenshots and axe confirm (EVD-1, deferred).
- `::-webkit-scrollbar-*` is for WebKit (macOS WKWebView, Linux WebKitGTK); Chromium/WebView2 ignores it once `scrollbar-color` is set (R5).
- The exact SVG drawings, stroke widths and per-icon geometry are not specified by the frozen contract (tests pin only the attributes of B42 and that drawings differ).
- Exact selector order, `::-webkit-scrollbar` width/height and radius values are not specified by the frozen contract.

Evidence: automatic gate logs are the merge evidence now (EVD-cs-ui-q1-2: real logs of `just ui-check` and `BASE_REF=2027e5a just guard`; `just check` not required because no Rust file is touched). GUI evidence EVD-cs-ui-q1-1 is `deferred (pre-demo)` (DECISIONS #32): screenshots of pods view + Inspector + palette in k8x-dark and k8x-light, 200% zoom, select and copy a pod name / event message, reduced-motion on, scrollbar/selection/focus ring themed in both themes, axe without contrast errors.
