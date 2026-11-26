# CS-46 — Tasks: unified Inspector frame

Spec: `proposal.md`, `design.md` (frozen §2 model, §3 frame props), `specs/inspector-frame/spec.md`, `ui-ux.md`, `feature.md`. Branch per slice from `ai/cc/cs-46-inspector-frame`. Acceptance tests are planner-owned and **READ-ONLY**; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests except via the Integrity-ack list below. Zone C throughout; reviewer: Claude (no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 46-1 model + frame | C | ui | Sonnet | red `inspectorModel.test.ts`, `InspectorFrame.unified.test.tsx` | Claude |
| 46-2 hosts + App wiring + stale + right-zone close | C | ui | Sonnet | 46-1 | Claude |
| 46-3 `break-all` sweep + owner links | C | ui | Sonnet | 46-2 (same files) | Claude |

UI lane is serial. 46-2 touches `App.tsx` (hot): rebase onto `p1-integration` first. CS-47/CS-48 start after 46-2 merges.

## 46-1 — Model and frame

Allowed files:
- `ui/src/lib/inspect/inspectorModel.ts` (replace the stub body; keep every exported name/signature)
- `ui/src/components/inspector/frame/InspectorFrame.tsx` (additive props `eyebrow`, `badge`, `tabs`; with `tabs` no jump bar and no built-in Copy/Refresh)
- `ui/src/components/inspector/frame/InspectorTabs.tsx` (NEW: tablist, roving tabindex, ←/→/Home/End; reuse the `SectionJumpBar` keyboard code, do not duplicate its tests)
- `ui/src/components/inspector/frame/InspectorFrame.tabs.test.tsx` (NEW, implementer-owned: keyboard, Alt+n selects tab n, deleted/loading states keep the tablist rules)

Tasks:
- [x] 1.1 `inspectorModelOf` per design §2 (kind table from gvr; tabs; actions; menu; badge passthrough).
- [x] 1.2 `InspectorFrame` eyebrow + badge + single Close + `tabs` per design §3. Without `tabs` the DOM is byte-identical to today (existing frame tests stay green).
- [x] 1.3 `IconButton` use for every action (`aria-label` + tooltip, ≥ 24 px, focus ring; #57).

Checks: `just ui-check`, `just guard`. DoD: both red files green; existing `InspectorFrame.test.tsx` unchanged and green.

## 46-2 — Hosts, App wiring, stale reset, right-zone close

Allowed files:
- `ui/src/components/inspector/ObjectInspector.tsx`
- `ui/src/components/inspector/InspectorView.tsx`
- `ui/src/components/inspector/object/ObjectBody.tsx` (only: optional `frame.part: "overview"|"events"|"yaml"` and identity reset; no body change)
- `ui/src/components/mutation/ResourceActions.tsx` (only: additive `presentation?: "inline" | "frame"`)
- `ui/src/components/shell/TabStrip.tsx` and `ui/src/components/shell/DockHeader.tsx` (only: right-zone single-close behaviour via an additive prop, bottom dock unchanged)
- `ui/src/App.tsx` (only: the two inspector mounts at ~5246–5472, and the right-zone `TabStrip`/`DockHeader` props at ~5938–5974)
- `ui/src/components/inspector/ObjectInspector.frameHost.test.tsx` (NEW, implementer-owned)

Tasks:
- [ ] 2.1 `ObjectInspector` and `InspectorView` build the model and map ids → handlers; Overview keeps today's sections; Events/YAML/Related/Topology tabs per design §4; inner tablist and Pod "Show topology" removed.
- [ ] 2.2 Keyed child by identity (design §5); clamp the selected tab to the model's `tabs`.
- [ ] 2.3 Remove `object-inspector-copy` / `object-inspector-yaml` extras from App; `edit-yaml` → same registry command; Delete only in ⋯ via `ResourceActions presentation="frame"`; #40/#50/#51/#55 behaviour unchanged.
- [ ] 2.4 Right zone: one close (design §7).
- [ ] 2.5 Implementer-owned tests: (a) a tab round trip calls `loadObject` exactly once; (b) Delete item opens the same typed-confirm dialog; (c) safe cluster disables Scale/Restart/Delete with the reason; (d) protected namespace disables Delete with the reason; (e) right zone shows one close, bottom dock still shows its own.

Checks: `just ui-check`, `just guard`. DoD: `InspectorFrame.unified`, `ObjectInspector.retarget` green; every other test green or listed under Integrity-ack; `git diff --stat` only Allowed files.

## 46-3 — `break-all` sweep and owner links

Allowed files: the 11 files under `ui/src/components/inspector/` that contain `break-all` (`InspectorEnvironment.tsx`, `InspectorEvents.tsx`, `InspectorHistory.tsx`, `InspectorPodConfig.tsx`, `InspectorPodSpec.tsx`, `InspectorView.tsx`, `ObjectInspector.tsx`, `object/ConfigMapSection.tsx`, `object/ObjectBody.tsx`, `object/ObjectEvents.tsx`, `object/SecretSection.tsx`) and:
- `ui/src/components/inspector/InspectorRelated.tsx` (NEW: owner references list)
- `ui/src/components/inspector/InspectorRelated.test.tsx` (NEW, implementer-owned: renders `ownerReferences`, link only when resolvable, text otherwise, cluster text through `displayText`)

Tasks:
- [ ] 3.1 Replace each `break-all` per design §8 (`break-words` + `min-w-0`, or `[overflow-wrap:anywhere]` for single tokens).
- [ ] 3.2 Pod Controlled-by link (design §6); `related` tab body for generic kinds.

Checks: `just ui-check`. DoD: `inspector.noBreakAll.test.ts` green.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/inspect/inspectorModel.test.ts` (+ stub `inspectorModel.ts`) | 46-1 | the stub throws "not implemented" |
| `ui/src/components/inspector/frame/InspectorFrame.unified.test.tsx` | 46-1 | no eyebrow; jump bar `Sections` instead of one tablist; frame always adds its own Copy name + Refresh (two "Copy name" buttons) |
| `ui/src/components/inspector/ObjectInspector.retarget.test.tsx` | 46-2 | selected tab `topology` survives a same-id retarget; an Event has no tablist (no Overview + YAML) |
| `ui/src/components/inspector/inspector.noBreakAll.test.ts` | 46-3 | ~30 `break-all` hits in 11 files |

Guards inside them (pass today, must stay green): `noBreakAll` scans > 10 files (non-empty glob).

Not covered by red tests (implementer-owned): right-zone close wiring, ResourceActions frame presentation, one-load-per-tab-round-trip, owner link rendering.

> Verification note: the red state was reasoned from the code but NOT executed by the planner (test runs need approval this session cannot grant). The implementer's first step is to run the four files and confirm each fails for the stated reason; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it. Typecheck: `InspectorFrame.unified.test.tsx` casts its props (`as unknown as InspectorFrameProps`) because the new props do not exist yet; 46-1 may keep the cast.

## Integrity-ack (pre-listed, Opus decides at G2)

Frozen tests that pin elements this change removes. Exact file:line comes from the implementer's first failing run; the allowed edit is the same for each: update the query to the new element, never delete the intent.

| File (hit count by grep) | Pins | Allowed edit |
|---|---|---|
| `ObjectInspector.topology.test.tsx` (10) | `object-inspector-tabs`, `object-inspector-tab-overview|topology` | query `getByRole("tab", { name: "Topology" })` etc.; keep lazy-mount + one-call assertions |
| `InspectorView.topology.test.tsx` (4) | Pod `inspector-topology-tab` menu item | select the Topology tab instead of the menu item |
| `ObjectInspector.frame.test.tsx` (4), `InspectorView.frame.test.tsx` (5), `InspectorFrame.test.tsx` (2) | `navigation Sections`, `-jump`, built-in Copy name/Refresh | assert the tablist / model actions; frame tests without `tabs` stay as is |
| `ObjectInspector.sections.test.tsx` (1), `InspectorView.sections.test.tsx` (1), `SectionJumpBar.test.tsx` (1) | jump-bar chips, scroll + focus on jump | sections test: select the tab then assert the section; `SectionJumpBar` unit test unchanged (component stays) |
| `ObjectInspector.settings.test.tsx` (6), `InspectorView.settings.test.tsx` (13), `App.inspectorSettings.test.tsx` (10) | `aria-keyshortcuts`, `inspectorPodLayout` "sections"/"tabs", Alt+n | shortcuts now select tab n; layout setting asserts no-op (open question 2) |
| `ObjectInspector.test.tsx` (1) | `Object actions` toolbar + `object-inspector-close` | toolbar label → new action row label; ONE close |
| `ObjectInspector.endpoints.test.tsx` (2), `InspectorView.podSpec.test.tsx` (3) | jump chip for `endpoints` / `spec` | open the tab/section through the new nav |
| `App.newTerminal.test.tsx`, `NewTerminalButton.test.tsx`, `IconButton.test.tsx`, `iconActions.test.tsx` | grep hits on `-copy-name` only | no edit expected; confirm green |

Rules: never weaken a target-identity, one-call or safe-cluster assertion; do not disable tests; commit alone as `test(cs-46): integrity-ack replacements [integrity-ack]`.

## Verification (all slices)
`just ui-check` · `just guard` · manual check on the Kiri cluster deferred with the evidence (DECISIONS #32).

## Definition of Done
- [ ] Acceptance + implementer tests green; `just ui-check` / `just guard` green except reported acks
- [ ] No new dependency, no new IPC, no Rust, nothing persisted or logged
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (planner → Opus; each with a recommendation)

1. **Stale content mechanism.** In code, ↑/↓ retarget creates a new activity id, so the demo's "stale" could not be traced to a leak. **Recommend** keep the identity-keyed child + the same-id reuse test as the guarantee, and ask CS-54/the demo owner to re-check the symptom after 46-2; if it still reproduces, it is a data (fixture/prefetch) issue, not frame state.
2. **Settings `inspectorPodLayout` and `inspectorSectionShortcuts`** are Rust-backed; `bindings.ts` is off-limits. **Recommend** keep both keys: layout becomes a no-op (the frame is always tabbed), shortcuts select tab n. Remove the settings UI rows in a later Zone-B-free follow-up only if the maintainer wants.
3. **One close in the right zone.** Hiding the tab ×/Pin in `TabStrip` for the right zone removes the only visible Pin for inspector tabs. **Recommend** keep Pin/Close in the tab's overflow menu (keyboard reachable) and drop only the visible × and Pin buttons; the bottom dock keeps both.
4. **List-side duplicates.** Which actions the list toolbar/row menu shows is owned by CS-44/CS-49. CS-46 only removes duplicates inside the inspector. **Recommend** CS-44/CS-49 planners treat the inspector icon row as the superset and avoid re-adding Copy name there.
5. **Refresh is not in the mockup header.** **Recommend** keep it as a model action (icon row) so nothing is lost.
6. **Pod health badge.** Only Pod fills `badge` in this change. **Recommend** CS-47/CS-48 pass `badge` per kind; do not add derivation to the model.
7. **`ResourceActions` presentation prop touches a shared Zone C component** used by list and inspector. **Recommend** accept the additive prop; CS-45/CS-49 own the list-side icon conversion.
