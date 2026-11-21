# cs-33-helm-topology — G1 design review


VERDICT: APPROVED
Reviewed-Commit: dddda74 (last design-doc commit; re-bound by Opus 2026-11-21: design.md changes since aee318b are only the G2-33-2b MED-1 read-cap amendment ce9dfb7 and the frozen-surface record dddda74, both reviewed by security-reviewer on Fable 5.2 in G2-33-2b; plus the 33-3 split G1 answers in tasks.md; previous: aee318b, 33-2 planner pass: argv table §1.3a, frozen additions §1.3b/§3, topology rules 9–12 — reviewed by Opus 2026-11-21, consistent with A1–A10 and G2-33-1; previous: 7eb1668)
Security-Design-Review: APPROVED (security-reviewer agent, at c504222; verdict APPROVED-WITH-CONDITIONS — conditions below are binding amendments to design.md)

Reviewer verified: only Zone A edit is cs-33a's one line in `crates/k8x-app/Cargo.toml`; custom commands are not ACL-gated (no `permissions/`, bare `tauri_build::build()`); topology wire types carry no label/spec values; Secrets refused in multidoc; context from `resolve_cluster`; env scrub closes `HELM_KUBE*`/`HELM_DRIVER`/`KUBE*` overrides.

Opus self-approves `ui-ux.md` + `mockup.html` (DECISIONS #52), subject to A2 (no Redacted toggle in the UI).

## Binding amendments (override design.md where they conflict)

Slice 33-1 (applies now):
- **A9 (N2)** `topology_for` calls `validate_namespace` first; a list response with a non-empty `metadata.continue` puts that kind in `unavailable` (no frozen-type change).

Slice 33-2 (must be reflected by the 33-2 planner follow-up in its red tests; 33-2 must not start without them):
- **A1 (H1, HIGH)** `mask_manifest`: a document whose `kind` is `List` or ends in `List`, or that has a top-level `items` array, is replaced by the placeholder (fail closed). Output is always re-serialized from the normalized value, never from the slice text. Tests: List holding a Secret, nested `items`.
- **A2 (M1)** `ValuesDetail` has a single variant `Structure` (the `Redacted` mode is dropped; Q4 answer superseded). UI shows structure only.
- **A3 (M2)** `prepare_rollback` / `prepare_uninstall` read the target (rollback) / current (uninstall) manifest via `mask_manifest` and `HelmPlan` carries a static summary: object count per kind, count outside the release namespace, count cluster-scoped, `rbac: bool`. The dialog shows it; `to_chart`/`to_status`/`description` are rendered as labelled text. New residual **R5**: forged release records by a Secret-writer in the release namespace — mitigated by the summary, accepted.
- **A4 (M3)** Mutations pass `--timeout=<MUTATE_TIMEOUT − 15 s>`, are NOT cancelled on window close (finish, result discarded); only reads poll the cancel flag. A busy concurrency slot rejects `execute` with a reason BEFORE the ticket is consumed (no queueing).
- **A5 (L1)** `scrub_env` sets `HELM_NO_PLUGINS=1` and rebuilds `PATH` from absolute entries only; also passes `ComSpec`, `PATHEXT`, `windir`, `ProgramFiles`, `ProgramFiles(x86)`, `ProgramData`, `SSL_CERT_FILE`, `SSL_CERT_DIR` (exec-plugin availability; no override of the pin). Tests both directions.
- **A6 (L2)** 33-2 planner freezes a per-`HelmOp` exact argv table in design.md (`--output=json` for list/history/get values, `--max=`, `--revision=`, `--all`, release after `--` or validated no leading `-`); tests compare the whole argv.
- **A7 (L3)** Runner drains stdout and stderr concurrently; stderr keeps the first 64 KiB for classification and discards the rest to EOF.
- **A8 (L4, L5)** Rust enforces: no batch ticket unless every document is Ready/Deferred; uninstall `typed_name` exact match; rollback risk = Destructive.
- **A10 (N1)** No new file name in cs-33 may contain `redact` (zones.toml `*redact*` glob = Zone A).

## Residuals

R1 context drift — MED, accepted by Opus as best-effort (#35 class); **needs maintainer acceptance before 33-2b merges** (reported). R2/R3/R4 — LOW, accepted. R5 — see A3, accepted.
- **R1 accepted by maintainer 2026-11-21** ("approve r1"); 33-2b merge is no longer blocked by R1.
