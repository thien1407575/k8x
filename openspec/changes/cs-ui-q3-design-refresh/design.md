# cs-ui-q3-design-refresh — Design

- Zone: **C** (all files under `ui/src/**` and docs). No A/B file is touched.
- Implementer: Claude Sonnet (UI lane), one slice per worker, in order. Cheap model acceptable for q3-1, q3-5, q3-7.
- New dependencies: NONE.
- Mockup: `docs/vi/design/mockups/design-refresh-v1.html`.

## Context

Visual refresh of existing components; no behaviour change. Class-token level edits, verified by planner-owned red tests (jsdom applies no stylesheet, so tests assert class tokens and parsed CSS text through `?raw`).

## Token deltas (q3-1; names unchanged)

Dark: bg `#0f1114`, bg2 `#14171b`, panel `#1a1e23`, panel2 `#20252b`, border `#22272e`, border2 `#343b45`, fg `#e3e6ea`, muted `#a0a8b3`, faint `#858d99`, accent `#5b97ff`, ok `#3fb950`, warn `#d6a02a`, err `#ff6a5f`.
Light: bg `#ffffff`, bg2 `#f5f6f8`, panel `#eceef1`, panel2 `#e6e9ed`, border `#dfe3e8`, border2 `#c3c9d1`, fg `#1c2126`, muted `#4f5862`, faint `#5d6670`; accent/ok/warn/err unchanged.
Derived (planner ruling): light `--color-group-network` `#1a7a3a` -> `#17702f` (4.43:1 on the new light panel2 fails AA; `#17702f` passes, `kindColors.css.test.ts`).
Unchanged: other group colours, info/prod/ai, type scale, `--spacing-hit`.
Fonts: body stack gains `"Segoe UI Variable Text"` first; mono stack gains `"Cascadia Mono"` (kept next to `"Cascadia Code"`).
`tr.err > td` rule is deleted; PodsTable keeps the literal class `err`.

## Frozen / added interfaces

Existing frozen (do not change): `ICON_BUTTON_BASE`, `ICON_BUTTON_ACTIVE`, `ICON_BUTTON_INACTIVE`, `EMPTY_GLYPH`, `NO_VALUE`, every test id and aria-label.

Added (stub committed with the q3-3 red commit):

```ts
// ui/src/components/icons/IconButton.tsx
export type IconButtonProps = { /* ...existing... */ variant?: "boxed" | "ghost" };
export const ICON_BUTTON_GHOST: string; // ghost token set (see IconButton.ghost.test.tsx)
```

The stub aliases `ICON_BUTTON_GHOST = ICON_BUTTON_BASE` and ignores `variant`, so the red test fails on content, not on compile. Implementer replaces the constant and wires `variant="ghost"`.

## Per-slice design

- **q3-2 tone/grid**: `TONE_CLASS` (PodsTable) and `TONE_VIEW` (ResourceTable): only `warn` and `err` carry colour; healthy/neutral map to default text. The status dot (svg) and text stay. Restarts cell red iff `restarts > 2`, keeps `text-right`. Restarts and Age `th` get `text-right`. `th` and `td` share one `px-*`; the sort button drops its net inset (`-mx-*` compensation).
- **q3-3 ghost**: no border, no `bg-panel` at rest; `hover:bg-panel`; `min-h-hit min-w-hit`. Row menu and Logs trigger become visible via `group-hover:`, `group-focus-within:`, `group-aria-selected:` and `focus-visible:` variants (rows carry `aria-selected` when interactive). Never `opacity-0`, never `tabindex=-1` (cs-45).
- **q3-4 header**: `scopeLabel` rendered only in subset mode (`kind: "namespaces"`); Live switches to `text-muted` + dot (warn/err/info states keep tone); `PodsStatusChips` uses tokens only and moves from the `filter` slot to the EXISTING `toolbar` slot of `ListFrame` (rendered after `</header>`, before the bulk slot; unused by the Pods call site, so no new `ListFrame` prop and no interface change); `BulkSlot` hint gets `sr-only`.
- **q3-5**: `ContextPicker` stays `<select>`; classes drop `border border-border bg-panel`, add `hover:bg-panel focus-visible:ring-2 focus-visible:ring-accent min-h-hit`. Sidebar Helm row: same `pl-*` and `gap-*` as a group header, no `border-l-*`; active state is `bg-panel2`.
- **q3-6**: Inspector `h2`: `break-all` (or equivalent), no `truncate`, `title` kept. State chip keeps text and tone, drops `border`/`rounded`/`px`. Namespace chip becomes plain muted text. Container `<section>`: no `border`, `rounded`, `bg-panel*`; separated by `border-t` divider.
- **q3-8 weight**: remove `font-medium|font-semibold|font-bold` from every element that also has `mono` (11 sites, see proposal); heading size and `text-fg` stay. `LogsView` level tag exempt.
- **q3-7**: replace `"—"` literals in `App.tsx` and `components/**/*.tsx` with `EMPTY_GLYPH`; `NO_VALUE = EMPTY_GLYPH`. Lib formatters outside `usage.ts` stay out of scope.

## Mini threat model (Zone C)

No new input, no network, no IPC, no `dangerouslySetInnerHTML`. Risk is limited to a11y regression: a hidden row action (mitigated: never `opacity-0`, always tabbable, `group-focus-within`), colour-only status (mitigated: dot + text asserted), low contrast (mitigated: AA tests on both themes). Data displayed stays sanitised through the existing `displayText` paths; no change to them.

## Evidence plan

- EVD-cs-ui-q3-1: before/after screenshots of pods view, Inspector and context picker in k8x-dark and k8x-light. `deferred (pre-demo)` per DECISIONS #32.
- EVD-cs-ui-q3-2: real logs of `just ui-check` and `just guard`.
