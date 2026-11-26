# CS-55 — Sort pods by Status

Maintainer, 2026-11-26: "tao đang không sort pod theo status được" (I cannot sort pods by Status).

## Why

The Pods table `Status` header is plain text. Operators want the broken pods (CrashLoopBackOff, Error, Pending) at the top. Every other kind already has a status sort (CS-35 `sortCycle` `SortType "status"`); Pods is the one table that lacks it, because its sort is wired through the kubectl `--sort-by` grammar and `.status.phase` is rejected on purpose (CS-06b-1 B14). That rule stays.

## What

The Status header of the live Pods table becomes a sort button (cycle none → asc → desc → none, `aria-sort`). Order = severity first (`toneOfStatus` + `TONE_RANK`: err, warn, info, ok, neutral), then status text, then (namespace, name). It is an **App-owned header sort** like CPU/MEM (CS-29a) and Ports (CS-40): rows are sorted by the caller, never through `--sort-by`.

## Decided (Opus, 2026-11-26)

- **D1** Reuse the CS-35 severity rank (`TONE_RANK`, `toneOfStatus`). No second rank table.
- **D2** One new pure helper `comparePodStatus` in `lib/table/podStatusSort.ts` (a pod-row comparator, like `comparePorts`). It does not touch `SORTABLE_COLUMNS` / `SortableColumn` (pinned by `sort.desc.test.ts`; they feed the `--sort-by` grammar).
- **D3** Direction: `asc` = most severe first (err ... neutral), `desc` = reverse of the (tone, text) key. The (namespace, name) tie-break is ascending in both directions (same as `sortTableRows`).
- **D4** Exactly one header sort is active across {kubectl column, usage, ports, status}. Starting one clears the others, canonically for the AST sort (as `handlePortsSort` does).
- **D5** Copy-as-kubectl needs no code change: it reads the applied AST, and a status sort clears `ast.sort` like the Ports sort does, so no `--sort-by` is emitted. A test pins it.
- **D6** Opt-in by prop (`statusSort`), so every frozen PodsTable test stays green.

## Out of scope

Ready (n/m) numeric sort (open question OQ-1, recommended as a follow-up); a `.status.phase` `--sort-by`; sorting non-pod kinds (already covered by CS-35); persisting the sort.

## Impact

Zone C, UI only: one slice (55-1). No Rust, no IPC, no `bindings.ts`, no new dependency, no Zone A/B file.
