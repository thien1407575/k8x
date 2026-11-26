# CS-53 — Tasks: Helm navigation

Spec: `proposal.md`, `design.md` (frozen; G1 fix round 1 added §1a-§1d, §5), `specs/helm-navigation/spec.md`, `ui-ux.md` (+ `mockup.html`), `feature.md`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack, reported, not edited (except the G1-sanctioned I-1 below, applied by the G2 reviewer). Zone C throughout; reviewer: Claude.

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/package.json`, lockfiles, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 53-1 kind + shell mechanism + persistence skip + breadcrumb + sidebar row | C | ui | Sonnet | red tests | Claude |
| 53-2 App wiring (tab, remove cover, commands) + HelmPanel controlled scope/selection | C | ui | Sonnet | 53-1 | Claude |
| 53-3 compact empty state | C | ui | Sonnet | none (independent) | Claude |

`App.tsx` is a hot file: 53-2 rebases onto the integration branch first.

## Integrity-ack (G1-sanctioned test updates)

| # | Slice | File | Change | Applied by |
|---|---|---|---|---|
| I-1 | 53-1 | `ui/src/lib/shell/activity.test.ts:34-48` | append `"helm"` as the 13th entry of the expected `ACTIVITY_KINDS` list; rename the test "has the closed 13-kind enum including `resources` and `helm`". Nothing else changes. | G2 reviewer (Claude). The implementer does NOT edit the file: report the failing test and stop for that file. |

Any other existing test that goes red goes to the implementer's Integrity-ack report (not edited). The existing `HelmPanel*.test.tsx` are expected to stay green (controlled props are optional, design §1c).

## 53-1 — Kind, shell mechanism, persistence skip, breadcrumb, sidebar row
Allowed files:
- `ui/src/lib/shell/activity.ts`, `ui/src/lib/shell/tabTitle.ts`
- `ui/src/lib/shell/shellStore.ts` (only: `findHelmTab`, the `setHelmView` action + reducer case; `PREVIEW_KINDS` stays unchanged; G1)
- `ui/src/lib/shell/layout.ts` (only: skip `helm` in `snapshotContextLayout` and `snapshotLayout`; G1)
- `ui/src/lib/nav/kindMeta.ts` (only: `helm` entry in the exhaustive `TOOL_LABELS` record; G1)
- `ui/src/lib/commands/breadcrumb.ts`
- `ui/src/components/shell/Sidebar.tsx`
- `docs/vi/design/ui-shell.md` (only: add `helm` to the closed kind enum, §3 line "`kind` là **enum đóng**" and §13.1; G1)

Tasks:
- [x] 1.1 Add `helm` kind, label, tab title parts (design §1).
- [x] 1.2 `findHelmTab` + `setHelmView` (design §1a); `helm` stays out of `PREVIEW_KINDS`.
- [x] 1.3 Skip `helm` in both layout snapshots (design §1b).
- [x] 1.4 `breadcrumbOf` helm branch (design §3).
- [x] 1.5 Sidebar label "Helm releases", chevron, `helm.onOpen(opts?)` with new-tab gestures (design §2). If the compiler flags another exhaustive `Record<ActivityKind, …>` outside the allowed files, report it instead of editing.

Checks: `just ui-check`, `just guard`. DoD: `activity.helm`, `shellStore.helm`, `layout.helm`, `breadcrumb.helm`, `Sidebar.helmNav` green; existing tests green except I-1 (reported).

## 53-2 — App wiring + HelmPanel controlled scope/selection
Allowed files:
- `ui/src/App.tsx` (only: remove `helmOpen` + cover branch + "Back to tabs"; Helm open-or-activate (design §1a) for the sidebar `helm.onOpen(opts)` and the commands (design §5); render `HelmPanel` for a helm activity in controlled mode (design §1c))
- `ui/src/components/helm/HelmPanel.tsx` (only: optional controlled props `selected`, `onSelect`, `onScope`, `narrowTo`; `"*"` = all; local state kept when uncontrolled)
- `ui/src/App.helmTab.test.tsx` (NEW, implementer-owned)

Tasks:
- [x] 2.1 `helm` activity rendered by the zone render with `namespace = activity.namespace`, `selected` parsed from the tab target; `onSelect`/`onScope` dispatch `setHelmView` (design §1c).
- [x] 2.2 Sidebar and `helm.releases.open` use `findHelmTab` then `focus`, else `open` (design §1a item 2); never a second tab for the same scope unless `newTab`.
- [x] 2.3 `helm.release.rollback|uninstall` with no release selected: open/activate the Helm list tab and return `{ok:false, code:"unavailable", message:"Select a release first"}` (binding path, design §5; do not edit `helm.ts`); with one, activate the tab and focus the inspector.
- [x] 2.4 Implementer test: opening Helm keeps the Pods tab; reopening for the same scope activates the same tab; selecting a release retargets it (tab count unchanged) and the breadcrumb shows the release; "Show all namespaces" re-scopes the tab (title + breadcrumb); both release commands return `unavailable` "Select a release first" when no release is selected; unchecking all-namespaces with a foreign release selected re-scopes and clears the target; closing the Helm tab returns to Pods.

G1 ruling: KEEP the `helm-panel-banner` (`HelmPanel.test.tsx:43` pins it); banner removal is out of scope. The existing `HelmPanel*.test.tsx` stay green (uncontrolled mode); report, do not edit, any that does not.

## 53-3 — Compact empty state
Allowed files: `ui/src/components/helm/ReleasesTable.tsx`
- [ ] 3.1 Design §4. DoD: `ReleasesTable.empty.test.tsx` green; existing `ReleasesTable.test.tsx` green.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/shell/activity.helm.test.ts` | 53-1 | "helm" not in `ACTIVITY_KINDS`; no tab title |
| `ui/src/lib/shell/shellStore.helm.test.ts` | 53-1 | the reducer refuses kind `helm`; `findHelmTab` is not exported; `setHelmView` does not exist; (guard cases that expect "same state" pass today by design) |
| `ui/src/lib/shell/layout.helm.test.ts` | 53-1 | no helm tab can exist yet; once it does, both snapshots must skip it |
| `ui/src/lib/commands/breadcrumb.helm.test.ts` | 53-1 | `breadcrumbOf` returns `[]` for helm |
| `ui/src/components/shell/Sidebar.helmNav.test.tsx` | 53-1 | label "Helm", no chevron, no new-tab gestures |
| `ui/src/components/helm/HelmPanel.scope.test.tsx` | 53-2 | no `onScope`/`onSelect`/`selected` props; `"*"` is sent to the list call as a namespace; the all-ns toggle widens locally |
| `ui/src/components/helm/ReleasesTable.empty.test.tsx` | 53-3 | long paragraph, no CTA button |

Verification note: `activity.helm`, `breadcrumb.helm`, `Sidebar.helmNav` and `ReleasesTable.empty` were executed at G1 (4 files / 9 tests red, right reason). The three files added in G1 fix round 1 (`shellStore.helm`, `layout.helm`, `HelmPanel.scope`) were written but NOT executed (no test-run permission in that session); their red state is derived by reading the code. The implementer's first step is to run all seven files and confirm each failure is an assertion/missing-behaviour failure; a test that is wrong rather than red-for-the-right-reason is escalated to the planner. `activity.helm`, `breadcrumb.helm`, `shellStore.helm` and `layout.helm` cast `helm` through `as Activity` / `as unknown as OpenRequest`, so they compile before the kind exists and fail at runtime.
