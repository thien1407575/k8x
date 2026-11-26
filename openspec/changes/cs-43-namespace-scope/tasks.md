# CS-43 — Tasks: one namespace scope for every kind

Spec: `proposal.md`, `design.md` (frozen: §1 reducer, §2 pure module, §3 titles/pins, §4 component, §5 wiring), `specs/namespace-scope/spec.md`, `ui-ux.md`, `feature.md`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack, reported, not edited. Zone C throughout; reviewer: Claude (no `security-reviewer` — no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`, `ui/src/lib/commands/registry.ts` (arg schema and `agentAllowed` of `workbench.switchNamespace` stay frozen).

Zone check: `zones.toml` lists no file below in Zone A or B (`ui/package.json` and the lockfile are Zone B and are in no Allowed list). Everything here is Zone C.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 43-1 pure model: reducer action, `namespaceScope.ts`, tab title option | C | ui | Sonnet | red `namespaceScope.test.ts`, `shellStore.setNamespace.test.ts`, `tabTitle.cs43.test.ts` | Claude |
| 43-2 `NamespaceScope.tsx` component | C | ui | Sonnet | 43-1 | Claude |
| 43-3 App wiring, palette, headers, cluster-scoped pin | C | ui | Sonnet | 43-2 | Claude |

Same lane, serial. 43-3 touches `App.tsx` (hot file): rebase onto `p1-integration` first.

## 43-1 — Pure model

Allowed files:
- `ui/src/lib/shell/shellStore.ts` (add the `setNamespace` action + reducer case + doc comment only)
- `ui/src/lib/shell/namespaceScope.ts` (replace the stub bodies; keep every exported name/signature)
- `ui/src/lib/shell/tabTitle.ts` (optional second argument only)
- `ui/src/components/shell/TabStrip.tsx` (pass `namespaced` for `resources` tabs; add an optional `isNamespaced` prop only)

Tasks:
- [x] 1.1 `setNamespace` per design §1 (validation, same-state rules, route replace, collision rules, no history entry).
- [x] 1.2 `scopeTabOf`, `scopeControlState`, `filterNamespaces`, `listHeader`, `rescopedRoute` per design §2.
- [x] 1.3 `tabTitleParts(activity, opts?)` per design §3; `TabStrip` passes the flag when its caller supplies `isNamespaced` (absent → today's behaviour).

Checks: `just ui-check` (the three red files green; `tabTitle.test.ts` and every `shellStore.*.test.ts` still green), `just guard`.
DoD: acceptance green; no `any`; ESLint clean; `git diff --stat` only the allowed files.

## 43-2 — Component

Allowed files:
- `ui/src/components/NamespaceScope.tsx` (NEW)
- `ui/src/components/NamespaceScope.test.tsx` (NEW, implementer-owned, see below)

Tasks:
- [x] 2.1 Component per design §4 (trigger, listbox, filter, All namespaces, status rows, manual-name row, disabled state with visible reason).
- [x] 2.2 Keyboard: Arrow/Enter/Esc; focus to the filter on open; Esc returns focus to the trigger.
- [x] 2.3 Icon-only controls follow #57 (`<Icon>`, aria-label + tooltip, ≥ 24px, focus ring). The trigger is text by design (it is a value display, not an action icon).

Implementer-owned test (`NamespaceScope.test.tsx`): (a) all names listed with an empty filter, `All namespaces` first; (b) typing filters, case-insensitive; (c) choosing calls `onChoose` once with the name / `*` and closes; (d) the current choice has `aria-selected`; (e) disabled state: `aria-disabled`, reason as text and `title`, panel never opens; (f) loading / error / truncated rows; (g) a typed valid unknown name offers `Use namespace <name>`, an invalid one offers nothing; (h) Esc closes and refocuses the trigger.

Checks: `just ui-check`, `just guard`. DoD: tests green; no new dependency; no colour outside `@theme`; type scale only.

## 43-3 — Wiring

Allowed files:
- `ui/src/App.tsx` (only: scope control mount in the title bar in place of `NamespacePicker`; names loader; `onChoose`; the `workbench.switchNamespace` branch; `view.showResource` cluster-scoped `*` pin; header calls to `listHeader`; `isNamespaced` to `TabStrip`)
- `ui/src/lib/commands/palette.ts` (`:ns` items emit `workbench.switchNamespace` only)
- `ui/src/components/ResourceTable.tsx` (header via `listHeader`; empty-state CTA with an optional `onShowAllNamespaces` prop)
- `ui/src/App.nsScope.test.tsx` (NEW, implementer-owned, see below)

Tasks:
- [x] 3.1 Mount `NamespaceScope`; `names` = loader ∪ cache, requested on first open; reuse the palette's loader (one function).
- [x] 3.2 `onChoose` → `setNamespace` with `rescopedRoute`; `switchNamespace` handler branch; fixed error message unchanged.
- [x] 3.3 `view.showResource`: cluster-scoped kinds open with `*`.
- [x] 3.4 Palette `:ns` → `workbench.switchNamespace`.
- [x] 3.5 OUT OF SCOPE (fix round 1, pending Opus ratification): wiring headers through `listHeader` would rewrite frozen header strings (`namespace: x`, `N rows`) pinned by many existing tests. The count already equals the rows shown (`ResourceTable` prints `<shown> of <loaded> rows` when a filter hides rows, else `<loaded> rows`), so the DoD intent holds; `listHeader` stays an unwired, tested pure helper. Revisit in a cleanup change if a header redesign is wanted.
- [x] 3.6 Empty-state `No <kind> in <scope>` + `Show all namespaces` (design §5, G1 B-3).
- [x] 3.7 `switchNamespace` branches on `scopeControlState(...).enabled` (design §5, G1 B-1); implementer test adds: (i) palette `:ns` on a focused Nodes tab opens/focuses a Pods tab and leaves background tabs unchanged.

Implementer-owned test (`App.nsScope.test.tsx`, follows `App.nspicker.test.tsx` setup): (a) on a Deployments tab the control is enabled; choosing `payments` keeps one tab and the list reloads for `payments`; (b) `All namespaces` shows the Namespace column; (c) on a Nodes tab the control is disabled with the reason and the tab label is `Nodes`; (d) opening Nodes from two different namespaces yields one tab; (e) a pod inspector keeps the control enabled and retargets the Pods list; (f) palette `:ns` → choosing a namespace opens no tab; (g) header count equals the displayed rows after a filter; (h) the stored layout holds the new pin (no new key).

Checks: `just ui-check`, `just guard`. DoD: acceptance + implementer tests green; Integrity-ack list below resolved; `git diff --stat` only allowed files.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/shell/namespaceScope.test.ts` (+ stub `namespaceScope.ts`) | 43-1 | the stub throws "CS-43: not implemented" |
| `ui/src/lib/shell/shellStore.setNamespace.test.ts` | 43-1 | no `setNamespace` action: the reducer has no default case and returns `undefined` (TypeError / `toBe` mismatch) |
| `ui/src/lib/shell/tabTitle.cs43.test.ts` | 43-1 | the optional argument is ignored: a Nodes tab pinned `checkout` is titled `checkout` |

Guards inside them (pass today, must stay green): `tabTitleParts` unchanged without the option.

Already fixed, no work: palette `:ns ` lists namespaces before typing (`paletteNeeds(":ns ")` → `namespaces: true`; `fuzzyScore("", x)` = 0; `namespaceItems` shows `All namespaces` + every name). Covered by existing `palette.test.ts`. Remaining palette work is only the in-place choice (3.4).

> Verification note: the red state was written but NOT executed by the planner (no test-run permission in the planning session). The implementer's first step is to run the three files and confirm they fail for the stated reasons before writing code; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it.

## Expected Integrity-acks (found by reading, confirm by running; decided by Opus)

- **I-1** `ui/src/App.nspicker.test.tsx` — asserts the old picker mount (`ns-picker-*`), the "Open a Pods tab…" reason and the 1-name → new Pods tab behaviour. Replace with the in-place expectations (the implementer-owned `App.nsScope.test.tsx` carries the new intent). Allowed: rewrite the assertions that name the old control; do not delete scenarios that are still valid (subset `-n a,b` through the filter bar).
- **I-2** `ui/src/App.inspectorPrefetch.test.tsx` — uses `ns-picker-*` to select a namespace (5 hits). Allowed edit: select through the new `ns-scope-*` ids; keep every prefetch assertion.
- **I-3** `ui/src/lib/commands/palette.test.ts` / `palette.goto.test.ts` — any case that expects a `:ns` item with a `gvr` scope to emit `view.showResource`. Allowed edit: expect `workbench.switchNamespace`; other scope cases (`kind` items opening in the scope namespace) unchanged.
- `NamespacePicker.test.tsx` and `NamespacePicker.seed.test.tsx` test the component alone; the component stays, so they stay green.

## Verification (all slices)
`just ui-check` · `just guard` · manual check on the Kiri cluster deferred with the evidence (DECISIONS #32).

## Definition of Done
- [ ] Acceptance + implementer tests green; `just ui-check` / `just guard` green except reported acks
- [ ] No new dependency, no new unsafe, no new IPC, nothing new persisted or logged
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (planner → maintainer/Opus; each with a recommendation)

1. **Which tabs change on choose.** Only the focused namespaced list tab (plus new tabs through the sticky rule), or every namespaced tab of the window. **Recommend** focused tab + sticky: UXR-1 says an existing tab must not silently change meaning, and split view shows two tabs side by side on purpose.
2. **Multi-namespace subsets.** The mockup is single choice; the old picker did 2..6 with Apply. **Recommend** keep subsets in the filter bar (`-n a,b`, unchanged), show `Namespaces (n)` on the control when a subset is applied, and leave `NamespacePicker.tsx` unmounted for one cycle, then delete it with its tests in a cleanup change.
3. **Persistence granularity.** The pin rides the per-context layout, so it is per context, not per window, and with zero namespaced tabs the scope falls back to the context default. **Recommend** accept: windows are bound to one cluster (#34, CS-23), a second window on the same context is rare, and a new persisted key would force a layout version bump. Revisit if two windows on one context become a real flow.
4. **Dedupe collision.** Retargeting onto a namespace that already has a tab closes the current unpinned tab and focuses the existing one. **Recommend** keep: it matches what "go to that tab" would do and never leaves duplicates. The alternative (allow a duplicate) breaks the `dedupeKey` invariant.
5. **Per-namespace counts in the list.** The mockup shows them; the data needs one `count` per namespace (N list calls) or a metrics source. **Recommend** drop from CS-43; "the count matches the data" is delivered as header count = rows shown. Add counts later only with a cheap source.
6. **Cluster-scoped pin when the kind index is not loaded.** `view.showResource` cannot tell and keeps today's behaviour for that open. **Recommend** accept: the sidebar (the main entry) always has the index; palette goto of an unknown kind is rare and only costs a title.
7. **Namespace list permission.** A user who cannot list namespaces gets the error row plus the manual-name row. **Recommend** keep; no new IPC for a fallback.
