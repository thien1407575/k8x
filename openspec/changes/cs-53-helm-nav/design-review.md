# cs-53-helm-nav — G1 design re-review, round 2 (Opus, 2026-11-26, DECISIONS #46 last round)

Reviewed: docs @ 849d763 (planner fix round 1) + G1 re-review doc fixes 5d1c4ea, reds @ 3876d59. Worktree synced with `ai/cc/p1-integration` (`git merge` → already up to date; base merge 11eaa64, clean).
Files read: proposal.md, design.md, tasks.md, ui-ux.md, feature.md, specs/helm-navigation/spec.md, and all seven [red] files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only: UI, docs and `docs/vi/design/ui-shell.md` (kind row). No Zone A/B file, no bindings, no deps, no Rust.

## Round 1 history (788a2da, CHANGES_REQUESTED)
1. HIGH: there was no shell mechanism for retarget/dedupe/preview.
2. HIGH: `HelmPanel` kept a local `allNs`, which made the breadcrumb and title stale.
3. HIGH: `activity.test.ts` pins the 12-kind enum.
4. MED: pinned Helm tab persistence was not specified.
5. LOW: rollback/uninstall had no defined behaviour without a selected release.

## Verification of items 1-5
1. **Closed.** design §1a: `findHelmTab(state, clusterId, namespace)` ignores `target` and matches only zone `main`. Open-or-activate goes through `focus` and never calls `open` when a matching tab exists, except for `newTab`. The `setHelmView {id, namespace, target}` reducer case validates with `isValidLayoutNamespace` / `isValidLayoutTarget` plus the `release/<ns>/<name>` grammar and the same-namespace rule. It returns the same state object on refusal or no-op and leaves focus, history and recency untouched. `PREVIEW_KINDS` is unchanged, so helm is not a preview kind; proposal, feature and spec are corrected to match. `shellStore.ts` is in the 53-1 Allowed files, limited to these items. Pinned by the new `shellStore.helm.test.ts`.
2. **Closed.** design §1c: controlled `HelmPanel` (`namespace` comes from the activity; `selected`, `onSelect`, `onScope`, `narrowTo`). `"*"` maps to `null` for the list call. The checkbox and the CTA re-scope the tab, so the title and breadcrumb follow. Uncontrolled mode keeps the existing `HelmPanel*.test.tsx` green. Pinned by `HelmPanel.scope.test.tsx`. The spec has the "tab owns the scope" requirement.
3. **Closed.** tasks.md Integrity-ack I-1 names `activity.test.ts:34-48`: append `"helm"` and rename the test to 13-kind. The G2 reviewer applies it; the implementer does not edit the file. `kindMeta.test.ts` iterates over `ACTIVITY_KINDS`, so helm becomes neutral and no ack is needed. Only two exhaustive `Record<ActivityKind>` exist (`KIND_LABELS` and `TOOL_LABELS`), and both files are allowed.
4. **Closed.** design §1b: `snapshotContextLayout` and `snapshotLayout` skip `helm`, with no Rust change. `layout.ts` is allowed in 53-1. Pinned by `layout.helm.test.ts`. The spec has the "session-only" requirement.
5. **Closed, with a G1 doc fix.** design §5 had a fork: "disabled with reason, or else the handler fallback". A disabled state cannot be built in scope: `when: "clusterConnected"` lives in `ui/src/lib/commands/helm.ts`, which is not an Allowed file, and the when-context has no release key. 5d1c4ea makes the fallback the only path. The handler opens or activates the Helm list tab and returns `{ok:false, code:"unavailable", message:"Select a release first"}`. design, spec, ui-ux and tasks 2.3/2.4 are aligned. The pin is the implementer-owned `App.helmTab.test.tsx` (task 2.4). This is acceptable for a LOW item, because `App.tsx` cannot be unit-red without the tab existing.

## Other G1 doc fix (5d1c4ea)
- design §1c `onScope`: before the fix, narrowing from `*` passed `activity.target` unchanged. A foreign release (`release/other/api` while narrowing to `shop`) made `setHelmView` refuse, so the uncheck silently did nothing. Now the target is kept only when it fits the new scope; otherwise it is set to `""`. A spec scenario and a task 2.4 case were added.

## Red-test verification (executed at G1 re-review)
`pnpm exec vitest run` on all seven files gave **7 files failed, 28 tests failed, 4 passed**. The passes are the original guard/negative cases: stale crumbs, no cluster crumb, plain click, and all-ns with no CTA.
- `shellStore.helm` (10 failed): `findHelmTab is not a function`. The reducer refuses kind `helm` (`expected undefined to be 'helm'`). `setHelmView` is not a case and the switch returns `undefined`. These are the right reasons. The "same state" guards will hold once the case exists. The invalid-target list checks out against the current grammar (`?`, whitespace, `*`, `..`, wrong segment count).
- `layout.helm` (3): the precondition fails because the helm tab cannot be opened yet.
- `HelmPanel.scope` (5): `"*"` is sent as a namespace, `onScope` and `onSelect` are never called, and the inspector does not follow `selected`.
- The round-1 files (`activity.helm`, `breadcrumb.helm`, `Sidebar.helmNav`, `ReleasesTable.empty`) fail as before. All failures are assertion or missing-export failures. There are no import or fixture errors.

## Binding conditions
- Round-1 conditions are unchanged: no `InspectorFrame` migration for `ReleaseInspector`, `helm-panel-banner` stays, OQ-2 (count badge) is out of scope.
- 53-1 edits `shellStore.ts` / `layout.ts` / `kindMeta.ts` / `ui-shell.md` only within the scope named in tasks.md. `PREVIEW_KINDS` is untouched.
- I-1 is applied by the G2 reviewer only.
- 53-2 must not edit `ui/src/lib/commands/helm.ts`. The no-release path is the `unavailable` result (design §5).
- `App.tsx` is a hot file: 53-2 rebases onto the integration branch first.

## Rulings
- OQ-1: one Helm tab per `(clusterId, namespace)` in `main`, found by `findHelmTab`, with the release in `target`. **Final.**
- OQ-2: count badge is out of scope.

No open HIGH or MED issue.

VERDICT: APPROVED
Reviewed-Commit: 5d1c4eac311e0e40e4a1d166460342232ef44a57
