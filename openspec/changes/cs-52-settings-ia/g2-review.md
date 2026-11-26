# CS-52 G2 review

Scope: `git diff ai/cc/p1-integration...HEAD` on branch ai/cc/cs-52-settings-ia (slices 52-1, 52-2, 52-3; merge 935db44 from p1-integration excluded).
Spec: openspec/changes/cs-52-settings-ia/ (tasks, design, design-review binding conditions).

## Conformance
- Only ui/ and openspec/changes/ touched. No package.json, pnpm-lock, bindings.ts, api.ts, Rust or zones.toml change. No new dependencies, no new IPC, no new setting key.
- All tasks.md items 1.1-1.7, 2.1-2.5, 3.1-3.4 are ticked and match the code (settingsIndex pure module with no regex from the query; sections with h3 and data-section; header title/search/Close; nav with aria-current; search via hidden + mark; Escape clears query first; Tab trap skips [hidden]; row grid with data-testid and hint paragraphs; native checkbox switches with data-switch; swatch removed; modal size and nav width per D5; CLUSTERS_EMPTY G1 copy; EmptyMain three branches; ClusterBanner null when unbound; footer separator only with a connection item).
- G1 binding conditions: 52-3 landed after 52-2 and merged the current p1-integration tip (935db44); each ack in its own `[integrity-ack]` commit (I-1 91746a07, I-3 80383ba0, I-2/I-4/I-5 d8ee71eb); CS-36 overlap items are for CS-36 docs, not this change.
- Allowed files respected per slice. Declared scope deviation: `MainPlaceholder` removed from App.tsx (unused after EmptyMain, noUnused would fail), recorded in tasks 3.4 and EVD-3. Accepted.

## Test integrity
Pre-existing tests edited: SettingsPanel.focus (I-1, I-1b, I-1c), SettingsPanel.groupColors (I-3), App.stickyns (I-2), ClusterBanner (I-4), App.window (I-5). Every edit matches its declared replacement text in design.md; I-1b/I-1c were ratified at the G1 rebind (167f400). No assertion weakened or deleted outside a declared ack. The planner-owned red files were not modified.

## Code quality
- No `any`, no console logging, no dangerouslySetInnerHTML in non-test code. Search text and labels rendered as React text nodes.
- a11y: search has an accessible name, nav is a labelled landmark with aria-current, sections use aria-labelledby, switches remain native checkboxes, CTAs are text buttons with focus ring and h-7.

## ui-check
`just ui-check` at 4fc5df10: tsc and eslint clean, vitest 455 files / 4687 tests passed.

## Findings
- BLOCKER: none
- HIGH: none
- MED: none
- LOW: The `<mark>` highlight mapping is duplicated in SettingRow.tsx and in the Tab colors h4 in SettingsPanel.tsx; extract a small `HighlightedText` helper.
- LOW: Nav buttons are Tab stops (OQ-2); a roving tabindex plus a trap that honours tabindex=-1 would shorten the cycle.
- NIT: SettingsPanel.tsx wraps ClustersSection in a bare `div data-section="clusters"` without the `settings-group-clusters` test id the other sections have.
- Manual checks deferred (EVD policy #32): scroll-spy while scrolling, visual column alignment, narrow viewport.

## Deferred to CS-H2
The two LOW items and the NIT above.

VERDICT: APPROVED
Reviewed-Commit: 4fc5df10
