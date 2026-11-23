# CS-35 — Feature: Resource list UX (all kinds)

Status: DESIGN. Companions: `ui-ux.md` (design, wireframes, open questions), `mockup.html` (clickable), `current-state.md` (audit; P1..P19), `proposal.md`. Design only: no product code. Patterns come from `docs/vi/research/freelens-ui.md` §2/§7/§9 (Adopt / Adapt / Avoid); no Freelens name, icon, text or code is used.

## 1. Goal

One list for every kind: the same header, filter, toolbar, columns, sort, states and keys, with per-kind content only where the kind needs it. Today the Pods table and the generic table are two products (P11, P12), and a Deployment at 0/3 looks like a healthy one (P1). The redesign adds what Freelens gets right (count, per-kind search, configurable sortable columns, row menu, bulk delete) and fixes what it gets wrong (no chips, no RBAC awareness, one error for every failure, no stale state, no keyboard).

## 2. User goals per kind

| Kind | The user opens the list to... | Needs within 2 seconds |
|---|---|---|
| Pods | find the broken pod, then open logs or a shell | status (tone + text), ready x/y, restarts, Warning marker, age; filter by name/node/IP/status |
| Deployments / StatefulSets / DaemonSets | check a rollout is complete | ready x/y with tone, up-to-date, available, age; Scale / Restart in the row menu |
| Jobs / CronJobs | see what failed or is suspended | Job status (Complete / Failed / Running / Suspended), completions, duration; CronJob schedule, suspended, active, last schedule |
| Nodes | find an unhealthy or full node | Ready / NotReady / SchedulingDisabled tone, roles, version, CPU and memory bars (or "N/A" with reason), pods, taints count |
| Events | find what just went wrong, then jump to the object | Warning first, reason, message, involved object link, count, last seen (newest first) |
| Services | see how things are exposed | type, cluster IP, external IP or "pending", ports, age |
| ConfigMaps / Secrets | confirm a key set exists | name, key count (Secret: type too), age; values never |
| CRDs (generic) | list custom objects like built-ins | printer columns of the CRD, Name, Namespace, Age; known status words get a tone, unknown text stays neutral |

Shared: narrow by namespace and text, sort, hide or resize columns, open the inspector with one click or `Enter`, act on a row without selecting it first, delete several rows safely, see at a glance whether the data is live or stale.

## 3. Today -> proposed

### 3.1 Frame (all kinds)
| Today | Proposed | Fixes |
|---|---|---|
| Pods header: scope, live, Density, Refresh, no count; generic: title, count, scope, freshness, Wide, Refresh | one header: title, "N items" or "Filtered x / y" + Reset; one toolbar: Columns, Density, Wide, live status, Refresh | P11, P19 |
| Namespace picker in the titlebar, disabled unless a Pods tab is live | one multi-select in the list frame for every namespaced kind, with chips and clear; absent for cluster-scoped kinds | P6 |
| Placeholder "kubectl get pods" on every kind; Copy-as-kubectl and autocomplete only on Pods | placeholder per kind; kubectl-paste filter and Copy-as-kubectl for every kind | P7 |
| `/`, `r`, Esc scoped differently per table | one key map on the grid; `/` and `r` reach every list | P12 |
| Generic skeleton = 8 grey bars; empty = no next step | skeleton with the real column shape; empty names the next action | P10 |

### 3.2 Columns, sort, display
| Today | Proposed | Fixes |
|---|---|---|
| Generic: plain-text status, no tone | tone (colour + icon + text) from one mapping for Pods, workloads, Nodes, Jobs, PVC/PV, Events and known CRD words | P1, P16 |
| Age: "42s/14m/4h/3d" vs raw "3d4h" | one `formatAge` for every list | P2 |
| Sort only on Pods (and Nodes extras) | every column with a meaningful order sorts; `aria-sort`; Status sorts by severity; 3 states (asc, desc, default order) | P3 |
| Column menu, resize, density only on Pods; not persisted | column menu + resize + Reset for every kind, saved per kind; Wide shows all columns | P4, P19 |
| Generic cells never truncate | truncate + `title` + selectable text; Name keeps a minimum width | P9 |
| Generic row ids are indexes | stable id from kind/namespace/name (uid when present) | P13 |
| Pod `statusTone` misses 7 states | full mapping in `ui-ux.md` §4 | P16 |

### 3.3 Interactions
| Today | Proposed | Fixes |
|---|---|---|
| Actions only after selecting; shown in the header line | row ⋮ menu and right-click menu, RBAC-filtered, disabled with a visible reason | P15 |
| `l`/`s`/`F` advertised, "not available yet" on generic rows | keys appear (menu hints, help) only for kinds where they work | P8 |
| Single selection | checkbox column (kinds that can be deleted), bulk bar, Delete with confirm listing at most 5 names + "N more" | P14 |
| Generic lists never update | watch for every kind; "Live", "Reconnecting (n)", stale dimming with "last updated" | P5 |
| 403 -> Retry only; disconnected -> nothing | 403: reason + hint + "Choose namespaces", no Retry; disconnected: "Reconnect" | P18 |

## 4. Unchanged binding behaviours

- Secret values are never in a list, tooltip, copy or bulk action; Secret rows show type and key count (key names only in a tooltip). Reveal stays in the inspector (CS-24).
- The kubectl-paste filter and its chips (server/local badge), `!text`, `/regex/`, `restarts>N`, `-l`, `--sort-by` keep working; the parser is reused for every kind.
- Inspector docking (CS-21): click or `Enter` opens the inspector in the right dock, pushing the list; closed only by Esc or X; no new activity or route.
- Every action is RBAC-aware and goes through the existing policy/approval path (DECISIONS #34: the window's context only; no action changes cluster/context). Bulk Delete is N existing delete calls, not a new privileged path.
- Virtualisation (`@tanstack/react-virtual`, fixed row height, overscan 10) and 2000-row paging with "Load more".
- Density default compact (DECISIONS #9), inline SVG icons only (#36), token-only colours.

## 5. Non-goals

See `proposal.md`: no editing, no new dependency, no saved presets, no inspector changes, no Force Delete/Finalize.

## 6. Design-phase acceptance

- Every P1..P19 maps to a section of `ui-ux.md` (§12) or is deferred with an OQ.
- `ui-ux.md` follows the §2.9 order and gives a verdict for checklist items 1-21 (§11).
- `mockup.html` runs offline in both themes, no console errors, with the interactions listed in `ui-ux.md` §13.
- OQ-35-1..14 carry a recommendation; user preferences are Settings keys with default = recommendation (§9).
- Task-planner can split slices S1..S9 with the zones in `proposal.md`.
