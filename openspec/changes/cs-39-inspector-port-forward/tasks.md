# CS-39 — Tasks: Port-forward from the pod Inspector

Spec: `design.md` (frozen interfaces §1), `feature.md`, `ui-ux.md`, `mockup.html`, `specs/inspector-port-forward/spec.md`. Branch `ai/cc/cs-39-inspector-port-forward`. Acceptance tests are planner-owned and READ-ONLY: `Icon.portForward.test.tsx`, `PortForwardDialog.preselected.test.tsx`, `InspectorView.portForward.test.tsx` — do not edit them to pass; escalate after 2 CI failures. Zone **C**, lane **ui** (UI lane rule: the slice diff may only touch `ui/` and this change dir, never `ui/src/lib/bindings.ts`, `ui/package.json`, `ui/pnpm-lock.yaml`). No new dependencies, no new IPC, no new command id; TS: no `any`, no `eslint-disable`. Cluster strings: `displayText` + React text nodes only.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on |
|---|---|---|---|---|
| 39-1 | C | UI | Sonnet `implementer` | Opus's `Icon.test.tsx` edit (Integrity-ack) before it can go green |
| 39-2 | C | UI | Sonnet `implementer` | 39-1 |

## 39-1 — `port-forward` icon + dialog `preselected`

Allowed files:
- `ui/src/components/icons/Icon.tsx` (append `"port-forward"` to `ICON_NAMES` + one drawing; **define only if absent** — if CS-38 already added the name, reuse it and skip the edit, noting it in the commit)
- `ui/src/components/portForward/PortForwardDialog.tsx` (`preselected` prop, design §1.2)

Tasks:
- [ ] 1.1 Icon `port-forward` (design §1.1).
- [ ] 1.2 `PortForwardDialog` `preselected`: checked + focused radio, `other` + prefilled remote when not declared, applies when `containers` resolves, never overrides a user choice, local-port rule untouched (design §1.2). No change when the prop is absent.

Checks: `just ui-check` (vitest `src/components/icons`, `src/components/portForward`), `just guard`.

DoD: `Icon.portForward.test.tsx` and `PortForwardDialog.preselected.test.tsx` green; existing `PortForwardDialog.test.tsx`, `PortForwardList*.test.tsx`, `noGlyphIcons.test.ts` still green; `Icon.test.tsx` green after Opus's Integrity-ack edit.

## 39-2 — Inspector port chip (quick forward) + forward icon button (popup) + App wiring

**Rework (maintainer amendment 2026-11-25, Freelens-style).** `fee38b5` already implements the OLD contract (ONE button per port: click opens the dialog) — never verified. 39-2 is a **rework on top of `fee38b5`**, not a restart: keep what is still right (props `onPortForward`/`portForwards`/`onOpenPortForwards`, `PfFlow.preselected`, `startPfFlow` 4th arg, state machine for disabled/active, reason spans, same-DOM-node rule) and change to the NEW contract (design §1.3/§1.4, ui-ux §1–§5): port **text** chip = quick forward (`localPort 0`, no dialog, starting/aria-busy, inline `role="alert"` error); separate **forward icon button** = dialog preselected. `InspectorView.portForward.test.tsx` was rewritten and is red against `fee38b5` for the new behaviour.

Allowed files:
- `ui/src/components/inspector/InspectorView.tsx` (props `onPortForward`, **new** `onPortQuickForward`, `portForwards`, `onOpenPortForwards`; chip + icon button per port, quick-forward lifecycle; design §1.3)
- `ui/src/App.tsx` (**prop threading + one helper**, design §1.4: `PfFlow.preselected`, `startPfFlow` 4th arg, `preselected` on `<PortForwardDialog>`; on the pod `<InspectorView>`: `onPortForward` (trigger = the forward icon button), **`onPortQuickForward`** (pinned cluster, `null` ⇒ reject `{kind:"notFound"}`, calls the existing `startForward(flow, port, 0)`), `portForwards`, `onOpenPortForwards`; no other edit, no new IPC)
- `ui/src/components/portForward/PortForwardDialog.tsx` — **one `export` keyword** on `startErrorText` only (design §1.3 "Helper reuse"); if lint objects, move that function verbatim to `ui/src/lib/portForward/portForward.ts` and import it in both. Nothing else in these files.
- IMPLEMENTER-owned test: `ui/src/App.inspectorPortForward.test.tsx` — update it for the new contract: clicking an Inspector port **text** starts a forward with `localPort` 0 **without opening a dialog** (mock `startPortForward`; assert the request is exactly `clusterId/namespace/pod/remotePort/localPort: 0`, chip → `active` with the local address); clicking the **forward icon button** opens the dialog **preselected** (that radio checked); **Esc returns focus to the icon button**; Start success keeps the icon button and flips the chip to `active`; a rejected quick start shows the inline alert (follow the `App.inspector.test.tsx` setup).
- PLANNER-owned, READ-ONLY: `ui/src/components/inspector/InspectorView.portForward.test.tsx` (do not edit to pass).

Tasks:
- [x] 2.1 (old contract, `fee38b5`) Per-port button/states in `InspectorView`.
- [x] 2.2 (old contract, `fee38b5`) App wiring: trigger lookup by exact `data-testid` comparison; `onOpenPortForwards` → `setForwardsOpen(true)`.
- [x] 2.3 (old contract, `fee38b5`) Implementer-owned App wiring test.
- [x] 2.4 Rework `InspectorView`: two controls per TCP main-container port — chip (`inspector-port-<c>-<p>-<proto>`, quick forward, `enabled|starting|active|disabled`, `aria-busy`, inline `inspector-port-error-…` alert via the dialog's `startErrorText`) and icon button (`inspector-port-dialog-<c>-<p>-<proto>`, `onPortForward`, enabled also when active). Render rule: neither `onPortForward` nor `onPortQuickForward` ⇒ Ports line byte-identical to today. Chip loses the in-chip icon.
- [x] 2.5 Rework App wiring: `onPortQuickForward` (pinned cluster, `startForward(flow, port, 0)`, no dialog); `onPortForward` trigger/`focusBack` = the icon button (exact `data-testid` equality, no selector interpolation).
- [x] 2.6 Export / move `startErrorText` (design §1.3 "Helper reuse") — single source.
- [x] 2.7 Update the implementer-owned App test (above).

Checks: `just ui-check`, `just guard`.

DoD: `InspectorView.portForward.test.tsx` green; all existing `InspectorView.*.test.tsx`, `App.inspector.test.tsx`, `PortForward*.test.tsx` green; screenshots per ui-ux §1–§3 (EVD deferred until demo, DECISIONS #32).

Hot files: `App.tsx` and `InspectorView.tsx` — **do not run in parallel with CS-38** (it converts the Logs/Shell buttons of the same container cards and likely threads props through `App.tsx`). Both are lane `ui` (one worker) so the queue serializes them; recommended order: CS-39 first (small, additive), then CS-38 rebases around the new port chips.

## Integrity-ack (existing tests that conflict)

- `ui/src/components/icons/Icon.test.tsx:23` — `expect(ICON_NAMES).toEqual([...13 names])` pins the exact icon list, so adding `port-forward` (and CS-38's icons) breaks it. It is a structural pin, not a security contract (`01-workflow.md` "contract, not structure"). **Not edited by the planner or implementer.** Opus action (+ `integrity-ack` label): replace it with invariants shared by CS-38/CS-39 — the original 13 names still present, names unique + kebab-case — or at minimum append `"port-forward"`. Must land before or with 39-1's merge.
- No other existing test conflicts: existing `InspectorView*` tests pass no port props and none pins the Inspector Ports text.

## Open questions (planner)

| # | Question | Recommended answer |
|---|---|---|
| OQ-39-1 | Which `Icon.test.tsx` fix: append `"port-forward"` or loosen to invariants? | Loosen to invariants once, shared with CS-38 (avoids a conflict for every icon added). |
| OQ-39-2 | Should init/ephemeral container ports be forwardable? | No: CS-11's `declaredPorts` offers main containers only and the backend forwards to the pod; keep plain text (design §1.3). |
| OQ-39-3 | Active state when the same pod port is forwarded via a Service (CS-25)? | Treat as active (match on cluster/ns/pod/remote port only): same pod port; the list shows which forward it is. |
| OQ-39-4 | Pod gate: does `phase !== "Running"` also block a Running-phase pod in CrashLoopBackOff? | No: gate on `phase`, not on the status chip; any failure appears in the dialog (same as CS-11 from the grid). |
| OQ-39-5 | Preselect the local port too (service-style default = remote port when ≥ 1024 and free)? | No in this change: keep CS-11's empty = any free port. Revisit for both dialogs together if wanted. |
| OQ-39-6 | #57 icon-only vs the chip text `8080/TCP`? | Keep the text: it carries the port number, so an icon alone would be ambiguous (#57 exception). |
| OQ-39-7 | Label-in-name for the chip? | Visible text `8080/TCP` is contained in the accessible name `Port-forward 8080/TCP of container api`; port names stay outside the button. OK. |
| OQ-39-9 | The dialog's `startErrorText` is module-private; the quick-forward alert must reuse it. | Add one `export` keyword (39-2 allowed-files); if `react-refresh/only-export-components` objects, move it verbatim to `lib/portForward/portForward.ts` and import from both. Never duplicate. |
| OQ-39-10 | Quick forward starts a listener with no confirmation. | Accepted by the maintainer (Freelens parity); bind 127.0.0.1, cap 8, address shown immediately, stoppable from the forwards list. Revisit only if a safe-cluster nudge is wanted (CS-37 says not gated). |
| OQ-39-11 | Icon-button name while the port is active (maintainer wrote `Port-forward … container <c>…`). | Keep exactly `Port-forward <port>/<PROTO> of container <c>` in all states; the active info lives on the chip. |
| OQ-39-8 | The planner session could not run vitest (approval-gated) | Opus / `jobs.sh` confirms the red state on first run. Expected red: all of `Icon.portForward`, `InspectorView.portForward` except the "plain text when onPortForward absent" guard, and `PortForwardDialog.preselected` except the 2 guard tests (1024 validation, unchanged-without-prop). |
