# cs-ui-q2 — Type-scale tokens + right-aligned numeric columns (proposal only)

> **SUPERSEDED (2026-11-14, planner):** folded into `../cs-06b-2c-2-autocomplete-views/` (design D-4 type scale, D-5 numeric columns; tests `index.typescale.test.ts`, `numeric.test.ts`, `PodsTable.numeric.test.tsx`, `ResourceTable.numeric.test.tsx`). Do not plan or implement this change separately. The scope below is kept for history; the exact token values and the numeric-column set are fixed in that design.

Deferred from cs-ui-q1 (design.md open question 1; checklist item 8; `docs/vi/design/ui-quality.md` §2).

## Why

Typography is still ad hoc. Only `body font-size: 13px` exists in `ui/src/index.css`, so components set sizes one by one. Numeric columns (restarts, age, CPU/memory, counts) have tabular numerals since cs-ui-q1, but they are left-aligned.

## Scope (Zone C)

- Add a fixed rem type scale with a ratio of about 1.125–1.2 as tokens (e.g. `--text-xs … --text-lg`), compact density, and line heights. Components use the tokens instead of ad-hoc sizes.
- Right-align numeric columns in PodsTable, ResourceTable (server columns whose `type` is `integer`/`number`) and the usage columns. Header alignment must match.
- Tests: token presence and scale ratio (index.css parse), numeric column alignment, and no ad-hoc `text-[NNpx]` in components.
- GUI EVD `deferred (pre-demo)`.
