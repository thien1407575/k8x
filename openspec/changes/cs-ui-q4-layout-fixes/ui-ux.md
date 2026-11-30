# cs-ui-q4-layout-fixes — UI/UX

> Visual source: `docs/vi/design/mockups/design-refresh-v1.html` (direction unchanged). Rules: `docs/vi/design/ui-quality.md`.
> This file lists only what differs from the current build. Fake names only. Measured at 1280x800 unless stated.

## 1. Title bar

```
[k8x] [prod-eu-west] checkout > deployments > payments-reconc…          [+win] [term] [gear] [ctx v] [Mark as safe] [Namespace · All namespaces v]
 left cell (cols 1-2, clips)                                              right cell (col 3, never wraps)
```

- Left cell spans the `auto` and `1fr` columns (`col-end-3`), `min-w-0 overflow-hidden`. Only the breadcrumb shrinks; crumbs end with an ellipsis and carry `title` = full text.
- Right cell `whitespace-nowrap`; each control `shrink-0`. Context select `max-w-48`.
- Cluster-scoped list: trigger text `Namespace · n/a · cluster-scoped`; the reason is `sr-only` plus the trigger `title`.
- Status pill: `[context icon] [ENV] v1.xx • connected`; the context name inside the pill is `sr-only` (hidden visually, still in the accessibility tree).
- At 1024x700 the breadcrumb loses width first, then the select; no control wraps.

## 2. Namespace menu

- Panel `right-0 top-full`, `w-72`, `max-w-[calc(100vw-1rem)]`; opens leftwards. No horizontal body scroll.

## 3. Lists

```
Pods  128   • Live · updated 3s ago
[filter............................................] [Refresh] [Columns]     <- one aligned row when the frame is narrow
---------------------------------------------------------------------------
Name                     Namespace         Status     ...                  <- Name first in every list
```

- Frame is `min-w-0` and a size container; filter group `w-full`, inline at `@3xl` (48rem).
- Scroll area `min-w-0 overflow-auto`, sticky header; table `w-max` (content-sized).
- Body rows 30px; the action cell has no vertical padding. Namespace cells `whitespace-nowrap` with `title`.
- Empty value: `—`. Unavailable metric: `—` with `title` = reason and an `sr-only` copy. Nodes headers: `CPU`, `MEM`.

## 4. Inspector

- Overview: `Created  3d ago` (title = instant); conditions `Since` the same; container state `Running since 3d ago` (title = instant); container line `api  • Ready` or `Not ready` with the existing tone.
- YAML tab: section title `YAML`.
- Topology: svg cropped to the drawn nodes (viewBox starts at the first node minus 24px padding).

## 5. Scrollbars and sidebar

- `scrollbar-width: thin`, themed `scrollbar-color`, arrow buttons hidden. Thumb contrast unchanged (>= 3:1, `index.css.test.ts`).
- Sidebar dot 8px (`size-2`), group token unchanged. Custom-resource group row `min-h-6.5`, label wraps (`break-words`), `title` kept.
- Status chip count: no opacity class; same colour as the chip text.

## 6. Accessibility checklist (reviewer)

- Text moved to `sr-only` / `title` (scope reason, metric reason, Created instant) is still exposed to assistive technology.
- Focus ring, 24px hit targets (`min-h-hit`), reduced-motion block and AA contrast on both themes are unchanged.
- Status is never colour alone; the Inspector `Ready` / `Not ready` keeps text.
