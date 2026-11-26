# cs-53-helm-nav — G1 design review (Opus, 2026-11-26, headless ops tick)

Reviewed (docs @ 81971ad incl. G1 doc fixes, reds @ 43f28c5, synced with `ai/cc/p1-integration` @ 1cc3800 via merge 11eaa64, clean): proposal.md, design.md, tasks.md, ui-ux.md, feature.md, specs/helm-navigation/spec.md, mockup.html and the four [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (UI + docs; no Zone A/B file, no bindings, no deps).

## Facts spot-checked in code (cs-53 @ HEAD, after sync)
- `App.tsx:1225` `helmOpen` state, `:4597-4632` helm commands call `setHelmOpen`, `:6401-6424` cover + "Back to tabs" (`helm-back`) — matches the proposal.
- `activity.ts:16` closed `ACTIVITY_KINDS` (12 kinds); `KIND_LABELS` exhaustive. `kindMeta.ts:117` `TOOL_LABELS` is ALSO an exhaustive `Record<ActivityKind,…>` (not listed by the planner; fixed at G1).
- `activity.ts:144` `dedupeKey` = `[kind, clusterId, namespace, target, zone]` — target IS part of the key.
- `shellStore.ts:92` `PREVIEW_KINDS` = overview/workloads/resources/inspector; `setRoute` (:655) is `workloads`-only. No action changes an open tab's `target` or `namespace`.
- `HelmPanel.tsx:40-41` local `allNs` + `selected` state; `helm-panel-banner` pinned by `HelmPanel.test.tsx:43`.
- `Sidebar.tsx:278-310` Helm row (`nav-helm`, label "Helm", `helm.onOpen()`); `ReleasesTable.tsx:144` `helm-empty` paragraph.
- Persistence: Rust `k8x-core::layout::Kind` is a closed set; `parse_tab_raw` drops an unknown-kind tab individually (`dropped += 1`), so a pinned Helm tab is silently not saved/restored — not a payload failure.
- `activity.test.ts:34-48` asserts the EXACT 12-kind list with `toEqual` → adding `helm` reds an existing test.
- Merged CS-42/45/46/55 do not touch helm, Sidebar's Helm row, breadcrumb or shell (empty diff on those paths across the sync). `ReleaseInspector` does not use `InspectorFrame` (CS-46).

## Red-test verification (executed at G1)
`pnpm exec vitest run` on the four files: **4 files failed, 9 tests failed, 4 passed** (passes are negative/guard cases: stale tab → no crumbs, no cluster in crumbs, plain click = no newTab, all-ns → no CTA). All failures are assertion failures for missing behaviour (enum, tab title, breadcrumb branch, label/chevron/new-tab gesture, 130 > 110 chars) — right reason. No import/fixture errors.

## G1 doc fixes committed (81971ad)
- 53-1 Allowed files += `ui/src/lib/nav/kindMeta.ts` (exhaustive `TOOL_LABELS`, else tsc breaks) and `docs/vi/design/ui-shell.md` (closed kind enum §3/§13.1: "Thêm kind mới = sửa doc này").
- Keep `helm-panel-banner` (removal out of scope) — avoids a foreseeable Integrity-ack on `HelmPanel.test.tsx:43`.

## Assessment
Direction is right (Helm as a tab kind, chevron parity, breadcrumb from the active tab, compact empty state) and the mockup satisfies #57 (icon-only actions with aria-label + tooltip, text on Uninstall/empty-state CTA), #40 (typed `delete`), #55 (safe cluster disables rollback/uninstall with a reason). But slice 53-2 cannot be built inside its Allowed files, and one existing test conflicts with the frozen red — both HIGH.

## Issues
1. **HIGH — no shell mechanism for in-place release selection / dedupe / preview.** Design §1 says selecting a release "changes the target of the same tab" and dedupes by `(kind, clusterId, namespace)`, but `dedupeKey` includes `target` + `zone`, no reducer action retargets a tab (`setRoute` is workloads-only), and `helm` is not in `PREVIEW_KINDS` (so "click = preview tab" will not happen). Fix: design a helm-only shell action (e.g. `setHelmView {id, namespace, target}` validated by `isValidLayoutNamespace`/`isValidLayoutTarget` + `release/<ns>/<name>` grammar, no focus/history change), state how Sidebar/command opens find an existing Helm tab regardless of target, decide `PREVIEW_KINDS` membership, add `ui/src/lib/shell/shellStore.ts` to the slice's Allowed files and add a red test for the action (new file).
2. **HIGH — scope source of truth.** `HelmPanel` keeps a local `allNs`; "Show all namespaces" / the all-ns checkbox would widen the list while the tab's `namespace` (and therefore the breadcrumb and tab title) still says `shop` → the breadcrumb is stale, violating R-53-3. Fix: scope = tab `namespace`; `onAllNamespaces` re-scopes the tab through the action of item 1; `HelmPanel` takes `namespace` from the activity, not from the window's `currentNamespace`.
3. **HIGH — existing test conflict.** `ui/src/lib/shell/activity.test.ts:34-48` pins the exact 12-kind enum; the red `activity.helm.test.ts` requires `helm` in it. Fix: tasks.md must declare this as a planned, G1-sanctioned test update in 53-1 (Integrity-ack entry naming the file and the one-line change: append `"helm"`, title 13-kind), so the implementer is not forced to "edit a test to pass" silently.
4. **MED — persistence behaviour unspecified.** Pinned Helm tabs are dropped by the Rust closed `Kind` on save/restore (`crates/**` out of scope). Fix: state it in design.md + spec ("pinned Helm tabs are not restored across restarts; Rust `Kind::Helm` follow-up"), or skip `helm` in `snapshotContextLayout` explicitly.
5. **LOW — commands.** State the outcome of `helm.release.rollback|uninstall` when no release is selected (open the list tab only) so 53-2 does not guess.

## Rulings on open questions (provisional)
- OQ-1 tab key: one Helm tab per `(clusterId, namespace)` in `main`, release in `target` — accepted in principle, but must be made real per issue 1.
- OQ-2 release count badge: out of scope (agreed).

VERDICT: CHANGES_REQUESTED
Reviewed-Commit: 81971adca975c65dd26f7c5ec590a608ff0c5cc6
