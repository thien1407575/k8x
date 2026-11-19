# Feature — cs-29-metrics (CS-29a first)

## User stories

- As an operator I open the Nodes list and see current CPU and memory next to each node, as usage and as a percentage of what the node can give to pods (allocatable), with the source (`metrics-server`) and how old the sample is.
- As an operator I sort pods or nodes by CPU or memory, descending, to find the hungry ones ("top"), without typing `kubectl top`.
- As an operator on a cluster without metrics-server I see `—` and why (not installed / forbidden / stale) and how to fix it, never `0`.
- (29b/29c, later) I open a pod, see CPU/memory history from my Prometheus and the throttling ratio, with the PromQL that produced it.

## Acceptance (29a)

1. Nodes table (resources tab, gvr `nodes`) has two extra columns `CPU (metrics-server)` / `MEM (metrics-server)` showing usage + `% of allocatable`; unavailable -> `—` with the reason in the cell title.
2. CPU and MEM headers of the Nodes table and the Pods table are sortable (asc/desc/off like other sortable headers); rows without a number sort last in both directions.
3. `view.topNodes` / `view.topPods` open the Nodes / Pods list sorted by CPU descending (palette commands, no default keybinding).
4. Refresh through `RefreshGate` (>= 15 s, no stacking); disconnect / window close disposes it.
5. No new dependency; text-only rendering of node names/quantities; design tokens only (no hex colours).

## Non-goals

See proposal.md "Out of scope for 29a".
