# CS-45 — UI/UX

Mockup reference: `docs/vi/design/mockups/phase4-v1.html` (ignore the "Mockup controls" bar and Notes drawer).

| Area | Mockup state to look at | Rule |
|---|---|---|
| Row actions | Kind = Deployments (list view): last column `td.act` shows Logs + ⋯ at `opacity .55`, full on row hover/selected/focus | Logs icon = document; ⋯ always visible; both 24×24 (`--hit`) |
| Icon buttons | Any `.ib` (title bar, tabs, inspector header) | `--hit` 24px floor, transparent border, ring on `:focus-visible`, tooltip + aria-label |
| Title bar | Top bar: scope pill, search, density/theme `.ib` | Same 24px floor; Density icon = rows + squeeze arrows |
| Sidebar | Left nav: group colour squares (7px, radius 2px), active row with neutral bar, cluster name not repeated | `nav-kind-dot` square; active marker `border-fg`; no accent |
| Table text | Any list: names mono, status/age/prose sans | `.mono` only on name/id cells |

Keyboard: ⋯ and Logs are real buttons in tab order, `Enter`/`Space` activate; focus ring `focus-visible:ring-2 ring-accent`. States: default (dim 60% for ⋯ in hover mode), hover/focus/selected (100%), disabled (`opacity-50`, native), safe-gated (`border-dashed`, unchanged #55).
