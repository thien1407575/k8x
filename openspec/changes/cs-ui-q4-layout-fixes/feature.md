# cs-ui-q4-layout-fixes — Feature description

> Author: planner (Claude, architect role), from the 2026-11-30 live audit; for the design gate.
> Grounded in `proposal.md`, `design.md`, `tasks.md`, `specs/ui-layout/spec.md` and the committed red tests.
> Behaviour not described here is out of scope. No new feature: this change repairs layout and one behaviour bug.

## 1. Summary

At a normal window size (1280x800) the title bar no longer overlaps or wraps, the namespace menu stays inside the window, the namespace you picked is kept while you look at Nodes or Namespaces, lists fit their space and look alike, and the Inspector shows readable times and wording.

## 2. Actors and entry points

- **App user** in the title bar, the namespace scope control, the resource lists (Pods and every generic kind, including Nodes, Namespaces, PVC), the Inspector (Overview, YAML, Topology) and the sidebar, in `k8x-dark` and `k8x-light`.
- **Keyboard and screen-reader user**: nothing is removed from the accessibility tree; text that leaves the screen stays in `title` or `sr-only`.

## 3. Behaviour

F1. The title bar never overlaps: a long breadcrumb shortens (crumbs end with an ellipsis and show the full text on hover) before it can touch the buttons or the context select. The new-window, terminal and settings buttons, `Mark as safe` and the namespace button always stay on one line.
F2. The context name is shown once in the title bar area (the banner button). The status pill shows the environment, the version and the connection state; its copy of the name is hidden visually but still announced by screen readers.
F3. On a cluster-scoped list (Nodes, Namespaces) the namespace button reads `Namespace · n/a · cluster-scoped`. The explanatory sentence is not on screen; it is the tooltip and is announced to screen readers.
F4. The namespace menu opens leftwards from its button and always fits inside the window. The page never scrolls sideways because of it.
F5. If you scope a namespaced list to All namespaces (or to one namespace) and then open Nodes, Namespaces or any other cluster-scoped list, the next namespaced list you open uses the same scope, not the context default. Before any namespaced list was opened the context default still applies.
F6. A list is as wide as its frame: a wide table scrolls inside its own area with a sticky header instead of being cut off; a table with few columns is as wide as its content. With the Inspector open the filter box and the buttons sit on one aligned row under the title.
F7. Generic lists put Name before Namespace, like Pods. Namespace values never wrap and show the full text on hover. Pod and generic rows have the same height; the row actions do not make a row taller.
F8. Empty values show one dash (the empty glyph), not `<none>` or `<unset>`. An unavailable metric shows the dash; the reason (for example `metrics-server not available`) is the tooltip and is announced to screen readers. Node usage columns are headed `CPU` and `MEM`; the tooltip names the source.
F9. In the Inspector, times read as an age (`3d ago`) with the exact instant on hover; a container reads `Ready` or `Not ready`; the YAML tab's section is titled `YAML`.
F10. The Topology tab fits its content: a lone object does not leave a blank canvas with a scrollbar.
F11. Scrollbars are thin and have no arrow buttons, in both themes.
F12. Sidebar group dots are slightly larger (8px) and keep their group colour; long custom-resource group names wrap instead of being cut. Status chip counts are shown at full strength in the dark theme.

## 4. Not in scope

- Secret redaction in the YAML tab (separate Zone A/B change; maintainer decision pending).
- New settings, commands, shortcuts or icons.

## 5. Error and edge behaviour

- Narrow window (1024x700): the breadcrumb shortens further, the context select shortens, the buttons keep their size; nothing wraps.
- Context with a very long name: banner and select truncate with a tooltip.
- Cluster change: the remembered namespace scope belongs to the cluster; switching cluster discards it.
- Unknown or failing metrics: dash plus reason, never an empty cell and never a sentence in the cell.
