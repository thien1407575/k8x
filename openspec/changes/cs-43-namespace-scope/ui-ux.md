# CS-43 — UI/UX

Mockup: `docs/vi/design/mockups/phase4-v1.html` (v1 covers this CS; no new mockup). The top "Mockup controls" bar and the Notes drawer are chrome, not product. Per-namespace counts and fixture names in the mockup are illustrative only.

## States to look at
| Mockup state | What to see |
|---|---|
| Inspector = none, kind Deployments, click title-bar **Namespace** | popover: filter box, `All namespaces` (selected check), separator, `Namespaces` label, one row per namespace. Ignore the right-hand counts. |
| Same, type in the filter | rows narrow in place; `All namespaces` always stays. |
| Kind = Nodes (cluster-scoped) | trigger reads `Namespace · n/a · cluster-scoped`, `aria-disabled`, tooltip = reason; popover does not open. |
| Inspector = Node | same disabled state. |
| Scope = `*` on a namespaced kind | list header scope `all namespaces`, Namespace column shown; empty state `No <kind> in <scope>` with `Show all namespaces`. |
| Tab strip | cluster-scoped tab label is the kind only. |

## Trigger
- Text button: small label `Namespace`, value in the normal weight, chevron `<Icon>`. Value = `All namespaces`, the name (truncate with `title` holding the full text), or `Namespaces (n)` for an applied subset.
- Disabled: `aria-disabled="true"` (focusable), reduced emphasis (existing `muted` token, not opacity alone), reason as visible text beside it and as `title`.

## Popover (inline, anchored under the trigger, right-aligned like the old picker)
- Filter input first, `aria-label="Filter namespaces"`, placeholder `Filter namespaces`, focused on open.
- `role="listbox"` `aria-label="Namespace scope"`; options `role="option"` with `aria-selected`. Selected option shows a check `<Icon>`; unselected options keep the same indent so text does not jump.
- Order: `All namespaces`, separator, `Namespaces` label, names (cluster order from the loader, sorted by `collectNamespaces` for cache-only data).
- Max height with scroll (the old picker used `max-h-60`); the list is not capped below `MAX_NAMESPACE_SOURCES` (200). Over the cap or truncated page: `List truncated — type a name to use any namespace`.
- Status rows below the names, text only: `Loading namespaces…`, `Can't list namespaces — <reason>` (+ `Type a namespace name`), truncated hint.
- Typed valid name not listed → last row `Use namespace <name>`. Typed invalid text → no row, no error toast.
- Keys: Arrow Up/Down move the active option, Enter chooses, Esc closes and returns focus to the trigger, Tab closes.

## Tokens and rules
- Only existing `@theme` colours and the type scale (`text-xs` as in the old picker); border/panel tokens as in `NamespacePicker`.
- Names are text nodes; never HTML.
- No new icon library; chevron and check use the internal `<Icon>` (add names only if missing, in the icon module, with the existing `noGlyphIcons` rule).
- Hit target ≥ 24px for the trigger and each option; visible focus ring on both.

## Copy (exact)
- Trigger label: `Namespace` · values `All namespaces` / `<name>` / `Namespaces (n)` / `n/a · cluster-scoped`.
- Reasons: `<Kinds> are cluster-scoped, so the namespace scope does not apply.` · `Open a namespaced list to set the namespace scope` · `Connect to a cluster first`.
- Rows: `All namespaces`, `Namespaces`, `Use namespace <name>`, `Loading namespaces…`, `Can't list namespaces — <reason>`, `List truncated — type a name to use any namespace`.
- Empty list: `No <kind> in <scope>` with a text button `Show all namespaces` (empty-state CTA; text is allowed by #57).

## Test ids
`ns-scope-trigger`, `ns-scope-reason`, `ns-scope-panel`, `ns-scope-filter`, `ns-scope-option-all`, `ns-scope-option-<name>`, `ns-scope-status`.
