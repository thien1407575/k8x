# cs-13-monaco-schema — Monaco YAML editor with cluster OpenAPI schema (validate + autocomplete, incl. CRDs)

Change id `cs-13-monaco-schema`. Planner: Claude (task-planner, Sonnet), 2026-11-19, base `ai/cc/p1-integration` (`8b5df4b`). Closes TASKS row CS-13 and slice 09-3 (P1 close-out, DECISIONS #42; Monaco + schema were deferred by #39).

## Why

The YAML editor of CS-09/09b is a `<textarea>` + TS line diff. Users get no autocomplete, no inline validation, no field docs, and CRs of CRDs get nothing at all. PLAN ADR-007 and section 7 fix the direction: Monaco + `monaco-yaml`, JSON Schema derived from the cluster's own OpenAPI v3 (right version, includes CRDs), cached per cluster.

## What (vertical slices, CLI-first)

1. `k8x_kube::openapi` (Zone B): fetch `/openapi/v3` + one group-version document (capped), convert ONE kind into a self-contained, allowlisted, size-bounded draft-07 schema; `KindSchema` DTO.
2. IPC `resource_schema(clusterId, group, version, resource)` (Zone B) + `k8x schema` CLI command (Zone C) as the CLI-first surface (also the future source for the MCP `explain` tool, DECISIONS #33, on hold).
3. UI lib (Zone C): per-cluster/GVR cache, schema entry builder, status chip model.
4. Editor (Zone B, dependency-gated Q1): lazy `MonacoYamlEditor` behind a `CodeEditor` seam with the textarea as fallback (tests, mock mode, jsdom).
5. Wire into `ManifestEditor` (Zone C): schema loading, status chip, Secrets stay masked + read-only; enable the editor for any kind from the generic table so CRDs are reachable.

## Decisions already binding

- DECISIONS #39: Monaco/CS-13 after P1; #42: part of P1 close-out; #46: two gates, red tests first.
- ADR-007: Monaco as a lazy chunk (JS core <= 400 KB gz); `monaco-yaml` + OpenAPI-derived schema.
- Server stays authoritative: the schema is advisory (markers only). It never blocks Review/Apply; `fieldValidation=Strict` dry-run (CS-09-1) is unchanged.

## Out of scope

Monaco `diffEditor` for dry-run diff (TS line diff stays; follow-up), comment-preserving round trip (CS-09b Q2), multi-doc YAML (P2-5), Secret reveal/edit, YAML schema for `settings.json` (CS-07), LSP, Helm values schema, schema-driven forms, MCP `explain` tool (on hold), prefetching schemas for all kinds.

## Open questions

See design.md section 8 (dependencies Q1, CSP Q2 need the maintainer).
