# G2 review — CS-45 target affordance (Zone C)

Date: 2026-11-26 · Reviewer: Claude Opus (ops tick), Sonnet conformance pass · Diff: `ai/cc/p1-integration...HEAD` (25 files, +632/-32)

**VERDICT: APPROVED** — no fix round.

- Conformance: 45-1 (design §1-§4: `--spacing-hit`, additive IconButton constants keeping `h-6 w-6`, RowMenuButton visible at rest `opacity-60` + `focus-visible:opacity-100`), 45-2 (§6-§7: frozen mono regex, sidebar `border-fg` marker, `rounded-sm` kind marker), 45-3 (R-45-G1-1 respected: no `inspector/**` edits). All files inside the tasks.md allowed lists; no App.tsx/bindings/api/package/TASKS/crates/zones edits; no new deps.
- Integrity-ack: none — no pre-existing test modified.
- Verification: pipeline 45-3 verifier PASS (fresh run, 2026-11-26 16:35); merge row re-runs `just ui-check` on the merged tree.
- To CS-H2 (non-blocking): LOW `ResourceTable.tsx:166-171` `MONO_COLUMN_RE`/`isMonoColumn` declared between import lines (move below imports); MINOR cs-45 `ui/node_modules` junction resolves to cs-46 (reinstall in worktree).
