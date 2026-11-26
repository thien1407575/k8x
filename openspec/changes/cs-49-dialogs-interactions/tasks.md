# CS-49 — Tasks: dialogs & interactions

Spec: `proposal.md`, `design.md` (frozen), `specs/dialogs-interactions/spec.md`, `ui-ux.md`, `feature.md`. Branch per slice from `ai/cc/cs-49-dialogs-interactions`. Acceptance tests are planner-owned and **READ-ONLY**; escalate after 2 CI failures. No new dependencies, no IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack, reported with file:line, not edited. Zone C throughout; reviewer: Claude (no `security-reviewer`: no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, lockfiles, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 49-1 scrim + mutation dialog | C | ui | Sonnet | red `retryable.test.ts`, `MutationDialog.cs49.test.tsx` | Claude |
| 49-2 row menu | C | ui | Sonnet | 49-1; red `RowMenu.cs49.test.tsx` | Claude |
| 49-3 port-forward placement + single entry | C | ui | Sonnet | 49-2; red `popoverPosition.test.ts`, `ServicePortPopover.cs49.test.tsx`, `InspectorView.cs49.portEntry.test.tsx` | Claude |

`App.tsx` is a hot file: rebase onto `p1-integration` before each slice; touch only the lines named below.

## 49-1 — Scrim, Restart Review, stepper, retry rule

Allowed files:
- `ui/src/index.css` (add `--color-scrim` in `@theme` + light override only)
- `ui/src/lib/mutation/retryable.ts` (NEW)
- `ui/src/components/mutation/MutationDialog.tsx`
- `ui/src/components/workload/DrainDialog.tsx`, `ui/src/components/helm/RollbackDialog.tsx`, `ui/src/components/list/BulkConfirmDialog.tsx`, `ui/src/components/settings/SettingsPanel.tsx`, `ui/src/components/palette/CheatSheet.tsx`, `ui/src/components/palette/CommandPalette.tsx` (backdrop class only)
- `ui/src/App.tsx` (only the three `bg-bg/80` overlay class names)
- `ui/src/components/icons/Icon.tsx` (only if `minus`/`plus` are missing)

Tasks:
- [ ] 1.1 `--color-scrim` token (dark + light) and `bg-scrim` on every backdrop; `data-testid="mutation-backdrop"`.
- [ ] 1.2 `isRetryableError` per design §2.2; Retry gated; label `Retry`.
- [ ] 1.3 Restart `input` phase + Review per §2.1; focus on Review; `delete`/`ops` unchanged.
- [ ] 1.4 Number input + stepper + `kindLabel` subtitle per §2.3.

Checks: `just ui-check` (red files green; every existing test green or Integrity-ack), `just guard`.
Integrity-ack expected: `MutationDialog.test.tsx` and `AppWiring.test.tsx` restart-on-mount / `Review again`; `DrainDialog` / `RollbackDialog` / `SettingsPanel` backdrop class assertions; `MutationDialog.test.tsx` scale `type=text` / lowercase-plural subtitle.

## 49-2 — Row menu

Allowed files:
- `ui/src/components/list/RowMenu.tsx`
- `ui/src/components/PodsTable.tsx`, `ui/src/components/ResourceTable.tsx` (menu config + `blocked` only)
- `ui/src/App.tsx` (only the row-menu `onAction` handler: new cases and the `RowMenuConfig` fields)
- `ui/src/lib/mutation/rowAccess.ts` (only if a helper for `blocked` reasons is added; no verb change)

Tasks:
- [ ] 2.1 Item set/order, `blocked`, `evict`, destructive Delete, separator per design §3.
- [ ] 2.2 Pod: plain Port-forward item; remove quick-port submenu; `PodsTable` stops emitting `portQuick`.
- [ ] 2.3 Wiring: `describe`/`editYaml`/`portForward` to the existing command ids; `blocked` from safe-cluster and protected helpers; `evict` not passed.
- [ ] 2.4 Shell's disabled reason stays visible (already present); new disabled items get a reason too.

Checks: as above. Integrity-ack expected: `RowMenu.pod.test.tsx` / `PodsTable.cs40.test.tsx` port submenu assertions; `RowMenu.test.tsx` only if order assertions exist.

## 49-3 — Popover placement, one forward entry

Allowed files:
- `ui/src/lib/popoverPosition.ts` (NEW)
- `ui/src/components/portForward/ServicePortPopover.tsx`
- `ui/src/components/portForward/PortForwardDialog.tsx` (only if it needs the anchor/z-index hook)
- `ui/src/components/inspector/InspectorView.tsx` (port chip → span; remove quick state)
- `ui/src/components/inspector/object/ObjectBody.tsx` (pass `anchor`; remove header button)
- `ui/src/App.tsx` (only: `onPortQuickForward` removal and the `pfFlow` host `z-40` → `z-50` + placement)

Tasks:
- [ ] 3.1 `placePopover` per §4.1.
- [ ] 3.2 Portalled, fixed, `z-50` popover with `anchor` per §4.2; same for the pod dialog host.
- [ ] 3.3 Pod Inspector: inert port text, single icon start control; remove `onPortQuickForward` (§4.3).
- [ ] 3.4 Service Inspector: remove `service-forward-header`; rows open the popover with `preselected`.

Checks: as above. Integrity-ack expected: `InspectorView.portForward.test.tsx` (chip quick-forward, ~48 refs), `App.inspectorPortForward.test.tsx`, `ObjectBody.serviceForward.test.tsx` header-button cases.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/mutation/retryable.test.ts` | 49-1 | `./retryable` does not exist |
| `ui/src/components/mutation/MutationDialog.cs49.test.tsx` | 49-1 | no `mutation-backdrop` / scrim class; restart prepares on mount (no Review); replicas is `type=text`, no stepper; Retry shown for desktop-only error |
| `ui/src/components/list/RowMenu.cs49.test.tsx` | 49-2 | no describe/editYaml/portForward/evict items, no `blocked`, Delete not destructive/last, pod port submenu present |
| `ui/src/lib/popoverPosition.test.ts` | 49-3 | `./popoverPosition` does not exist |
| `ui/src/components/portForward/ServicePortPopover.cs49.test.tsx` | 49-3 | popover renders inline (no portal, no fixed host, no `z-50`) |
| `ui/src/components/inspector/InspectorView.cs49.portEntry.test.tsx` | 49-3 | port text is a `<button>` that quick-forwards; two buttons per port |

Note: the red tests were written without being run in the planning session (shell approval was unavailable); the first implementer run must confirm each fails for the reason in this table before coding.
