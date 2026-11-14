# Security review — cs-06b-2c-2 (Zone C)

Reviewer: security-reviewer subagent (static review of `3017b63..f19a315`). **Verdict: APPROVE.**

## Closed
- **LOW-1:**
  - `parseFilter` rejects C0, DEL/C1 and bidi characters in typed and pasted input, before tokenizing, with the fixed message and no echo.
  - The only exception is a `\`+newline line continuation outside quotes, kept for the frozen cs-06b-1 paste test. No control character can enter an accepted AST.
  - "Copy as kubectl" refuses to copy when `appliedText` does not parse; there is no broader fallback.
- **LOW-2:** `bufferPending` freezes at `MAX_PENDING_BATCHES` (10 000). The warning count is always above the limit.
- **Namespace picker:**
  - The list comes from the cache only, validated and capped at 200. At most 6 namespaces can be selected.
  - Manual entry is checked for length and DNS-1123 before use. Labels are text nodes only.
  - Selecting 2 or more namespaces goes through the existing `-n a,b` path. Selecting 1 uses `workbench.switchNamespace`.
  - No new registry commands and no context change (DECISIONS #34).
- No new deps, no innerHTML, no `style=` from cluster data, no logging.

## Follow-ups
- **Before CS-20 (agent/MCP callers):**
  - The `workbench.switchNamespace` handler (`App.tsx` ~1726) must validate `args.namespace` with `isValidNamespace` itself.
  - NamespacePicker should re-validate its seeded `checked` state.
- **Test flake:** `src/lib/logs/search.hardening.test.ts` ("worst-case two-quantifier patterns", 1 s wall budget) fails under full-suite load (1013 ms) and passes alone. A de-flake ruling is needed; it changes an existing test, so it needs `integrity-ack`.
