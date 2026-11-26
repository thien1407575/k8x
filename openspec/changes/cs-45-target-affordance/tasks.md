# CS-45 — Tasks: targets & affordance

Spec: `proposal.md`, `design.md` (frozen §1–§7), `specs/target-affordance/spec.md`, `ui-ux.md`, `feature.md`. Branch per slice from `ai/cc/cs-45-target-affordance`. Acceptance tests are planner-owned and **READ-ONLY**; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`. Zone C; reviewer Claude (no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 45-1 token + IconButton + icons + row ⋯ | C | ui | Sonnet | red tests | Claude |
| 45-2 table font + neutral sidebar | C | ui | Sonnet | 45-1 | Claude |
| 45-3 text-button audit → IconButton, cluster-name-once | C | ui | Sonnet | 45-1 | Claude |

UI lane is serial; rebase on `p1-integration` before each slice (`App.tsx` hot).

## 45-1 — Token, IconButton, icons, row ⋯

Allowed files:
- `ui/src/index.css` (only: `--spacing-hit` in `@theme`)
- `ui/src/components/icons/IconButton.tsx` (class constants only)
- `ui/src/components/icons/Icon.tsx` (only the `logs` and `density` drawings)
- `ui/src/components/list/RowMenu.tsx` (only the `RowMenuButton` trigger classes)

Tasks:
- [x] 1.1 `--spacing-hit: 24px` in `@theme`.
- [x] 1.2 IconButton constants per design §2.
- [x] 1.3 Redraw `logs` and `density` per design §4.
- [x] 1.4 Row ⋯ trigger per design §3 (no `opacity-0`; `min-h-hit min-w-hit`; ring).

Checks: `just ui-check` (`IconButton.hit`, `RowMenu.hit`, `Icon.cs45` red → green; existing tests green), `just guard`.

## 45-2 — Table font + neutral sidebar

Allowed files: `ui/src/components/ResourceTable.tsx` (cell class only + `isMonoColumn`), `ui/src/components/shell/Sidebar.tsx` (marker classes only).

Tasks:
- [x] 2.1 `isMonoColumn` helper; `mono` only on name/id-like cells; extra columns sans.
- [x] 2.2 Sidebar active marker `border-fg`; kind marker `rounded-sm`.

Checks: `ResourceTable.font`, `Sidebar.neutral` red → green; `just ui-check`, `just guard`.

## 45-3 — Remaining text buttons, cluster name once

Allowed files: files listed in the audit below that are NOT already `IconButton`, plus `ui/src/components/shell/{TabStrip,Sidebar,ClusterBanner}.tsx` and `ui/src/components/statusbar/*` only for the cluster-name repeat. Implementer first runs the audit and records it here (append, do not edit tests).

Audit (grep `<button` outside dialogs, 193 hits in 60 files; start with): `logs/LogsView.tsx` (Load older, Follow, Wrap), `inspector/frame/InspectorFrame.tsx`, `inspector/InspectorHistory.tsx`, `inspector/InspectorEnvironment.tsx`, `inspector/object/{ConfigMapSection,SecretSection,ObjectBody}.tsx`, `yaml/ManifestEditor.tsx`, `helm/ReleasesTable.tsx`, `portForward/PortForwardList.tsx`, `settings/ClustersSection.tsx`, `topology/TopologyPanel.tsx`, `FilterBar.tsx`, `PodsColumnsMenu.tsx`, `list/ColumnsMenu.tsx`.

Tasks:
- [x] 3.1 Convert each non-exempt text action button to `IconButton` keeping its accessible name (design §5). Exempt: dialog confirm/cancel, destructive, empty-state CTA, any button whose meaning has no icon in the set (list it under Open questions).
- [x] 3.2 Every changed control has `aria-label` + tooltip, `min-h-hit`, visible ring.
- [x] 3.3 Cluster name appears once in the chrome (breadcrumb); record where the repeats were and what was removed.
- [x] 3.4 Implementer-owned test `ui/src/components/shell/ClusterNameOnce.test.tsx` (mount the shell with one cluster; the cluster name text appears once outside the breadcrumb-excluded status bar tooltip).

Checks: `just ui-check`, `just guard`.

**45-3 audit result** (inspector/** excluded, R-45-G1-1; full record in `evidence/EVD-cs-45-target-affordance-3.txt`):
- Converted to `IconButton`: LogsView Previous match / Next match.
- Exempt (kept text, `min-h-hit` + ring added): LogsView Load older, helm Retry (`BUTTON`), topology Load / Retry; untouched: LogsView new-lines pill, ManifestEditor Review/Apply, helm sort headers, settings switch.
- No icon in set: Load older, topology Load, Retry (OQ-3).
- Cluster name: already once (CS-27 ClusterBanner); no repeat found, nothing removed.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/components/icons/IconButton.hit.test.tsx` | 45-1 | no `--spacing-hit` in `@theme`; no `min-h-hit`/`min-w-hit` |
| `ui/src/components/list/RowMenu.hit.test.tsx` | 45-1 | trigger is `opacity-0` in hover mode and has no hit floor |
| `ui/src/components/icons/Icon.cs45.test.tsx` | 45-1 | `logs` and `density` are both pure horizontal-line stacks |
| `ui/src/components/ResourceTable.font.test.tsx` | 45-2 | every cell is `.mono` |
| `ui/src/components/shell/Sidebar.neutral.test.tsx` | 45-2 | active row uses `border-accent`; marker is `rounded-full` |

Guards (pass today, must stay): cs-38 `IconButton.test.tsx` (`h-6 w-6`), `Icon.cs38.test.tsx` (names/order), `Sidebar.kind.test.tsx` (`nav-kind-dot` testid).

> Verification note: red state written, NOT executed by the planner (no test-run in this session). First step for the implementer: run the five files and confirm they fail for the stated reasons; a wrong (not red-for-the-right-reason) test goes back to the planner.

Possible Integrity-acks: existing assertions on sidebar `border-accent`/`rounded-full` or ResourceTable cell `mono` (none found by grep in `Sidebar*.test.tsx`; ResourceTable tests unchecked).

## Definition of Done
- [ ] Acceptance + implementer tests green; `just ui-check` / `just guard` green except reported acks
- [ ] No new dependency, no new colour, no Rust
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (each with a recommendation)

1. **`table.rowMenuHover` semantics.** Keep the setting, redefine `hover` as "dimmed". **Recommend** keep (no Rust change); revisit removing the setting later.
2. **Default row height** (critique: 22px rows). Mockup uses 28px; code uses 30/38. **Recommend** leave to CS-46; this CS only guarantees the controls are >= 24px.
3. **Controls with no icon** in the 40-icon set (e.g. "Load older"). **Recommend** reuse `arrow-up`/`history` or keep text and list them; no new icons in this CS.
4. **Inputs/radios < 24px** (critique: input 22px, radio 13px). **Recommend** fix inputs via `min-h-hit` in 45-3 where touched; radios and checkboxes get a 24px label hit area, no visual change.
5. **ResourceTable id-like columns** list is heuristic. **Recommend** ship the regex in design §6 and extend on demand.
