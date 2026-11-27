# CS-40 — UI/UX: pod columns and pod row menu

Tokens only (`ui/src/index.css`: `bg`, `panel`, `border`, `muted`, `faint`, `accent`, `ok`, `warn`, `err`, `info`); no new colour, no new icon (CS-38 icons). Clickable reference: `mockup.html` (design evidence for G1).

## 1. Table (default view, live pods tab)

```
 Status        Name                 Ready Restarts  CPU   MEM   Ports            Node        IP          Age   Logs  ⋮
 ● Running     checkout-api-6b8d…   1/1       0     140m  176Mi 8080, 9090       node-eu-1a  10.0.3.18   3d    [≡]  [⋮]
 ● Running     checkout-worker-…    2/2       1     12m   64Mi  —                node-eu-1a  10.0.2.9    3d    [≡]  [⋮]
 ● Pending     checkout-canary-…    0/1       0     —     —     8080             —           —           6m    [≡]  [⋮]
```
- CPU/MEM are right-aligned (existing `NUMERIC_POD_COLUMNS`); Ports is left-aligned, truncates at 12rem with the full list in the tooltip; Logs is a 24 px icon button (`[≡]`, #57) in a narrow column whose header is visually hidden (`Actions`).
- Order: Status, Name, [Namespace], Ready, Restarts, CPU, MEM, Ports, Node, IP, Age, Logs, ⋮ (the `-L` label columns stay between Age and Logs, as today).
- Ports header is a sort button like Name/Age (CSS triangle, `aria-sort`). Header tooltips: CPU/MEM → source or "Requires metrics-server"; Ports → none.

## 2. Columns menu

```
 [Columns ▾]
 ┌─────────────────────┐
 │ ☑ Status            │
 │ ☑ Ready             │
 │ ☑ Restarts          │
 │ ☑ CPU               │
 │ ☑ MEM               │
 │ ☑ Ports             │
 │ ☑ Node              │
 │ ☑ IP                │
 │ ☑ Age               │
 │ ☑ Logs              │
 │ ─────────────────── │
 │   Reset columns     │
 └─────────────────────┘
```
Existing pattern (`PodsColumnsMenu`): `menuitemcheckbox`, stays open on toggle, `name` never listed. CPU/MEM are listed in every non-subset view, with or without metrics.

## 3. Row menu (pod)

```
 ⋮ ──► ┌──────────────────────────────┐
       │ [≡]  Logs                  ▸ │──► ┌────────────────────────────┐
       │ [>_] Shell                 ▸ │    │ ● app (default)  running   │
       │ [⇄]  Port forward          ▸ │    │ ● sidecar        running   │
       │ ──────────────────────────── │    │ ● job            terminated│
       │      Open                    │    └────────────────────────────┘
       │ [⧉]  Copy name               │
       │ ──────────────────────────── │
       │      Delete                  │   (destructive tone, text only)
       └──────────────────────────────┘
 Port forward ▸ ┌──────────────────────────┐
                │ 8080/TCP  http           │  one click → free local port
                │ 9090/TCP                 │
                │ ──────────────────────── │
                │ Forward…                 │  → existing dialog
                └──────────────────────────┘
```
- Dot colours: running `ok`, waiting `warn`, terminated `muted`, unknown `faint`; the state word is also in the item (visually hidden) so colour is never the only signal.
- Single-container pod: Logs and Shell are direct items without `▸` (no submenu).
- The `▸` is a CSS border triangle (no glyph, no extra text node).

## 4. States

| State | Behaviour |
|---|---|
| No metrics-server | CPU/MEM headers + `—` cells; header tooltip "Requires metrics-server"; cell tooltip keeps the reason (`metrics-server not available — <hint>`); the notice above the table stays and can be dismissed |
| Metrics loading (first fetch) | columns present, `—`, cell tooltip "metrics not loaded" |
| Metrics available | values; header tooltip names the source |
| Multi-namespace subset view | no CPU/MEM columns and not listed in the menu (no usage list for subsets) |
| Pod without ports | Ports `—`, tooltip "No declared ports"; Port forward item omitted when no TCP port |
| Multi-container pod | Logs/Shell become submenus; Shell lists running containers only; Logs lists all |
| Exactly one running container among several | Shell is a direct item for that container |
| No running container | Shell `aria-disabled`, reason "No running container" |
| Safe cluster (#55) | Shell `aria-disabled` (not natively disabled, stays focusable), visible reason "Safe cluster: shell is blocked (Settings › Clusters)", no submenu, click does nothing; Logs, Port forward, Open, Copy, Delete (RBAC) behave as usual |
| RBAC denies delete | existing: `aria-disabled` + `row-menu-reason-delete` (visible text) |
| RBAC denies shell | not detectable before the call (no `pods/exec` verb, OQ-3): the shell tab shows the API error as today |
| Quick-forward fails | `Port forward failed: <typed message>` in the existing `row-action-hint` below the grid, `role="status"`, 4 s |
| Legacy payload (no `ports`/`containers`) | Ports `—`; Logs direct; Shell `aria-disabled` "No running container" |

## 5. Keyboard and focus

| Key | Where | Effect |
|---|---|---|
| Enter / Space / click | on a parent item | toggle the submenu; when opened, focus its first item |
| ArrowRight | on a parent item | open the submenu, focus its first item |
| ArrowLeft / Esc | inside a submenu | close that submenu only, focus its parent item |
| ArrowDown / ArrowUp | any item | next / previous item **in the same level**, wrapping |
| Esc | top level | close the menu, focus returns to the ⋮ trigger |
| Enter | on a leaf | run the action; the menu closes |

The grid keeps its CS-08a keys (`l` logs, `s` shell, Shift+F forward, …); this change adds none.

## 6. Accessibility

- Parent items: `role="menuitem"`, `aria-haspopup="menu"`, `aria-expanded`; every level is `role="menu"` with an `aria-label` (`Logs containers`, `Shell containers`, `Forward ports`).
- Disabled-with-reason items: `aria-disabled="true"` (focusable) and the reason as visible text (`row-menu-reason-*`), never tooltip-only.
- Icon-only controls (Logs column button, ⋮) keep `aria-label` + `title` and a ≥ 24 px hit area (#57, WCAG 2.2 SC 2.5.8). Status dots are `aria-hidden`; their state is text.
- Contrast: all text tokens already meet AA in both themes (`index.css.test.ts`); focus ring `accent`.
- Reduced motion: no animation is added. 200 % zoom: the Ports cell truncates, the menu stays inside the viewport (existing popover placement), columns scroll horizontally in the table viewport as today.
- All names/ports are text nodes and `title`/`aria-label` attribute values — never HTML.

## 7. Copy (exact)

`Ports` · `CPU` · `MEM` · `Logs` · `Requires metrics-server` · `No declared ports` · Shell disabled reasons: `Safe cluster: shell is blocked (Settings › Clusters)`, `No running container` · submenu labels `<name> (default)`, `<port>/<PROTO> <name>` · `Forward…` · error hint `Port forward failed: <message>`.

## 8. States to review in `mockup.html`

Table with metrics; table without metrics (dashes + tooltip); Columns menu toggling; row menu with Logs submenu; Port forward submenu; safe-cluster disabled Shell; single-container pod (no submenus); pod without ports.

## 9. Deviations from Freelens (`freelens-ux-deep.md`)

| Freelens | CS-40 | Why |
|---|---|---|
| Hides Node / IP / QoS by default | Nothing hidden by default | existing users must see no change; the maintainer asked for hide/show control, not a new default |
| "N/A" in CPU/MEM cells | `—` | k8x uses `—` for every empty cell (Node, IP, usage); same meaning |
| Quick-forward opens the browser when active | Forward only; no browser | out of scope; CS-39 decides |
| Hover-open submenus | Click / ArrowRight only | keyboard parity and no accidental opens over a dense table |
| Containers bricks, Warning, QoS, Controlled-by columns | not added | out of scope (backlog) |
| Closes the details drawer before opening a dock tab | Inspector stays open | k8x Inspector is independent of the dock |
| Shell picker for container and shell | Direct `/bin/sh` into the chosen running container | one click; the Inspector keeps the picker (OQ-5) |
| No RBAC check for exec | Same (no pre-check) | no `pods/exec` access verb yet (OQ-3); k8x still blocks it on safe clusters (#55) |
