# CS-38 — G2 whole-change review

VERDICT: APPROVED

Scope: `git diff ai/cc/p1-integration...HEAD` (51 files, ui/ + this change dir). `pnpm exec vitest run` (ui): PASS (387 files / 3806 tests green).

## Checked (no issue)
- Conformance to design + G1 design-review: 25 icons + `IconButton` (frozen interface, safe gate via aria-disabled + aria-describedby, spread-before-computed attributes, `ICON_BUTTON_SAFE` parity); 38-2..38-5 conversions follow design 4.1; K-class buttons untouched; `Columns`/`Namespaces`/BulkBar/Reveal stay text per OQ rulings.
- R-38-G1-1: `port-forward` appears once in `ICON_NAMES` (right after the original 13) with the CS-39 drawing unchanged (only the trailing comment differs); Service/ObjectBody port-forward buttons use it.
- Files: only `ui/` and `openspec/changes/cs-38-icon-actions/`; no `bindings.ts`, `package.json`, lockfile, Rust or `zones.toml`; no new dependency, no new inline `<svg>` in components.
- a11y: `IconButton` always sets `aria-label={label}` (required prop) and default `title`; text variant keeps visible text; `aria-pressed`/`aria-expanded`/`disabled`/`data-testid` pass through `rest`; native `<button type="button">` keeps keyboard activation and focus ring; safe buttons stay focusable (#55).
- Integrity-ack commit 4c5b47d touches exactly 4 test files and only the I-2 (PodsTable.logs), I-3 (InspectorView.podSpec), I-4a (NewTerminalButton, both lines), I-4b (App.newTerminal) assertions. Each replacement matches tasks.md (aria-label name check + empty textContent + svg[data-icon]) and is sanctioned; the name checks are preserved or strengthened, nothing else weakened. Earlier I-1/I-2(icons) acks (50c0c0f, Icon.test) are sanctioned by G1.
- Planner acceptance tests (`IconButton.test`, `Icon.cs38.test`, `iconActions.test`) not edited by implementers after the red commit.

## Findings (none blocking)

| id | severity | file:line | issue | fix |
|---|---|---|---|---|
| G2-38-1 | NIT | ui/src/components/inspector/object/ObjectBody.tsx (where `ROW_BUTTON` was removed, ~line 274) | Leftover double blank line after removing the constant (prettier would flag). | Collapse to one blank line. |
| G2-38-2 | NIT | ui/src/components/icons/IconButton.tsx (`safe` branch) | When `safe` is set, a passed `onClick` is silently ignored (by design, matches old gate); not documented on the prop. | Add one line to the `safe` JSDoc (optional, CS-H2). |

Counts: BLOCKER 0, HIGH 0, MED 0, LOW 0, NIT 2.
