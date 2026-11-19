# Feature — cs-13-monaco-schema

## User need

TASKS CS-13 / 09-3 and P1 close-out (DECISIONS #42): editing a manifest should feel like an IDE: autocomplete the fields, see errors while typing, read field docs, and get the same for custom resources. Today it is a textarea.

## Behaviour

1. Opening a manifest (Pod today; any kind from the generic table after 13-7) loads a Monaco YAML editor (lazy chunk) with the kind's schema from the bound cluster's OpenAPI v3.
2. Typing shows completions (field names, enums), inline validation markers, hover docs (plain text).
3. A small chip beside the editor note shows the schema state: loading, `Schema: Deployment (apps/v1)`, `Schema: Widget (CRD example.io/v1)`, `Schema unavailable`, `Schema too large - validation off`.
4. The schema is advisory. Review/Apply behave exactly as in CS-09: server dry-run (Strict) decides.
5. Secrets: no schema, masked, read-only (unchanged).
6. If Monaco cannot run (jsdom, mock mode, load failure) the textarea editor of CS-09 is used unchanged.
7. CLI: `k8x schema <resource> [--context c]` prints the kind's schema JSON (CLI-first surface; same Rust function).

## Out of scope

diffEditor, comment-preserving round trip, multi-doc YAML, Secret reveal/edit, MCP `explain`, schema prefetch, schema-driven forms.

## Acceptance

`specs/yaml-schema/spec.md`; red tests: `crates/k8x-kube/tests/openapi.rs` (10), `ui/src/lib/schema/schemaEntry.test.ts` (7), `ui/src/lib/schema/schemaCache.test.ts` (8). Tests for 13-2, 13-2c, 13-5, 13-6, 13-7 are written in a follow-up planner pass (DECISIONS #47 rule 3) before each line is armed in the queue.
