# CS-36 — G1 design review (Opus)

VERDICT: APPROVED
Reviewed-Commit: f05c24e10b668f465c0c24fe9a2b5265db7d9c74
Date: 2026-11-26
Inputs: security-design-review.md (round 1), security-design-review-r2.md (Fable, round 2), Fable C1 re-check (APPROVED_WITH_CONDITIONS F1-F5), fix round 2 (bad82dc, 65d44d9, 33df9f2), fix round 2b (2ee7cfe, dd65398, 4372cc5)
Previous verdict: CHANGES_REQUESTED at bfe2740 (2026-11-25, open HIGH N1)
Delta after 4372cc5: c7739c1 adds feature.md only (summary of the approved design; no new behaviour, so no security re-review). design-gate.sh binds to the last commit touching feature/ui-ux/design/specs.

## Ruling

All HIGH findings are closed in the design and pinned by red tests:
- H1 (exec/auth-provider without trust) and H2 (cross-file hijack): closed in round 1.
- N1 (`exec.env` steers a trusted bare command): closed by C1, the 7-step `exec_env_allowed` rule (design §3.7). Fable re-checked C1 and gave APPROVED_WITH_CONDITIONS; its conditions F1-F5 are addressed in round 2b (below).

DECISIONS #46 (fail-closed G1) is met: no open HIGH, and no open MED without a pinned test or a named slice-time test.

## Conditions resolved

| Id | Resolution | Pinned by |
|---|---|---|
| C1 (N1, HIGH) | Env allow-list for extra-source exec entries; `ProgramEnvNotAllowed`; absolute program paths held to the §2 lexical rules | `sources_merge.rs` (84-row `exec_env_allowed` table, PATH / LD_PRELOAD / AWS_PROFILE cases) |
| C2 (N2, MED) | `FileReport.programs` summary + on-demand full detail (OQ-13); Trust enabled only after the detail is shown | `sources.test.ts`, `kubeconfig_sources_ipc_guard.rs` |
| C3 (N3, MED) | Wiring lints: terminal uses `terminal_extra_files`, connect goes through `connectable(`, trust calls `trust_candidate` first | `kubeconfig_sources_ipc_guard.rs` |
| C4 (N4, MED) | Revoke by the canonical `trust_key` from the backend; the UI never sends a display path | `kubeconfig_trust.rs`, `sources.test.ts` |
| F1 | Substring denials (PAGER, EDITOR, BROWSER, PROXY, ENDPOINT, _COMMAND, _PROCESS, EXECUTABLE) and suffix denials (_URL, _URI, _HOST); the 4 proxy variables only with value = shown `proxy-url`; `://` values refused for other names | `sources_merge.rs` table |
| F2 | Path-valued suffix denials (_FILE, _DIR, _PATH, _CONFIG, _CREDENTIALS, _BUNDLE, _HOME) | `sources_merge.rs` table |
| F3 | ASCII charset `[A-Za-z0-9_]+` checked before case folding (dotless i, long s) | `sources_merge.rs` table |
| F4 | `ConflictingAuth` for a user with both exec and auth-provider; gcp `cmd-drop-env` refused; bare name with `:` and `//server/share` refused; reason precedence fixed | `sources_merge.rs` |
| F5 / OQ-13 | `program_detail(path, expected_sha256)`: digest-bound, capped (16 programs / 64 args / 512 chars), control and bidi characters stripped, never logged, `OWNER_ONLY`, agent-forbidden names | `sources_merge.rs`, `kubeconfig_sources_ipc_guard.rs`, `kubeconfig_sources_guard` |

## Open-question rulings (Opus G1, 2026-11-26)

- **OQ-13:** on-demand, owner-only program detail call; `FileReport` stays free of full paths and argument values.
- **OQ-14:** keep the `://` value rule plus the suffix denials.
- **OQ-15:** keep `env` in the shell/interpreter list.
- **OQ-16:** reuse the existing copy for v1.

## Conditions on the slices (binding)

- **C5 (before 36-2 merges):** the Windows junction / reparse-point containment test runs on Windows CI and passes.
- **C6 (before 36-2 merges):** the PARTIAL items (M2-M4, L1, L4, L5; Windows ACL) have implementation-time tests in 36-1/36-2, as listed in tasks.md.
- 36-1 and 36-4 are Zone A: Opus writes, Fable reviews (#41). 36-2 is Zone B: Sonnet writes, Opus reviews; a new capability or permission entry escalates to Opus.

## Items for G2

- Canonical paths reach kube-client unchanged; the loader and `program_detail` evaluate the same deserialized `ExecConfig`.
- Residual: `program_detail` and `trust_candidate` accept any path that passes the deny-list, not only a configured source. Owner-only, no agent path; accept or narrow at G2.
- `cmd-args` splitting matches kube-client (`trim().split(' ')`).

## 36-4 (paste)

DECISIONS #56 approved the #29 amendment (commit 6a4c0e5). Slice 36-4 is no longer blocked by this review. It runs after 36-2.

## Amendment A1 — CS-52 settings IA (Opus, 2026-11-27)

f05c24e amends only the 36-3 UI wiring (ui-ux.md, tasks.md, feature.md), per the cs-52 design-review "CS-36 overlap" items b-e:
- `kubeconfig` is a prop-gated nav section after `clusters`, labelled "Kubeconfig sources".
- `settingsIndex.ts` and `EmptyMain.tsx` are added to the 36-3 Allowed files.
- Planned Integrity-ack: `settingsIndex.test.ts:14-31`, additions only.
- First run reuses `EmptyMain`, with an "Add kubeconfig" CTA.
- The CS-52 modal size and `selectSection` are reused.

design.md §2-§3/§7, the IPC surface, the trust rules and slices 36-1/36-2/36-4 are unchanged, so no security re-review is needed. Both choices (the section placement and the label) are accepted. CLUSTERS_EMPTY stays as it is; re-pointing it is a follow-up after 36-3. The approval is re-bound to f05c24e.

## Re-approval after Zone A 36-1b..36-1d (Opus, 2026-11-27, DECISIONS #52)

Delta `f05c24e1..72ec7da2` on design.md (16 lines) and specs/kubeconfig-sources/spec.md (2 lines): the field is spelled `tokenFile` (the kube-client key) instead of `token-file`; the `FileReport.programs` comment says programs merge on (name, absolute), per 36-1d P3; the `ConnectBlock` conversion comment changed; the §3.3 and §3.4 wording on remap and containment changed; the T12 and T13 residual text was extended. Fable already reviewed each of these changes (security-review-36-1b/1c/1d.md). The IPC surface, frozen types, trust rules and slice plan for 36-2..36-4 did not change. The design stays approved. The 36-1d conditions bind 36-2 and 36-3, as listed in jobs.tsv.

VERDICT: APPROVED
Reviewed-Commit: 72ec7da280c4f53c58e7a076b440666f48a32ec1
