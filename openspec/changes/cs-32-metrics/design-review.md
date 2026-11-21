# CS-32 G1 design review
VERDICT: APPROVED
Reviewed-Commit: a7efc36


- Date: 2026-11-21; reviewed commit f3f2e6e (spec a7efc36, reds fa84a0e, G1 answers d56c54c, IA-32-2-a f3f2e6e)
- Red check (Opus): `cargo test -p k8x-kube --test prometheus` = 3 passed / 34 failed (the 3 are guards by design)
- Design / ui-ux / mockup: Opus self-approved (DECISIONS #52)

Security-Design-Review: APPROVED-WITH-CONDITIONS (claude-opus-5-5, security-reviewer)

## Conditions (binding on 32-1 / 32-2; implementer adds NEW tests, never edits READ-ONLY ones)
- C1 (MED) `fetch_history` (and every pub entry point taking a `PromTarget`) re-validates first: `parse_target(&t.to_spec())? == *t`,
  else `Err(IpcValidation)` before any path is built. Net test: struct fields with `/`, `..`, extra `:` -> `Err`, 0 requests.
- C2 (LOW) `FetchError::Kube` maps ONLY through `classify_prom_error` (never `map_kube_error`/`status_reason_token`). Net test: hostile 4xx
  with matching `code` and MARKER in `reason` + `details.*` -> MARKER absent from PromHistory JSON, Debug and any IpcError.
- C3 (LOW) decode keeps a point only if `t` > previous kept `t` (strictly increasing; duplicates/out-of-order dropped); pinned by a new test.
  32-3 chart tolerates finite extremes (e.g. 1e308) without NaN coordinates.
- C4 (LOW) design §6 residual (4): a manual target may name an ExternalName or selector-less Service -> blind fixed-path GET from the
  API server; the chosen Service sees queried namespace/pod names. Accepted residual (user's own RBAC, fixed path, response to the user only).
- C5 (NIT) `validate_pod_history_request` never echoes `target` (field name only).
- C6 (NIT) 401 hint mentions expired credentials as well as RBAC; numeric port with a leading `0` rejected (canonical form).
