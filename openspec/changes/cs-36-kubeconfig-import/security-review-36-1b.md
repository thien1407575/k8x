# CS-36 slice 36-1b — Zone A re-check (Fable)

Reviewer: Fable `security-reviewer` (read-only; transcribed by Opus 2026-11-27, DECISIONS #41)
Scope: `git diff 8db095e4..2596b691` against security-review-36-1.md S1-S10. No build or test run by the reviewer; `cfg(unix)` paths not compiled (Linux CI required).

## Verified

- S1 "data wins": kube-client 5.0.0 `load_from_base64_or_file` (`config/file_config.rs:739-750`) never reads the file when `*-data` is present; all three loaders and `ExecAuthCluster::try_from` use it. `ReloadingVerifier` re-reads only `root_cert_file` (in-cluster only), so keeping the canonical path next to the data is safe.
- `tokenFile`: canonical path only; kube-client re-reads it (`client/auth/mod.rs:127,153`); T13 residual text accurate.
- S2/S6: O_NONBLOCK constants correct (Linux generic `0o4000`, Apple/BSD `0x4`); fallback 0 equals pre-fix behaviour and only applies to non-k8x targets. Handle-metadata size/budget checks in place; post-open `is_file` kept.
- S3, S5, S7, S9 fixed. S4 `idp-certificate-authority` refusal works (fails closed); its comment is inaccurate (N5).
- No new `unwrap`/`expect`/`panic!`/`unsafe`/logging. Residual (d) leak-free as traced: `client_key_data` is `SecretString`, `ParsedFile` has no `Debug`/`Serialize`, no production serialization of `Kubeconfig`, IPC types carry no data fields.

## Findings (`crates/k8x-kube/src/kubeconfig/sources.rs`)

| Id | Sev | Where | Issue | Fix |
|---|---|---|---|---|
| N1 | LOW (S1 not fully closed) | `read_reference` ~:733-742, `pin_references` ~:777-828 | A failed load-time read leaves `*-data` unset and kube-client reads the canonical path at connect (pre-fix behaviour). A folder writer can force it: >1 MiB, FIFO / non-regular, missing, non-UTF-8 path, timeout, or exhausted budget (N2). kube-client's read is uncapped and blocks on a FIFO. | Fail closed: a contained CA / cert / key reference with no inline data that cannot be pinned makes the context unavailable (`FileReferenceNotAllowed`), via a private unpinned-name set on `ParsedFile` consulted by `refusal` (no frozen-interface change). Tests: oversize, FIFO, missing. |
| N2 | LOW (availability) | `pin_references` → `read_file_capped` :670-731 | Reference reads share the global budget (256 files, 16 MiB) with no de-duplication; a legitimate 100-file folder with 3 refs each goes `OverLimit`, and with N1 fixed loses contexts. | Cache pinned bytes per canonical path within a load; separate reference count/byte budget. Test: many refs to one file cost one read. |
| N3 | LOW (trust display) | :1635-1636 | `programs.truncate(16)` after a name sort, with no `truncated` field, can hide an interpreter program from the trust block (C2 regression). | Interpreters first + de-duplicate by name before truncating; 36-3 shows `ProgramDetails.truncated`. Test: interpreter survives truncation. |
| N4 | LOW (pre-existing) | `read_reference` ~:735, `tokenFile` branch | References do not require `nlink <= 1` (folder children do); `tokenFile` is not inspected at load. | Unix: `nlink() <= 1` in `read_reference`; `tokenFile` `lstat` at load (regular, not link-like, `nlink <= 1`, within cap) else `FileReferenceNotAllowed`. |
| N5 | NIT | :1153, design T13 | Comment claims kube-client oidc reads the IdP CA; false for 5.0.0. | Reword as defensive. |
| N6 | NIT | `open_for_read` :651-660 | The FIFO test does not exercise O_NONBLOCK. | In-module `cfg(unix)` test: FIFO with no writer returns promptly. |
| N7 | NIT | `pin_references` key branch | Key bytes / base64 not zeroized (kube-client same). | Backlog CS-H2. |

## Rulings

1. S1 closed on the happy path; the silent fallback (residual b) is not acceptable → N1. `tokenFile` leaf-swap residual accepted with the N4 load-time check.
2. O_NONBLOCK fallback 0: safe. Network-mount hangs remain → 36-2 condition 2 (caller-side timeout releasing `ReloadGate`) stands.
3. Residual (d): accepted; 36-2 must not serialize or log what `connectable` returns.
4. S4 remainder (`tls-server-name`, plain `http://` server): accepted as v1 residual, no new `ContextFlag`; record in design §4 (T12), backlog CS-H2. `as` / `as-groups` remain the earlier residual.
5. No regression to earlier "checked, no finding" items apart from N3.

## Conditions

security-review-36-1.md conditions 2-4, 6, 7, 9 unchanged. Added: N1, N2, N4 fixed with tests before 36-2 merges (done as Zone A 36-1c, before 36-2 starts); N3 before 36-3 renders the trust block; S4 residual text in design §4; Linux CI green on `cs36_s1_*` / `cs36_s2_*`. N5-N7 backlog (N5, N6 cheap: fold into 36-1c).

VERDICT: APPROVED_WITH_CONDITIONS
Reviewed-Commit: 2596b691
