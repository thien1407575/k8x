# CS-52 — Tasks: Settings IA + empty state

Spec: `proposal.md`, `design.md` (frozen: D2 section map, D4 `settingsIndex` API, D5 row grid, D6 `EmptyMain` props, Integrity-ack list), `specs/settings-ia/spec.md`, `ui-ux.md`, `feature.md`, `mockup.html` (empty state). Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `any`, no new colours outside `@theme`. Zone C throughout; reviewer: Claude.

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, lockfiles, `crates/**`, `SETTING_KEYS` / `SETTING_LABELS`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 52-1 search index + nav + sections | C | ui | Sonnet | red `settingsIndex.test.ts`, `SettingsPanel.ia.test.tsx` | Claude |
| 52-2 row grid + switches + swatch | C | ui | Sonnet | 52-1 | Claude |
| 52-3 empty state | C | ui | Sonnet | red `App.emptyState.test.tsx` (independent of 52-1/2, but the UI lane is serial; `App.tsx` is hot — rebase onto `p1-integration` first) | Claude |

## 52-1 — Search index, nav, section headers

Allowed files:
- `ui/src/lib/settings/settingsIndex.ts` (replace the stub body; keep every exported name/signature)
- `ui/src/components/settings/SettingsPanel.tsx`
- `ui/src/components/settings/SettingsNav.tsx` (NEW: nav list, pure view)
- `ui/src/components/settings/SettingRow.tsx` (only: `query` + `hidden` props, highlighted label)
- `ui/src/components/settings/SettingsPanel.focus.test.tsx` (ONLY the I-1 replacement)

Tasks:
- [x] 1.1 `settingsIndex.ts` per design D4 (`SETTINGS_SECTIONS`, `SETTINGS_INDEX` covering every shown key with `label === SETTING_LABELS[key]`, `matchRows`, `splitHighlight`; no regex from the query).
- [x] 1.2 Group the existing rows into `<section aria-labelledby data-section>` with `<h3>` per D2 (keep `settings-group-colors|inspector|table` test ids; add `settings-group-appearance|safety|window|terminal|clusters`). DOM order of controls per D2.
- [x] 1.3 Header: title · search (`type="search"`, name "Search settings") · Close. Nav `<nav aria-label="Settings sections">`, buttons named by section label, `aria-current="true"` on the active one.
- [x] 1.4 Nav click → `scrollIntoView` on that section + active; scroll handler updates active (offsetTop based).
- [x] 1.5 Search filters rows/sections via `hidden`; `<mark>` highlight in labels; "No settings match" status; Escape clears a non-empty query first.
- [x] 1.6 Tab trap skips elements inside `[hidden]`; initial focus unchanged (Theme / Close when read-only).
- [x] 1.7 Integrity-ack I-1 as its own commit.

Checks: `just ui-check` (`settingsIndex.test.ts`, `SettingsPanel.ia.test.tsx` red → green; every existing settings test green except I-1), `just guard`.
DoD: acceptance green; `git diff --stat` only allowed files; no new dependency.

## 52-2 — Row grid, switches, swatch

Allowed files:
- `ui/src/components/settings/SettingRow.tsx`
- `ui/src/components/settings/SettingsPanel.tsx`
- `ui/src/components/settings/ClustersSection.tsx` (only `CLUSTERS_EMPTY`, OQ-3)
- `ui/src/components/settings/SettingsPanel.groupColors.test.tsx` (ONLY the I-3 replacement)

Tasks:
- [x] 2.1 `SettingRow` grid per D5: label + hint `<p>` · control column (12.5rem) · fixed chip/reset slot; `data-testid="setting-row-<key>"`; `extra` on a full-width second row.
- [x] 2.2 Typed-delete and Windows-shell hints move into their rows (same ids, `aria-describedby` intact).
- [x] 2.3 Switch styling for the 6 boolean rows (native checkbox, `data-switch="true"`, no `role="switch"`).
- [x] 2.4 Remove the Tab colors swatch; I-3 as its own commit.
- [x] 2.5 Modal size + nav width per D5. `CLUSTERS_EMPTY` → "No clusters found. Add a kubeconfig file, then reload contexts." (OQ-3; G1 copy fix: no "set KUBECONFIG, then reload", the env is read at launch).

Checks: `just ui-check` (`SettingsPanel.controls.test.tsx` red → green, all existing settings tests green except I-3), `just guard`.

## 52-3 — Empty state

Allowed files:
- `ui/src/components/shell/EmptyMain.tsx` (NEW)
- `ui/src/components/shell/ClusterBanner.tsx`
- `ui/src/App.tsx` (only: the `MainPlaceholder` branches for `pinned === null` at ~5864–5878 → `<EmptyMain …/>`; the footer unbound branch ~6655–6662 and its `|` separator; the `import`)
- `ui/src/App.stickyns.test.tsx` (ONLY the I-2 replacement)
- `ui/src/components/shell/ClusterBanner.test.tsx` (ONLY the I-4 replacement, added at G1)
- `ui/src/App.window.test.tsx` (ONLY the I-5 replacement, added at G1)

Tasks:
- [x] 3.1 `EmptyMain` per D6 (loading / contexts / none), CTAs wired to `focusPicker` / `reloadContexts`.
- [x] 3.2 `ClusterBanner` renders `null` when unbound; bound button unchanged.
- [x] 3.3 Footer: no unbound text/dot; separator only with an item.
- [x] 3.4 I-2, I-4, I-5 as their own commit(s) (`[integrity-ack]`).
  - Note: `MainPlaceholder` removed from `ui/src/App.tsx` (outside the listed scope but required — `noUnused` fails if kept; see EVD-3).

Checks: `just ui-check` (`App.emptyState.test.tsx` red → green; every existing App/ClusterBanner test green except I-2, I-4, I-5), `just guard`.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/settings/settingsIndex.test.ts` (+ stub `settingsIndex.ts`) | 52-1 | the stub throws "not implemented" / exports empty arrays |
| `ui/src/components/settings/SettingsPanel.ia.test.tsx` | 52-1 | no nav landmark, no search box, no `<mark>`, no section headings |
| `ui/src/components/settings/SettingsPanel.controls.test.tsx` | 52-2 | no `setting-row-*` test ids, no `data-switch`, swatch still rendered, hint outside its row |
| `ui/src/App.emptyState.test.tsx` | 52-3 | "No cluster" appears 4×, no CTA, loading shows the placeholder |

Not covered by red tests (implementer-owned, report in the PR): scroll-spy active section while scrolling (jsdom has no layout), visual column alignment, narrow-viewport behaviour.

> Verification note: the red state was written but NOT executed by the planner (`ui/node_modules` is absent in this worktree). The implementer's first step is to run the four files and confirm they fail for the stated reason before writing code; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it.

## Verification (all slices)
`just ui-check` · `just guard` · manual check deferred with the evidence (DECISIONS #32).

## Definition of Done
- [ ] Acceptance + existing tests green except the three listed acks; `just ui-check` / `just guard` green
- [ ] No new dependency, no new IPC, no new setting key, nothing persisted or logged
- [ ] PR from template: AI disclosure + Zone C; evidence deferred (#32)

## Open questions (each with a recommendation)

1. **Nav model: scroll-spy (all sections mounted) vs the mockup's one-section-at-a-time.** Recommend scroll-spy (D1): keeps state and ~40 existing tests; visual difference is small.
2. **Nav buttons are Tab stops** (≤ 7) because the custom trap cannot exclude buttons. Recommend accept; a later change can make the trap honour `tabindex=-1` and give the nav a roving tabindex.
3. **`CLUSTERS_EMPTY` points to "Settings › Kubeconfig", which does not exist.** Recommend fix the string in 52-2 (no test pins its value; the only use is `ClustersSection.tsx:203`). A real kubeconfig page would be a new feature — not here.
4. **Switch unification.** Native checkbox styled as a switch here vs the button `Switch` in `ClustersSection`. Recommend keep both for now; unify in a follow-up that also updates the tests querying `checkbox`.
5. **Titlebar repetition.** After this change only `banner-pill` says "No cluster" (banner null, footer empty, main heading reworded). Recommend accept; if the maintainer wants zero repetition in the titlebar too, drop the pill's unbound text and let the main CTA carry the state — that needs ~5 more test acks (`App.authwait.test.tsx` reads the pill).
6. **Search scope:** label + hint only (no values, no section names). Recommend keep; section-name matching is a one-line follow-up.
