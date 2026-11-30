# cs-ui-q3-design-refresh — Feature description

> Author: spec owner (the approved mockup `docs/vi/design/mockups/design-refresh-v1.html` is the design source).
> Grounded in `proposal.md`, `design.md`, `tasks.md`, `specs/ui-refresh/spec.md` and the committed red tests.
> Behaviour not described here is out of scope.

## 1. Summary

A visual refresh of the existing screens. No feature is added or removed and no behaviour changes. The user sees a
calmer interface: colour is kept for problems, each fact is shown once, columns line up, and controls have fewer
borders.

## 2. Actors and entry points

- **App user** on the resource lists (Pods and every generic kind), the sidebar, the top bar context picker and the
  Inspector, in both `k8x-dark` and `k8x-light`.
- **Keyboard and screen-reader user**: every control stays reachable, named and visible on focus.

## 3. Behaviour

F1. Healthy status (for example Running, Completed, Bound, Active) is default-coloured text with a status dot. Only
    warning and error states carry colour. Status is never colour alone.
F2. A pod with more than 2 restarts shows the restart count in the error colour. Error rows have no background tint.
F3. Table headers and cells share one horizontal padding. Restarts and Age are right-aligned in header and cells.
    A sortable header label starts at the same x as its cells.
F4. Icon buttons in dense surfaces are borderless with a hover fill. The row menu and the Logs action are dimmed at
    rest (60 % opacity) and fully visible on row hover, row selection and keyboard focus. They are never hidden and
    never removed from the tab order.
F5. The Pods header shows title, count and live state. A single-namespace scope is not repeated as a header line. A
    multi-namespace subset is still listed. Status chips sit on their own row under the header.
F6. The live state is neutral text with a dot and keeps `updated Ns ago`. Reconnecting, stale and error states keep
    their tone.
F7. The idle bulk-action slot keeps its reserved height. Its hint is available to screen readers only.
F8. The context picker stays a native select, without border or fill at rest. The Helm row in the sidebar sits on
    the same grid as the group headers.
F9. The Inspector resource name wraps and is not truncated. The state chip and the namespace are plain text. The
    container blocks are separated by a divider line, not drawn as nested cards.
F10. Resource names, images, IDs and numbers use the regular-weight mono font. Mono text is not bold.
F11. Colour tokens and font stacks change as listed in `design.md`. Token names do not change.

## 4. Out of scope

Rust, IPC, `bindings.ts`, dependencies, new icons, theme persistence, window chrome. Layout defects found in the live
audit of 2026-11-30 (top-bar overlap and wrapping, popover overflow, namespace scope reset, table widths, Inspector
timestamps and tab content) belong to a follow-up change.

## 5. Acceptance

The 14 planner-owned test files listed in `tasks.md` are green, every existing test is green and unedited, and
`just ui-check` and `just guard` pass.
