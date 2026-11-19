# CS-13 G2 review (DECISIONS #46) — round 2 after fix round

Reviewer: Sonnet security-reviewer (headless tick 2026-11-20), Opus accepts.
Head: b44d034. Verdict: **APPROVE-WITH-NITS** (0 BLOCKER/HIGH/MED).

Round 1 finding M1 (per-GV document fetch via CappedGet::List mangled `?hash=`) is fixed:
`CappedGet::Plain` (discovery.rs fetch_capped) keeps the exact validated target; caps (16 MiB, 20 s)
still apply; tests/openapi_fetch.rs pins `hash=ABC123`. Test edits under IA-13-2-a/13-3-a/13-5-a/13-2c-a
are additive; no weakened assertions seen.

Checked clean: size/depth caps (openapi.rs L27-45, L630, MAX_JSON_DEPTH 512); Secrets refused by
`schema_gate` before any lookup/fetch; index URL validation (no absolute URL, no `..`, static errors);
`resource_schema` IPC validates input then F1 `resolve_cluster` (window_f1_guard RESOLVED 25), read-only,
no auto-connect; logging = cluster/GVR/status only; no unwrap/expect/panic/unsafe in prod paths;
CSP unchanged (no unsafe-eval, local `?worker` bundles, `enableSchemaRequest: false`);
deps = monaco-editor 0.57.0 + monaco-yaml 5.5.1 exact pins (maintainer Q1).

Deferred to CS-H2:
- NIT-1 openapi.rs ~313: comment that the Secrets probe is core `v1/secrets` only (Secrets are core-only).
- NIT-2 tauri.conf.json:25: document that `worker-src blob:` + `style-src 'unsafe-inline'` are accepted for Monaco.
- LOW-1 ui schemaCache.ts: confirm per-cluster schema cache eviction on disconnect/window close (hygiene; no secrets).
