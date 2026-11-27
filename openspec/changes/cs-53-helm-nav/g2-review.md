# CS-53 G2 review

Scope: `git diff ai/cc/p1-integration...HEAD` at 2c11f683 (slices 53-1, 53-2, 53-3 + I-1 ack), reviewed against `tasks.md`, `design.md`, `design-review.md` (round 2 binding conditions). Reviewer: Claude (Zone C, self-approval per DECISIONS #52).

## Conformance
- Only allowed files are touched: `activity.ts`, `tabTitle.ts`, `shellStore.ts` (`findHelmTab`, `setHelmView` only; `PREVIEW_KINDS` unchanged), `layout.ts` (helm skip in both snapshots), `kindMeta.ts` (`TOOL_LABELS` helm entry), `breadcrumb.ts`, `Sidebar.tsx`, `docs/vi/design/ui-shell.md` (kind enum, 2 lines), `App.tsx`, `HelmPanel.tsx`, `ReleasesTable.tsx`, new tests, and the change folder.
- No change to `zones.toml`, `bindings.ts`, `package.json`, lockfiles, `crates/**`, or `ui/src/lib/commands/helm.ts`. No new dependency, IPC, or Rust.
- Tasks 1.1-1.5, 2.1-2.4, 3.1 are ticked and match code: helm kind/label/tab title; `findHelmTab` ignores target and matches `main` only; `setHelmView` validates namespace/target and returns the same state on refusal/no-op; snapshots skip helm; breadcrumb `namespace > Helm releases [> name]`; sidebar "Helm releases" with chevron, Ctrl/Cmd+click and middle-click open a new tab (no double open); App open-or-activate via `findHelmTab` + `focus`, else `open`; cover branch, `helmOpen` and "Back to tabs" removed; `HelmPanel` controlled by optional `selected/onSelect/onScope/narrowTo` (`"*"` mapped to `null` for the list call, uncontrolled mode kept); `onScope` keeps the target only when it fits the new scope, else clears it (G1 round-2 fix); rollback/uninstall return `unavailable` "Select a release first" after opening the list tab, or focus the inspector when a release is selected; compact empty state with "Show all namespaces" CTA.
- `helm-panel-banner` kept (binding condition). No `InspectorFrame` migration. OQ-2 (count badge) not implemented.

## Test integrity
- Only one pre-existing test edited: `activity.test.ts`, the declared I-1 ack (append `"helm"`, rename to 13-kind), applied in `[integrity-ack]` commit f1baae04 by the G2 reviewer as designed. Nothing else in that file changed.
- All other test files are new (the seven planner red files and the implementer `App.helmTab.test.tsx`); no existing `HelmPanel*.test.tsx`, `ReleasesTable.test.tsx` or `Sidebar` test was modified and all stay green. No assertion was weakened.

## Code quality
- No `any`, `console.*`, `dangerouslySetInnerHTML`, or `eslint-disable` added in non-test code (grep of the added lines).
- A11y: the sidebar row keeps role/keyboard handling (Enter/Space); the chevron is decorative; the empty-state CTA is a real `<button type="button">`; the inspector focus path in `helmReleaseCommand` bounds retries (20 rAF) and falls back to a focusable root.
- `setHelmView` is pure and total; `helmReleaseNamespace` rejects `*`, empty name and invalid layout targets. `openHelmTab` reads refs, so it is safe in command handlers.

## ui-check
`just ui-check` (tsc, eslint, vitest): tsc clean, eslint clean, vitest 463 files passed, 4728 tests passed, 0 failed.

## Findings
- NIT: `helmReleaseCommand` duplicates the `topologyOpen`/`applyDocs` close logic found in `helm.releases.open`; could be shared. Not blocking.
- NIT: `openHelmTab` returns the focused id after `open`; if the 20-tab zone limit evicts, the id is still the focused one, so this is fine, but the return value is currently unused by callers.
- No BLOCKER, HIGH, MED or LOW findings.

VERDICT: APPROVED
