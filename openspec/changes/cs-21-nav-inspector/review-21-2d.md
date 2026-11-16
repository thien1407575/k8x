# Review 21-2d — object sections (Zone C)

- Reviewer: Sonnet code-reviewer (2026-11-16), ratified by Opus (interactive 060af4bf).
- Diff: 1b11d8d..4c39eee (b206361 green + 4c39eee evidence EVD-14/15).
- Gates: pipeline PASS (worker DONE, new commits, clean tree); `BASE_REF=ai/cc/p1-integration just guard` rc 0, test-integrity OK; `VITE_K8X_DEMO=1 pnpm build` OK; vitest inspect+inspector 208/208; tsc clean.

## Verdict: APPROVE

- Scope: only allowed files; no test, bindings.ts, demo.ts or dependency changes.
- Rulings OQ-i..n followed (demo owner refs cheap only; owner resolution via discovery + registry `view.showResource`, unknown owners plain text; UID only; native details).
- Security: Secret/ConfigMap keys only (values never read); cluster strings as text nodes; tree caps (depth 6 / 200 nodes / 512 chars) enforced; `__proto__` stays data; managedFields excluded at any depth.

## Follow-ups (not blocking; carry to CS-H2 / next UI slice)
- MINOR: generic tree keys are not passed through `displayText`/length cap (values are). Bidi/control chars in hostile CRD keys could reorder a row visually; still text nodes, no injection.
- MINOR: joined rows (selector, Node capacity/addresses) truncate at 512 as a whole, not per item (cosmetic).
- NIT: tree "… N more" counts only node-cap drops, not depth-cap drops (as pinned).

## Opus ratification
OQ-i..n provisional rulings (1b11d8d) stand; maintainer ratifies in the CS-21 batch.
