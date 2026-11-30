# cs-ui-q4-layout-fixes — Design

- Zone: **C** (`ui/src/**` and this change folder). No A/B file is touched; no Rust, no `bindings.ts`, no `package.json`.
- Implementer: Claude Sonnet (UI lane), one slice per worker, in the order of `tasks.md`. Cheap model acceptable for q4-1 and q4-8.
- New dependencies: NONE.
- Mockup: `docs/vi/design/mockups/design-refresh-v1.html` (direction unchanged). cs-ui-q3 rulings B1-B8 and `g2-review.md` stay binding.

## Context

Layout and behaviour fixes found by the 2026-11-30 live audit; root causes and the dropped (already fixed) items are in `proposal.md`. jsdom applies no stylesheet, so the planner-owned red tests assert class tokens, parsed CSS text (`?raw` + `testing/cssRules.ts`) and rendered text. Live behaviour (real widths, real scrollbars) is covered by the evidence plan, not by jsdom.

Existing tests that constrain the design and must stay green and unedited: `NamespaceScope.test.tsx` (reason text and test id), `index.css.test.ts` (scrollbar-color, thumb contrast), `App.stickyns.test.tsx`, `ClusterNameOnce.test.tsx`, `App.icons.test.tsx:139-142` (pill icon and name in `textContent`), `inspect.test.ts` (`stateText`), `ListFrame.cs44.test.tsx` (`min-h-8` bulk slot), `RowMenu.hit.test.tsx` (`opacity-60`), `PodsTable.labels.test.tsx` / `labels.test.ts` (`<none>` in the Labels column), `layout.test.ts:84` (full-width topology).

## Per-defect design

### D1 Top bar (q4-3 components, q4-4 `App.tsx`)

- Grid: the left cell becomes `col-start-1 col-end-3 min-w-0 overflow-hidden` so it uses the `1fr` column; the right cell stays `col-start-3 col-end-4` and gains `whitespace-nowrap`. The breadcrumb (`min-w-0`, truncating crumbs) is the only element allowed to shrink; the banner chip keeps `shrink-0`.
- `Mark as safe` and the scope trigger: `whitespace-nowrap shrink-0`. The scope control wrapper: `shrink-0`.
- Disabled scope control: the reason sentence stays in the DOM and in the trigger `title` (existing test) but is `sr-only`; the visible text is only `Namespace · n/a · cluster-scoped`.
- Breadcrumb crumbs: `title` equal to the crumb text; `aria-label` and text unchanged.
- Context select: bounded (`max-w-48`, in `ContextPicker.tsx`, slice q4-4 because its red test is in `App.q4.titlebar.test.tsx`) so a long context name cannot push the buttons.
- Context name once: in the status pill `banner-pill` the name text becomes `sr-only` (the context icon, environment chip, version and `connected` / `Reconnecting… (retry n)` state stay). `App.icons.test.tsx:139-142` pins the `context` icon and `banner.textContent` containing the name, and `role="status"` keeps announcing it, so the name is hidden visually, not removed. See OQ-1.

### D2 Namespace popover (q4-3)

Panel `absolute right-0 top-full ... max-w-[calc(100vw-1rem)]` instead of `left-0`; the control sits in the right-aligned cell so the panel grows leftwards. No `overflow-x: hidden` on body or app root (that would hide the symptom and clip the panel).

### D3 Namespace scope reset (q4-2, `App.tsx` only) — OQ-2

Add an App-level last-known scope per bound cluster: a ref `lastNamespacedScope: { clusterId; namespace } | null`, written whenever `stickyNamespace(...)` returns non-null, cleared when the bound cluster changes. `currentNamespace` becomes `stickyNamespace(...) ?? lastNamespacedScope(clusterId) ?? pinned?.defaultNamespace ?? ""`. `stickyNamespace`, `shellStore` and `ShellState` are frozen and untouched. `All` (`*`) is a valid remembered value. With no namespaced list ever opened the default still applies (green guard in `App.q4.nsReset.test.tsx`). Retargeting the scope while a cluster-scoped tab is focused stays disabled (CS-43), so the ref only changes through a namespaced tab.

### D4 / D5 List layout (q4-5, then q4-6)

- `ListFrame` root: `min-w-0 @container`; header filter/controls group: `w-full min-w-0 @3xl:ml-auto @3xl:w-auto` (one aligned full-width row by default, inline with the title only when the frame itself is at least 48rem wide; Tailwind 4 container queries, no new dependency). The filter wrapper keeps `min-w-56 max-w-xl flex-1`.
- Scroll wrappers (`pods-grid`, `resource-grid`): add `min-w-0`; tables: `w-max` instead of `w-full`. A wide table scrolls inside its own wrapper; a narrow one is content-sized (Namespaces Name no longer 605px). Header stays sticky.
- Column order: generic table renders Namespace right after the server column named `Name` (the first server column when none is named `Name`), as Pods does. The Namespace column keeps its sort button and test ids; sort indices (`resource-colsort-<i>`, `-1` for Namespace) do not change. Checked: no existing test pins Namespace first (`ResourceTable.usage`, `App.tableWiring` only use server-column indices); the worker still runs the full suite.
- `@container` gives the frame inline-size containment, so its intrinsic width is 0: an ancestor that sizes `ListFrame` by its content would collapse it. The q4-5 worker confirms every `ListFrame` parent gives it a width (flex-1 or block) and records the check.
- Namespace cells (both tables): `whitespace-nowrap` and `title` = full text.
- Row height: both tables already set 30px inline; the Pods action cell becomes `py-0` (24px button inside the 30px row). Live row heights are verified by EVD-cs-ui-q4-1.
- q4-6: `displayCell` maps trimmed, case-insensitive `<none>` and `<unset>` to `EMPTY_GLYPH` (display only: `cellText` / `NONE_TEXT` stay kubectl-style for sort/filter; verified by grep that `displayCell` is called only from `ResourceTable.tsx`, so the Pods Labels column and `PodsTable.labels.test.tsx` are unaffected). The generic table renders an unavailable metric as `EMPTY_GLYPH` with the reason in `title` and an `sr-only` copy of the reason (no parenthesised sentence). Nodes headers read `CPU` / `MEM`; the title keeps `source: metrics-server` (q4-4, `App.tsx`).

### D6 Inspector (q4-7)

- Relative time: reuse `ageText` (`lib/inspect/events`): `Created` shows `3d ago` with the RFC 3339 instant in `title`; condition `Since` the same; the running container's `Running since <instant>` becomes `Running since 3d ago` with the instant in `title`. Measured at base: two raw instants in the Pod Overview, `Created` and that container line. `stateText` (`lib/inspect/inspect.ts`) is pinned by `inspect.test.ts`, so the formatting happens in `InspectorView` and `stateText` stays untouched. The parentheses form in `ObjectBody.createdText` goes away. `ObjectBody` and `ConditionsTable` get the same treatment but have no red test (the Pod inspector does not render them); they are reviewed and shown in EVD-cs-ui-q4-1.
- Container readiness: `Ready` / `Not ready` (text, with the existing tone); never `Ready true`.
- YAML tab: section title `YAML` (was `Raw JSON`) in `InspectorView.tsx` and `object/ObjectBody.tsx`. Label only. The loader, the masking and every redaction path are untouched (the redaction gap is out of scope).
- Topology: `TopologyGraph` crops the svg to the drawn nodes: viewBox starts at `min(node.x) - PAD`, width = content width + `2*PAD`, height as today; `layoutTopology` and its tests are unchanged. A lone root is one node wide; a graph that uses all five layers keeps the full width.

### D7 / D8 Scrollbars, sidebar, dark theme (q4-1, q4-8) — OQ-4, OQ-6

- `index.css`: `scrollbar-width: thin` beside the existing themed `scrollbar-color`; `::-webkit-scrollbar-button { display: none; width: 0; height: 0 }`.
- Sidebar: item dot `size-2`; group row `min-h-6.5` (not `h-6.5`) and the group label `break-words` instead of `truncate` (title kept), so custom-resource group names wrap.
- `PodsStatusChips`: count span without `opacity-70`; the colour stays `text-muted`/`text-fg` from the chip (both pass AA, `index.css.test.ts`).

## Open questions (recommended option is assumed above)

- **OQ-1 One context name.** Options: (a) make the name in the status pill `sr-only` and keep the banner button plus the select [recommended: smallest, keeps the CS-27 `Change cluster` button, the CS-05 select, the pill icon and `textContent` pinned by `App.icons.test.tsx`]; (b) drop the banner chip text and let the select be the only display (breaks `ClusterNameOnce.test.tsx` and the CS-27 button, needs a ruling); (c) keep all. Option (a) leaves a lone context icon in the pill; if that reads badly in EVD-cs-ui-q4-1 the follow-up is to drop the icon, which needs an `integrity-ack` edit of `App.icons.test.tsx`. Measured at base: 2 text nodes (`cluster-banner`, `banner-pill`); the live "4" includes the select value and a surface jsdom does not render as text, so the q4-4 worker also lists every occurrence in the live app in `evidence/` and escalates if one remains.
- **OQ-2 Scope reset fix.** (a) App-level last-known scope [recommended: one file, no frozen interface touched]; (b) `replacePreview` refuses to replace a namespaced preview with a cluster-scoped one (changes CS-26-4 rule 3, which `App.stickyns.test.tsx` documents); (c) open cluster-scoped kinds in a new tab (more tabs). The fallback is per cluster id and is cleared on a cluster change.
- **OQ-3 Title-bar layout.** (a) Span the left cell over the `1fr` column and clip [recommended]; (b) rebuild the title bar as one flex row (larger diff, breaks the DOM-order trick that puts the banner after `main`). Priority when space runs out: breadcrumb truncates first, then the context select; buttons never wrap.
- **OQ-4 Scrollbar arrows.** `scrollbar-width: thin` plus a hidden webkit button is the minimum that keeps `index.css.test.ts` green, but WebView2 behaviour is not certain. EVD-cs-ui-q4-3 (live check) decides. If arrows remain, the next option is to drop `scrollbar-color` and keep only the `::-webkit-scrollbar*` rules, which needs an `integrity-ack` edit of `index.css.test.ts:195`; the worker escalates instead of editing.
- **OQ-5 Row height.** Keep the density rule (compact 30 / comfortable 38, `PodsTable.rowHeight`) and make content not exceed the row [recommended]; or fix rows at one height and drop density for the generic table (changes CS-06 D1).
- **OQ-6 Dark storage dot.** Token values are proven fine (green guard). q4-8 makes dots 8px; if the dot is still not visible in the live dark theme the cause is elsewhere (for example a `workbench.groupColors` override or the active-row background) and becomes a follow-up, not a token change in this change.

## Frozen interfaces (do not change)

`stickyNamespace`, `shellStore` actions and `ShellState`, `layoutTopology` signature and numbers, `EMPTY_GLYPH`, `NO_VALUE`, `NONE_TEXT`, every test id and aria-label in the tests above, the `ListFrame` and `NamespaceScope` props.

## Evidence plan (mandatory, `docs/agent/04-evidence.md`; deferred until the first demo, DECISIONS #32)

- EVD-cs-ui-q4-1: before/after screenshots at 1280x800, both themes: title bar with a long breadcrumb; namespace popover open (no horizontal scroll); Pods with the Inspector open; Namespaces and Nodes lists; Inspector Overview, YAML and Topology tabs. Capture method: manual on the demo fixture (fake names only).
- EVD-cs-ui-q4-2: `evidence/EVD-cs-ui-q4-layout-fixes-2.txt`, the `vitest` logs per slice (red before, green after) and the final `just ui-check` / `just guard`.
- EVD-cs-ui-q4-3: live WebView2 check that scrollbars show no arrow buttons and that the context name appears once; records the OQ-1 and OQ-4 outcomes.

## Security acceptance

Zone C UI only. No data path, no redaction path, no command, no IPC change. Names shown in the UI stay cluster data rendered as text nodes only. The `Raw JSON` -> `YAML` change is a label; the manifest and its masking are not touched.
