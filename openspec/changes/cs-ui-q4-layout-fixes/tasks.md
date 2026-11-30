# cs-ui-q4-layout-fixes — Tasks

> Branch: `ai/cc/cs-ui-q4-layout-fixes` (base `0f0f0068`, p1-integration after the cs-ui-q3 merge). One slice per worker, in the order below. Zone C only.
> Gate (DECISIONS #28/#52): `design-review.md` `VERDICT: APPROVED` bound to the reviewed commit before code. The planner does not write it.
> Commands run from the repo root: `pnpm -C ui exec vitest run <path> [-t "<name>"]`.

## Allowed files (exact), per slice

Common to every slice: tick Steps/DoD in this file.

- **q4-1**: `ui/src/index.css`
- **q4-2**: `ui/src/App.tsx` (only `currentNamespace` and the new last-known-scope ref)
- **q4-3**: `ui/src/components/NamespaceScope.tsx`, `ui/src/components/shell/Breadcrumb.tsx`
- **q4-4** (after q4-2 and q4-3; q4-2 and q4-4 both edit `App.tsx`): `ui/src/App.tsx` (only the title-bar cells and safe toggle, the status pill `banner-pill`, and the Nodes usage `headers` in `NodesUsageTable`), `ui/src/components/ContextPicker.tsx` (only the select's `max-w-*`; its red test lives in `App.q4.titlebar.test.tsx`)
- **q4-5**: `ui/src/components/list/ListFrame.tsx`, `ui/src/components/PodsTable.tsx`, `ui/src/components/ResourceTable.tsx`
- **q4-6** (after q4-5; shares `ResourceTable.tsx`): `ui/src/lib/table/emptyGlyph.ts`, `ui/src/components/ResourceTable.tsx` (only the extra-column `na` cell)
- **q4-7**: `ui/src/components/inspector/InspectorView.tsx` (Created, the running container's `Running since` line, `Ready` wording, YAML section title: all four red tests), `ui/src/components/topology/TopologyGraph.tsx` (cropped viewBox: red test), and for the same fix on the generic object inspector, which has NO red test and is covered by Claude review and EVD-cs-ui-q4-1: `ui/src/components/inspector/object/ObjectBody.tsx`, `ui/src/components/inspector/workload/ConditionsTable.tsx`. Do NOT edit `ui/src/lib/inspect/inspect.ts` (`stateText` is pinned by `inspect.test.ts`): format the instant in `InspectorView`.
- **q4-8**: `ui/src/components/shell/Sidebar.tsx`, `ui/src/components/PodsStatusChips.tsx`

READ-ONLY (planner-owned acceptance tests, never edit): `ui/src/App.q4.nsReset.test.tsx`, `ui/src/App.q4.titlebar.test.tsx`, `ui/src/q4.components.test.tsx`, `ui/src/q4.theme-and-source.test.ts`, `ui/src/components/NamespaceScope.q4.test.tsx`, `ui/src/components/PodsTable.q4.test.tsx`, `ui/src/components/ResourceTable.q4.test.tsx`, `ui/src/components/shell/Breadcrumb.q4.test.tsx`, `ui/src/components/inspector/InspectorView.q4.test.tsx`; every other existing `*.test.ts(x)`; `ui/src/testing/**`.

FORBIDDEN: Zone A (`zones.toml`), `crates/**`, `ui/package.json`, `ui/pnpm-lock.yaml`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `docs/vi/TASKS.md`; a new dependency; a hex colour outside the token blocks (ESLint C1); glyph icons (#36); removing a test id, role or aria-label; `opacity-0` or `tabindex=-1` on a row action; `console.*`; `overflow-x: hidden` on `body` or the app root to hide a symptom; any change to the manifest loader, masking or a redaction path (q4-7 changes the YAML section label only).

## Red tests per slice (run `-t` filters where a file is shared)

| Slice | File | Tests |
|---|---|---|
| q4-1 | `q4.theme-and-source.test.ts` | `scrollbars have no arrow buttons` (2 red, 1 guard) |
| q4-2 | `App.q4.nsReset.test.tsx` | `namespace scope survives a visit to Nodes / Namespaces` (4 red), guard `falls back to the context default` |
| q4-3 | `NamespaceScope.q4.test.tsx` | 4 red, 1 guard |
| q4-3 | `shell/Breadcrumb.q4.test.tsx` | 1 red, 1 guard |
| q4-4 | `App.q4.titlebar.test.tsx` | 4 red (cells, Mark as safe, bounded select [needs `ContextPicker.tsx`, allowed in q4-4], name once), 3 guards |
| q4-4 | `q4.theme-and-source.test.ts` | `Nodes usage headers` (1 red) |
| q4-5 | `PodsTable.q4.test.tsx` | 3 red (wrapper and table width, action-cell padding, Namespace no-wrap), 2 guards |
| q4-5 | `ResourceTable.q4.test.tsx` | `sizing` (1 red, 1 guard), `column order and wrapping` (2 red) |
| q4-5 | `q4.components.test.tsx` | `ListFrame` (2 red) |
| q4-6 | `q4.theme-and-source.test.ts` | `displayCell maps kubectl placeholders` (4 red, 1 guard) |
| q4-6 | `ResourceTable.q4.test.tsx` | `unavailable metric` (1 red) |
| q4-7 | `inspector/InspectorView.q4.test.tsx` | 4 red |
| q4-7 | `q4.components.test.tsx` | `TopologyGraph` (1 red, 1 guard) |
| q4-8 | `q4.components.test.tsx` | `PodsStatusChips` (1 red), `Sidebar` (2 red) |

## Steps

- [x] 0. Planner: docs + red tests (`[red]` commits `571f2905`, `cec3a37b`, docs `bf519095`, then the review-fix commit).
- [ ] 1. Design gate: `design-review.md` APPROVED bound to a commit (OQ-1..OQ-6 ruled or defaults accepted).
- [x] 2. q4-1 scrollbars: `pnpm -C ui exec vitest run src/q4.theme-and-source.test.ts src/index.css.test.ts -t "scrollbar"`
- [ ] 3. q4-2 scope reset: `pnpm -C ui exec vitest run src/App.q4.nsReset.test.tsx src/App.stickyns.test.tsx src/App.nsScope.test.tsx src/lib/shell`
- [ ] 4. q4-3 top-bar components: `pnpm -C ui exec vitest run src/components/NamespaceScope src/components/shell`
- [ ] 5. q4-4 top-bar App: `pnpm -C ui exec vitest run src/App.q4.titlebar.test.tsx src/App.icons.test.tsx src/App.stickyns.test.tsx src/App.window.test.tsx src/App.emptyState.test.tsx src/App.live.test.tsx src/App.shell.test.tsx src/App.authwait.test.tsx src/components/ContextPicker src/components/shell` and, for the Nodes headers, `pnpm -C ui exec vitest run src/q4.theme-and-source.test.ts -t "Nodes usage" ` plus `src/components/ResourceTable.usage.test.tsx`
- [ ] 6. q4-5 list layout: `pnpm -C ui exec vitest run src/components/PodsTable src/components/ResourceTable src/components/list src/App.tableWiring.test.tsx src/App.columns.test.tsx src/App.resources.test.tsx` and, for the new frame test only, `pnpm -C ui exec vitest run src/q4.components.test.tsx -t ListFrame`
- [ ] 7. q4-6 cell text: `pnpm -C ui exec vitest run src/lib/table src/components/ResourceTable src/components/PodsTable.labels.test.tsx` and `pnpm -C ui exec vitest run src/q4.theme-and-source.test.ts -t displayCell`
- [ ] 8. q4-7 inspector: `pnpm -C ui exec vitest run src/components/inspector src/components/topology src/lib/topology src/lib/inspect` and `pnpm -C ui exec vitest run src/q4.components.test.tsx -t TopologyGraph`
- [ ] 9. q4-8 sidebar and chips: `pnpm -C ui exec vitest run src/components/shell src/components/PodsStatusChips` and `pnpm -C ui exec vitest run src/q4.components.test.tsx -t "PodsStatusChips|Sidebar"`
- [ ] 10. Final: `just ui-check` (must be fully green) and the zone check (see Verification)
- [ ] 11. Evidence EVD-cs-ui-q4-1 (deferred pre-demo, DECISIONS #32), EVD-cs-ui-q4-2 (logs), EVD-cs-ui-q4-3 (live check; records OQ-1 and OQ-4)
- [ ] 12. Claude review (a11y: no information lost to `sr-only`, focus ring, 24px targets, both themes, 1280x800 and 1024x700)

## Verification

```
pnpm -C ui exec vitest run <paths of the slice's step above>   # per slice, directories without -t
just ui-check                                                   # tsc + eslint + vitest
```
- Per slice, `just ui-check` is the verify command, but while later slices are still red it can only fail on the red tests of LATER slices. A slice passes when `tsc` and `eslint` are clean and the failing test names are exactly those of the later slices in the table below (no pre-existing test fails). After q4-8 `just ui-check` must be fully green.
- Zone check: plain `just guard` compares against `origin/main`, which is stale in this worktree (it reports Zone A/B and integrity findings that are not from this branch), so it is not meaningful here. Use `git diff --stat 0f0f0068` and confirm that only the allowed files of the slice (and this change folder) changed; run `BASE_REF=0f0f0068 just guard` where the environment allows an env-prefixed command (the planner session could not).
- No Rust build; `just check` is not required.

## Constraints

- Class-token and text edits only, plus one App-level ref (q4-2) and one viewBox computation (q4-7). No new prop on a frozen component; if a slice seems to need one, stop and escalate.
- An existing test that fails after your change is a signal to rethink the change, never to edit the test (escalate after 2 CI failures).
- Use fake or demo names only in code, tests, docs and evidence (cs-ui-q3 B8).

## Definition of Done

- [ ] Every red test of the slice is green; every pre-existing test is green and unedited.
- [ ] Slice verify per Verification (tsc + eslint clean; only later-slice reds remain); after q4-8 `just ui-check` fully green; no ESLint disable added; `git diff --stat 0f0f0068` shows only allowed files.
- [ ] No information lost: text moved to `sr-only` or `title` stays reachable by keyboard and screen reader.
- [ ] Evidence attached, IDs match the Evidence plan (deferred until the first demo).
- [ ] OQ outcomes recorded in `design-review.md` (gate owner) or in the slice PR.

## State at the `[red]` commits (measured: `pnpm -C ui exec vitest run <file>`)

| Slice | Red test file | Red / total | First failure (right reason) |
|---|---|---|---|
| q4-1 | `q4.theme-and-source.test.ts` (scrollbars) | 2 / 3 | no `scrollbar-width: thin` block; no `::-webkit-scrollbar-button` rule |
| q4-2 | `App.q4.nsReset.test.tsx` | 4 / 5 | `expected 'checkout' to be 'all namespaces'` (assertion, not a timeout) |
| q4-3 | `NamespaceScope.q4.test.tsx` | 4 / 5 | reason lacks `sr-only`; trigger lacks `whitespace-nowrap`; panel has `left-0` |
| q4-3 | `shell/Breadcrumb.q4.test.tsx` | 1 / 2 | crumb button has no `title` |
| q4-4 | `App.q4.titlebar.test.tsx` | 4 / 7 | left cell lacks `col-end-3`; safe toggle lacks `whitespace-nowrap`; select lacks `max-w-*`; name occurs twice outside `sr-only` |
| q4-4 | `q4.theme-and-source.test.ts` (Nodes) | 1 / 1 | label is `CPU (metrics-server)` |
| q4-5 | `PodsTable.q4.test.tsx` | 3 / 5 | wrapper lacks `min-w-0`; action cell is `py-1`; Namespace cell wraps |
| q4-5 | `ResourceTable.q4.test.tsx` | 3 / 5 (sizing 1, order 1, no-wrap 1) | wrapper lacks `min-w-0`; Namespace column at index 0; cell wraps |
| q4-5 | `q4.components.test.tsx` (ListFrame) | 2 / 2 | root lacks `min-w-0`/`@container`; group has `ml-auto`, no `w-full` |
| q4-6 | `q4.theme-and-source.test.ts` (displayCell) | 4 / 5 | `<none>` returned unchanged |
| q4-6 | `ResourceTable.q4.test.tsx` (na) | 1 / 1 | cell text is `(metrics-server not available)` |
| q4-7 | `inspector/InspectorView.q4.test.tsx` | 4 / 4 | `Ready true`; Created is the raw instant; `Raw JSON` title |
| q4-7 | `q4.components.test.tsx` (Topology) | 1 / 2 | lone root svg is 1168 wide |
| q4-8 | `q4.components.test.tsx` (chips, Sidebar) | 3 / 3 | `opacity-70` on counts; dot is `size-1.5`; group label is `truncate` |

Total red: 37 (the first `[red]` commit had 38 before the row-height contract was corrected: the guard replaced the `h-8` test because both tables already set 30px inline). Green guards inside the new files (storage and all group tokens >= 3:1 on dark surfaces, `scrollbar-color` and thumb rule kept, 30px rows, Name before Namespace in Pods, full-width topology, `NONE_TEXT`, default-namespace fallback) must stay green.

Checks at the last `[red]` commit: full `pnpm -C ui exec vitest run` = 37 failed (exactly the red tests above) / 5154 passed of 5191 (no pre-existing test broken); `pnpm -C ui exec tsc --noEmit` clean; eslint clean on all 9 new test files; `openspec validate cs-ui-q4-layout-fixes --strict`: valid.

Zone guard: NOT run against the base. `BASE_REF=0f0f0068 just guard` is outside the allowlist (env-prefixed command) and plain `just guard` compares against a stale `origin/main` (it reports 34 Zone A, 183 Zone B and 26 integrity findings that are not from this branch), so it proves nothing here. What was checked instead: `git diff --stat 0f0f0068` lists only the 9 new `*.q4.test.*` / `q4.*.test.*` files and `openspec/changes/cs-ui-q4-layout-fixes/**`; no `crates/**`, no `zones.toml` path, no `package.json`, no `bindings.ts`.
