# CS-36 slice 36-1 — Zone A security review (Fable)

Reviewer: Fable `security-reviewer` (read-only; transcribed by Opus 2026-11-27, DECISIONS #41)
Scope: `git diff 53f7639f..96dbdeda` (36-1 implementation bb30058, cb0ee44, d0c08ef, be55e89 + Opus test fixes 96dbdeda), against design.md §2-§4 (T1-T18), design-review.md (C1-C6, F1-F5, Items for G2), security-design-review-r2.md.
Method: read-only. Not run by the reviewer: tests, `cargo deny`, `just check`, `just guard`, compile of `cfg(unix)` paths; serde-saphyr budget internals taken from design §1.1. kube-client 5.0.0 source was read (AuthInfo, `tokenFile` rename, `RefreshableToken::File`, gcp `cmd-*`).

Result: no HIGH. One MED (S1) and one LOW/MED (S2) must be fixed before 36-2 merges.

## Findings (paths: `crates/k8x-kube/src/kubeconfig/sources.rs`)

| Id | Sev | Where | Issue | Required fix |
|---|---|---|---|---|
| S1 | MED | `remap` :728-759, `reference_ok` :506-514, `connectable` :1557-1565 | Containment is checked on the canonical path at load, but kube-client receives the non-canonical `shown_dir.join(rel)` and re-resolves it at connect (G2 item "canonical paths reach kube-client unchanged" not met). A writer to a folder source can swap a reference for a symlink to an outside secret after load; `tokenFile` is re-read on every refresh and sent as a bearer token. | Before 36-2 merges, for extra files: (a, preferred) read CA / client cert / client key through the capped, contained reader and hand kube-client inline `*-data`, store the canonical path for `tokenFile`; or (b, minimum) write the canonical path that passed `reference_ok` into all four fields. 36-2 calls `load_merged_with` + `connectable` fresh on every connect (no cached `MergedKubeconfig`). Record the `tokenFile` leaf-swap refresh residual in design §4 T13. Unix test: reference swapped for an out-of-dir symlink after load. |
| S2 | LOW/MED (availability) | `read_file_capped` :602-612, `ReloadGate` :366-421 | `fs::metadata` / `File::open` can block forever (FIFO swapped in, dead network mount); `LOAD_TIMEOUT` is checked only between files; the hung load keeps its `ReloadTicket`, so all later reloads are refused for the process lifetime. | Before 36-2 merges: on unix open with `O_NONBLOCK` via `OpenOptionsExt::custom_flags` (no `unsafe`, no new dep), keep the post-open `is_file` check. 36-2 wrapper: caller-side timeout around the `spawn_blocking` load that releases the gate on timeout. |
| S3 | LOW | `programs_of` :809-829, `basename` :766-772 | `ProgramInfo.env_names` reported verbatim (no sanitize, no count/length cap, even for names failing the charset rule); `basename` strips control chars but not bidi / zero-width. Feeds the trust block. | Pass `name` and `env_names` through `sanitize` and cap with `PROGRAM_DETAIL_MAX_*` (or drop names failing `[A-Za-z0-9_]+` and report a count). In 36-2, before 36-3 renders them. |
| S4 | LOW | `refusal` :949-1003, `flags_of` :774-800 | Not contained / not flagged: oidc `idp-certificate-authority` (auth-provider config), `tls-server-name`, plain `http://` server, `as` / `as-groups` impersonation (carried from r2 M1). | Refuse `idp-certificate-authority` on extra files (`FileReferenceNotAllowed`) or apply `reference_ok`; report `tls-server-name` and `http://` server as trust-requiring flags. 36-2, one test row each, or Opus records as accepted residual. |
| S5 | LOW/NIT | `invisible` :1675-1681 | Misses U+061C, U+2028/2029, U+2060-2064, U+00AD, U+180E, tag block U+E0000-E007F. | Extend, or allow-list printable ASCII / alphanumeric. |
| S6 | NIT | :606 | Size pre-check uses path metadata, not handle metadata (`take(1 MiB + 1)` bounds allocation anyway). | `file.metadata().len()` after open, or note in design. |
| S7 | NIT | :833-837 vs :1747 | gcp `arg_count` uses `split_whitespace`; `program_detail` and kube-client use `trim().split(' ')`. | Same split in both. |
| S8 | NIT | :414-420 | `ReloadTicket` dropped without `finish` loses a pending rerun request. | Keep the rerun on `Drop`, or document (next focus event covers it). |
| S9 | NIT | `exec_env_allowed` :881-945 | `KUBE` prefix admits `KUBERNETES_EXEC_INFO` (kube-client sets it itself; low impact). | Explicit denial + table row. |
| S10 | NIT | :506-514 | `starts_with` containment relies on `canonicalize` returning true case on case-insensitive file systems. | CI test with a mixed-case reference on macOS and Windows. |

## Checked, no finding

- Parse limits: `take(1 MiB + 1)` on every read; global file/byte budgets before and after each read; base files, `verified_bytes`, `trust_candidate`, `program_detail` share the capped reader and YAML budget (16 docs, 64 anchors/aliases, 100k nodes, 400k events, depth 32, 100k replayed); enumeration capped at 10,000 entries / 100 files per folder.
- Field coverage: `refusal` checks the deserialized `certificate_authority`, `client_certificate`, `client_key`, `token_file` (the same struct kube-client receives); a `token-file` alias lands in `AuthInfo.other` and is inert; relative paths, `..`, missing canonical dir refused.
- Trust: digest and parse use the same in-memory bytes; canonicalizing after the read cannot grant trust to different bytes.
- `exec_env_allowed`: step order matches §3.7 and F1-F4; malformed env refused; `ConflictingAuth`, gcp `cmd-path` / `cmd-drop-env` handled. `program_ok` refuses empty/control chars, relative-with-separator, in-dir, bare names with `:`, non-drive prefixes on Windows.
- Logging/errors: no `tracing`/`log`/`println`/`eprintln`/`dbg` in the three new modules; `ConnectBlock::into_error` and the `map_*` functions return static text; `MergedKubeconfig` `Debug` prints counts only.
- Single exit: `parsed` is private; `connectable` is the only way a `Kubeconfig` leaves; `connectable`/`describe` share `find_cluster`/`find_user`; `current` comes from base files only.
- Code rules: no `unsafe`, `unwrap()`, `expect(`, `panic!` in production paths; poisoned mutex handled.
- Dependencies: `sha2 = "0.10.9"` added to `[workspace.dependencies]`; already locked transitively, no new package.
- Config crate: lexical validation before FS calls, `deny_unknown_fields`, fail-closed on corrupt/oversized/untrusted trust file, no path or hash echoed; sibling file names from constants only.

## Rulings on residuals

- (a) FIFO / blocking open: accepted for 36-1; fix required before 36-2 merges (S2).
- (b) OneDrive Files-On-Demand children reported as `NotRegularFile`: accepted (fails closed). Workaround in 36-3 copy: add the file as an explicit file source.
- (c) Unix-only code never compiled locally: not final. Linux CI must compile and pass the `cfg(unix)` tests (symlink, hard link, FIFO, `same_file_identity`) before 36-2 merges.
- (d) `cargo deny` RUSTSEC-2026-0600 (kube openssl-tls): pre-existing on p1-integration, not introduced here; triage separately before any release.
- (e) Integrity-ack label: required, covering the `sha2` manifest edits, `wire.rs` `source: None`, and the 96dbdeda test edits (`sources_merge.rs` `tokenFile` + `slice::from_ref`; `kubeconfig_trust.rs` raw-string path). All additive or stricter; no assertion weakened.
- N7 (G2 item): `trust_candidate` / `program_detail` accept any deny-list-passing path. Accepted only while both stay `OWNER_ONLY` (condition 6).

## Conditions for 36-2 (binding; checked at the 36-2 review and at G2)

1. S1: canonical or inlined file references for extra files; fresh load on every connect; `tokenFile` residual in design §4 T13; swap-after-load unix test.
2. S2: non-blocking open on unix + caller-side timeout that releases `ReloadGate`.
3. C5 still open: Windows junction / reparse-child test (deferred at `sources_merge.rs:1640`) exists and passes on Windows CI.
4. Linux CI green on the `cfg(unix)` paths.
5. S3: sanitize and cap `ProgramInfo.name` / `env_names` before 36-3 renders them.
6. IPC: all seven commands `OWNER_ONLY`; `trust_candidate` / `program_detail` preferably restricted to configured-source paths; C3 lints present.
7. Agent paths: agent-facing context lists go through `ContextInfo::for_agent`; `ContextMeta.file`, `FileReport.path`, `trust_key` never reach MCP/ACP.
8. S4 rows with tests in 36-2, or recorded by Opus as accepted residuals.
9. Integrity-ack label as in ruling (e).

S5-S10: hardening backlog (CS-H2), not merge conditions.

VERDICT: APPROVED_WITH_CONDITIONS
Reviewed-Commit: 96dbdeda
