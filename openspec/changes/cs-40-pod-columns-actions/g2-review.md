# CS-40 — G2 whole-change review

VERDICT: APPROVED

Scope: `git diff ai/cc/p1-integration...HEAD` (38 files: Rust 40-1, ui/ 40-2/40-3, this change dir). 40-1 Rust was security-reviewed in 930ba67 and not redone. `cd ui && pnpm exec vitest run`: 388 files passed, 1 failed; 3752 tests passed, 1 failed. The one red test is `RowMenu.pod.test.tsx:107` "icon-first (#57, needs CS-38 icons)": EXPECTED until cs-38 merges (`MenuIcon` renders nothing for names missing from `ICON_NAMES`), not a finding.

## Checked (no issue)
- Conformance to design + G1: Ports column after MEM / before Node (opt-in `portsColumn`), CPU/MEM columns whenever `usageArgs !== null` (dash cells, "Requires metrics-server" title, one notice), `logs` hideable and non-resizable (no stored width, normalised away), `availableColumns` (cpu/mem only outside subset mode), ports filter via `portsFilterStrings`, ports sort first port / null last. Row menu order Logs, Shell, Port forward, then Open/Copy/Delete; Port forward omitted without TCP ports and allowed on safe clusters (#55); Shell disabled with reason on safe cluster / no running container; no shell picker; "Forward…" reuses `startPfFlow`; Delete path unchanged.
- Rust/deps/IPC: no change to Cargo manifests, `package.json`, lockfile, `api.ts`; no unwrap/expect/panic/unsafe/indexing added in `resources.rs`; no logging added. `bindings.ts` diff is only the 40-1 wire types (`PodPortRow*`, `PodContainerRow/State`, `PortProtocol`, three optional `PodRow` fields, `name?`/`defaultContainer?` optional), matching design §2 as amended in c59180a.
- Sort exclusivity: header sort, usage sort and `view.topPods` all clear the ports sort; ports sort clears usage and canonical kubectl sort; the active sort key is scoped to the tab's `dedupeKey`.
- Async: `onPodAction` handles sync throw and promise rejection (message sliced to 200 chars, rendered as text in `row-action-hint`); `startForward` rejection propagates as designed (OQ-11); Shell re-checks `windowSafe` in App (defence in depth, backend authoritative).
- Menu safety/a11y: container and port names only as text and in test ids (no selector interpolation, equality lookups); submenus are `role="menu"` with `aria-label`, `aria-haspopup`/`aria-expanded`, `aria-disabled` + visible reason, state dot `aria-hidden` plus `sr-only` state; `tcpPorts` dedupes by port number so keys/testids are unique; keyboard handling per level by `event.target`, Escape/ArrowLeft in a submenu `stopPropagation` and return focus to the parent item.
- Integrity-ack f8daf1a (judged individually; it also holds the tasks.md tick):
  - I-1 `podColumns.test.ts:23`: exact id list replaced by the same list plus `ports` and `logs` in design order. Still an exact `toEqual`, so not weakened. OK.
  - I-2 header literals (`PodsTable.sort.test.tsx`, `PodsTable.usage.test.tsx`, `App.usage.test.tsx:141-142`): only the expected text changed from long to short ("CPU"/"MEM"); title assertions untouched. OK.
  - I-3 Q7 pins: `PodsUsageTable.test.tsx` four `hasUsageColumns()` flips plus test renames, with the dash cell and "Requires metrics-server" title asserted where the old test asserted null; `App.usage.test.tsx:176-182` likewise gains stricter positive assertions. Notice text, dismiss, scope and error-hint assertions are unchanged. OK, no other assertion weakened.

## Findings (none blocking)

| id | severity | file:line | issue | fix |
|---|---|---|---|---|
| G2-40-1 | LOW | ui/src/components/PodsTable.tsx (`podMenuProps`, `failed`) | The hint prefix `Port forward failed:` is applied to every rejected or throwing pod action, including Logs/Shell (a sync throw from `openLogs`/`openExecTab` would be mislabelled). Only `portQuick` can reject today. | Prefix per action kind, or let App return the full message. |
| G2-40-2 | LOW | ui/src/App.tsx (`handlePortsSort` / `visibleRows`) | The ports sort is cleared by header, usage and topPods sorts, but a `--sort-by` applied through the filter text (`handleApply`) leaves `podsPortsSort` set. The ports sort silently wins over the new kubectl sort until the Ports header is cycled off. | Clear `podsPortsSort` in the apply path when `ast.sort` is set. |
| G2-40-3 | NIT | ui/src/App.tsx (`podRowMenuConfig`, `case "shell"`) | `if (windowSafe) return;` and `clusterId == null` returns are silent; unreachable through the disabled menu item, so harmless. | Optional: surface via the row hint. |
| G2-40-4 | NIT | ui/src/components/PodsTable.tsx (usage `aria-sort` ternary) | Nested ternary indentation was not reformatted after the ports branch was inserted (prettier would flag). | Run prettier. |

Counts: BLOCKER 0, HIGH 0, MED 0, LOW 2, NIT 2 (all deferred to CS-H2).
