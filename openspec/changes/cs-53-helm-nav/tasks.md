# CS-53 — Tasks: Helm navigation

Spec: `proposal.md`, `design.md` (frozen), `specs/helm-navigation/spec.md`, `ui-ux.md` (+ `mockup.html`), `feature.md`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack, reported, not edited. Zone C throughout; reviewer: Claude.

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/package.json`, lockfiles, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 53-1 kind + breadcrumb + sidebar row | C | ui | Sonnet | red tests | Claude |
| 53-2 App wiring (tab, remove cover) + HelmPanel selection | C | ui | Sonnet | 53-1 | Claude |
| 53-3 compact empty state | C | ui | Sonnet | none (independent) | Claude |

`App.tsx` is a hot file: 53-2 rebases onto the integration branch first.

## 53-1 — Kind, breadcrumb, sidebar row
Allowed files:
- `ui/src/lib/shell/activity.ts`, `ui/src/lib/shell/tabTitle.ts`
- `ui/src/lib/nav/kindMeta.ts` (only: `helm` entry in the exhaustive `TOOL_LABELS` record; G1)
- `ui/src/lib/commands/breadcrumb.ts`
- `ui/src/components/shell/Sidebar.tsx`
- `docs/vi/design/ui-shell.md` (only: add `helm` to the closed kind enum, §3 line "`kind` là **enum đóng**" and §13.1; G1)

Tasks:
- [ ] 1.1 Add `helm` kind, label, tab title parts (design §1).
- [ ] 1.2 `breadcrumbOf` helm branch (design §3).
- [ ] 1.3 Sidebar label "Helm releases", chevron, `helm.onOpen(opts?)` with new-tab gestures (design §2). If the compiler flags another exhaustive `Record<ActivityKind, …>` outside the allowed files, report it instead of editing.

Checks: `just ui-check`, `just guard`. DoD: `activity.helm`, `breadcrumb.helm`, `Sidebar.helmNav` green; existing tests green.

## 53-2 — App wiring + HelmPanel selection
Allowed files:
- `ui/src/App.tsx` (only: remove `helmOpen` + cover branch + "Back to tabs"; helm commands open a helm tab; `helm` prop `onOpen(opts)`; render `HelmPanel` for a helm activity)
- `ui/src/components/helm/HelmPanel.tsx`
- `ui/src/App.helmTab.test.tsx` (NEW, implementer-owned)

Tasks:
- [ ] 2.1 `helm` activity rendered by the zone render; selection stored in tab `target` (`release/<ns>/<name>`).
- [ ] 2.2 Commands `helm.releases.open|release.rollback|release.uninstall` open/activate the tab.
- [ ] 2.3 Implementer test: opening Helm keeps the Pods tab; closing the Helm tab returns to Pods; the breadcrumb shows the release after selection.

G1 ruling: KEEP the `helm-panel-banner` (`HelmPanel.test.tsx:43` pins it); banner removal is out of scope. Existing `HelmPanel*.test.tsx` that assert internal selection go to Integrity-ack (report, do not edit).

## 53-3 — Compact empty state
Allowed files: `ui/src/components/helm/ReleasesTable.tsx`
- [ ] 3.1 Design §4. DoD: `ReleasesTable.empty.test.tsx` green; existing `ReleasesTable.test.tsx` green.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/shell/activity.helm.test.ts` | 53-1 | "helm" not in `ACTIVITY_KINDS`; no tab title |
| `ui/src/lib/commands/breadcrumb.helm.test.ts` | 53-1 | `breadcrumbOf` returns `[]` for helm |
| `ui/src/components/shell/Sidebar.helmNav.test.tsx` | 53-1 | label "Helm", no chevron, no new-tab gestures |
| `ui/src/components/helm/ReleasesTable.empty.test.tsx` | 53-3 | long paragraph, no CTA button |

Verification note: the red state was written but NOT executed by the planner (no test-run permission in this session). The implementer's first step is to run the four files and confirm each fails for the stated reason; if a test is wrong rather than red-for-the-right-reason, escalate to the planner. `activity.helm.test.ts` and `breadcrumb.helm.test.ts` cast `kind: "helm"` through `as Activity`, so they compile before the kind exists and fail at runtime.
