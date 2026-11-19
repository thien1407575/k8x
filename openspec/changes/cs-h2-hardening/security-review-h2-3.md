# Security review — CS-H2-3 (CSP base-uri/form-action/object-src 'none')

Reviewer: security-reviewer subagent (model fable), commit 040f546.

VERDICT: APPROVE — no Critical/High/Medium/Low findings.

- Pre-H2 CSP byte-identical and first; tail exactly `; base-uri 'none'; form-action 'none'; object-src 'none'`.
- FROZEN_CSP integrity-ack: value + doc comment only; assertion and app.security allowlist unchanged.
- Reviewer re-ran nextest hardening_h2 + packaging: 57/57 pass.
- All three forms call preventDefault first; no other form/object/embed/base/iframe/navigation use in ui/src.
- Tauri rewrites only script-src/style-src/connect-src; the new directives do not interact.

Informational: I-1 the preventDefault rule is docs-only (fails closed; vitest/eslint pin is a follow-up);
I-2 runtime console check (EVD-H2-3) deferred to the demo (DECISIONS #32).

Reviewed-Commit: 040f546
