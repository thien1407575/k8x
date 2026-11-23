# UI/UX — cs-29-metrics

Visual reference: [`mockup.html`](./mockup.html) (static, illustrative). Pending maintainer design approval. It also shows the CS-29b/29c inspector panel so the whole P2-2 design is approved once; only the 29a part is built by this change.

## 29a — Nodes table

- Two extra columns after the server-printed ones (same position rule as the Pods usage columns): `CPU (metrics-server)` and `MEM (metrics-server)`. Header `title`: "Current CPU usage · source: metrics-server" / "Current memory working set · source: metrics-server" (CS-17 wording).
- Cell: `<usage> · <pct>%`, e.g. `1.5 · 75%`. `%` is of **allocatable**; `title` = "75% of allocatable (2) · metrics-server · 20s window · 10s ago". Allocatable unknown -> just the usage, title "allocatable unknown". Over 100% shows the real number (e.g. `150%`), never clamped.
- Unavailable (no sample / stale / forbidden / not installed): cell `—`, `title` = static reason copy + Rust hint (same copy table as CS-17 `reasonLabel`); when the whole list is unavailable a one-line banner above the table: "metrics unavailable: metrics-server not found — install it to see usage".
- Statusline label: `metrics-server · refreshed 12s ago`.

## 29a — "Top" sorting

- CPU/MEM headers become sortable on Nodes and Pods (CS-06b-2b header behaviour: click cycles asc -> desc -> off, `aria-sort`). Numeric sort on raw millicores / bytes, not on display text. Missing numbers last in both directions.
- `view.topNodes` / `view.topPods` (palette: "Top: nodes by CPU", "Top: pods by CPU") open/focus the list with sort = CPU desc. No new activity kind, no new zone.

## States (ui-shell §7 matrix)

loading (cells `…`), ok, metrics-unavailable (above), forbidden (reason copy), disconnected (columns frozen with a stale label), truncated ("showing first 5000 nodes").

## A11y

Sortable headers are buttons with `aria-sort`; cells are plain text; the reason is in `title` AND in the banner (not title-only). Focus ring per tokens.

## 29b / 29c panel (context only — built later)

Inspector Usage section gets a "History" block: range chips (15m / 1h / 6h / 24h), CPU and memory line charts (hand-rolled SVG), a throttling row, source line `prometheus · rate[5m] · <instance>`, a "Copy PromQL" button, and the states "Prometheus not found" (discovery list + manual `namespace/service:port`), "forbidden (services/proxy)", "no data for this pod". Chart tooltips carry the `prometheus` label; the current-usage row above stays `metrics-server`.
