# CS-40 — Pod table columns (CPU / MEM / Ports) + Freelens-style pod row actions

Maintainer, 2026-11-25: "trong panel pod cần thêm cột memory,cpu, port các cột này có thể ẩn mở trong setting của pannel. phần action của item mày có thể học hỏi từ freelens".

## Why

The pods table shows CPU/MEM only after the cluster has served metrics once (CS-17 ruling Q7), shows no ports at all, and its row menu (CS-35) is generic (Open, Copy name, Delete). Operators reach for logs, a shell and a port-forward from the row. Freelens puts all of these one click away (`docs/vi/research/freelens-ux-deep.md` §2, §9). Research is DATA, not a spec; every decision below is ours.

## What

1. A **Ports** column (new `PodRow.ports`), a **Logs** icon column (the existing CS-15 column, now hideable), CPU/MEM columns that are **always present** in a scope that has a usage list. All four hide/show from the existing Columns menu.
2. A **pod row menu**: Logs ▸, Shell ▸, Port forward ▸, Open, Copy name, Delete, with per-container and per-port submenus.

## Decided (2026-11-25)

Brief decisions D1–D5 (Opus) as written, plus planner decisions P1–P8 where the code forced a choice. Anything the maintainer may want to overrule is an open question in `tasks.md` "Open questions".

### D1. Ports column
- Backend (slice 40-1, Zone B): `PodRow.ports: Vec<PodPortRow { container, name: Option<String>, port: u16, protocol: TCP|UDP|SCTP }>`. Main containers only, spec order, at most 32 entries, strings sanitised and capped (`MAX_POD_TEXT_CHARS`), invalid ports and protocols dropped, no panics. Pure mapping tests in `k8x-kube`.
- UI: column id `ports`, hideable, **shown by default**. Cell = distinct ports joined by ", " (`8080, 9090`; non-TCP suffixed `53/UDP`; more than 4 → `… +N`), `—` when none. Tooltip = `name:port/PROTO` per line. Sort by the first port. **The pods text filter exists** (`lib/filter/apply.ts` `columnsOf`) and gains the ports (number, `number/PROTO`, name).
- Pinned test `podColumns.test.ts:23` (`POD_COLUMN_IDS` exact list) is loosened by Opus at G1 (I-1). New expectations live in the NEW red file `podColumns.cs40.test.ts`.

### D2. CPU / MEM always present
- Reverses the CS-17 ruling Q7 ("hidden columns + one notice, never two columns of —"). In a scope that has a usage list (`usageArgs !== null`) the two columns render from the first paint: `—` cells, header tooltip **"Requires metrics-server"** while metrics are unavailable (source text when available). The one notice stays unchanged.
- **Subset mode keeps its behaviour** (no CPU/MEM columns, not listed): a multi-namespace subset merges separate watches and has no usage list (`App.tsx` ~4695 "Subset views have no metrics list", CS-06b-2a). Listing a column that can never be filled would only mislead. Recommendation accepted; see OQ-4.
- Short headers **CPU / MEM**; the source moves to the header tooltip. `USAGE_CPU_HEADER` / `USAGE_MEM_HEADER` keep their names and change value; the `*_HEADER_TITLE` constants are unchanged. Tests that pin the literal long text are integrity-acks I-2.

### D3. Defaults
Node and IP stay visible by default (existing users see no change). **Deviation from Freelens**, which hides Node/IP/QoS by default. Nothing is hidden by default; Ports and Logs appear for everyone.

### D4. Pod row menu
Order: Logs, Shell, Port forward, Open, Copy name, Delete. Details, testids and keyboard in `design.md` §4 and `ui-ux.md`. Reuses the existing App entry points; **no new IPC**.

### D5. Logs icon column
The CS-15 `onOpenLogs` column becomes the hideable id `logs` (CS-38 turns its button into an icon, #57). It opens the logs of the default container. Default visible (OQ-6).

### Planner decisions
- **P1** `PodRow` also carries `containers: [{name, state}]` (main containers, ≤ 16) and `defaultContainer`. The submenus need per-container state and the default container; neither `podContainers` (no state) nor the row has them, and fetching on open would need loading/error/stale states for a menu that must open instantly. Option B of the brief's reuse rule; fallback A is OQ-1.
- **P2** Every new table behaviour is **opt-in by prop** (`portsColumn`, `rowMenu.pod`, `RowMenu.pod`) so the frozen CS-05…CS-35 component tests keep passing untouched; App opts in. Only `usage`/labels (short CPU/MEM) change values, see I-2.
- **P3** Ports sort is **App-owned** (CS-29a pattern), not a new `SortableColumn`: `SORTABLE_COLUMNS` is pinned by `sort.desc.test.ts:81` and feeds the `--sort-by` grammar.
- **P4** **No RBAC check for shell.** `AccessVerb` = delete | scale | restart | cordon; there is no `pods/exec` verb and adding one needs backend work. Shell is disabled only by the safe-cluster flag (#55) or by "no running container". A failed exec keeps surfacing in the shell tab as today (OQ-3).
- **P5** Shell from the menu opens an exec tab directly with the default shell (`DEFAULT_EXEC_SHELL`) for the chosen container (`openExecTab`); the `PodExecPicker` (shell choice) stays reachable from the Inspector / `resource.shell` (OQ-5).
- **P6** "Forward…" opens the existing `PortForwardDialog` unchanged (first declared TCP port preselected by the dialog today). No dialog prop is added, so the dialog stays out of the file list (OQ-7).
- **P7** Port-forward quick path calls the CS-39 helper `onPortQuickForward(container, port)` at the App rebase point; the menu's own callback payload is `{kind:"portQuick", container, port}` so CS-40 tests do not depend on CS-39.
- **P8** Wire compatibility: `ports`/`containers`/`defaultContainer` are **optional on the TS side** (skipped when empty, specta optional) so the 21 existing test files that build `PodRow` literals keep type-checking. If specta cannot express it, the fallback (required field + literal edits, all integrity-acks) is OQ-2.

## Out of scope
Attach, Evict, Drain, Job/CronJob actions; Warning, Containers bricks, QoS, Controlled By columns; opening a browser; persisting or auto-restarting forwards; a Nodes-table header rename (the Nodes table keeps "CPU (metrics-server)", OQ-8); shell RBAC (P4).

## Impact
Zone B (slice 40-1: `crates/k8x-kube/src/resources.rs`, `bindings.ts` regenerated), Zone C (40-2, 40-3). No new dependency, no new IPC, no Zone A file. See `tasks.md` for exact files, `design.md` for rebase points against CS-38/CS-39.
