# CS-36 kubeconfig import — G1 security design review, round 2

Reviewer: security-reviewer (Fable 5.2, DECISIONS #41) · Date: 2026-11-25
Reviewed-Commit: bfe2740 (fix round: 171c881, 1e7f279, 272e886, 19eb176, 64702ba, 654d908, bfe2740)
Round 1: `security-design-review.md` (CHANGES_REQUESTED: H1-H2, M1-M6, L1-L5)

## Verdict: APPROVED_WITH_CONDITIONS

No BLOCKER. Both round-1 HIGH findings are resolved in the design and pinned by red tests.
One NEW HIGH (N1) and three NEW MED (N2-N4) were found in the fix round. All four are additive
(a refusal rule, two report fields, a few source lints, one resolver function); none changes the
frozen architecture. They are **conditions that must land as red tests / lints before slice 36-1
implementation starts** (C1-C4 below). If the maintainer prefers a strict fail-closed reading of
DECISIONS #46, treat N1 as the single reason for a CHANGES_REQUESTED and re-run only C1.

Slice 36-4 (paste) stays blocked on the DECISIONS #29 amendment; this is confirmed gated (see §4).

### Limits of this review

- Design/spec level only. No production code exists. The red tests were **read, not compiled or
  run**; the red/green counts in `tasks.md` l.94-108 come from the planner and were not re-measured.
- kube-client 5.0.0 behaviour: design §1.1 claims were taken as written, except the exec/gcp
  environment handling behind N1, which I checked in the vendored source
  (`kube-client-5.0.0/src/client/auth/mod.rs` l.438-450, l.565-615).
- Windows-only behaviour (junctions, ACLs, 8.3 names) has no red test anywhere, so every Windows
  claim below is "design text only".

## 1. Round-1 findings

| ID | Sev | Status | Evidence (design / spec / pinning red test) | Required action |
|---|---|---|---|---|
| H1 exec / auth-provider ran with no trust | HIGH | RESOLVED | design §2.1 l.59-77, §3.5, §3.7 l.188-195; spec l.39-52. Tests in `sources_merge.rs`: l.489 (reported, connect needs trust), l.526 (content change invalidates trust), l.578 `cs36_folder_membership_never_implies_trust`, l.617 basename only, l.696 relative/co-located refused, l.765 terminal exclusion, l.863 digest, l.878 `cs36_trust_candidate_rechecks_the_bytes_the_user_was_shown`; `kubeconfig_trust.rs` (9 tests) | None for H1 itself. New gaps: N1, N2, N4 |
| H2 cross-file cluster/user hijack | HIGH | RESOLVED | design §3.1 item 5 l.146-150, §3.5; spec l.21-30. Tests l.277, l.319, l.337, l.365, l.394 | LOW: add a test for the original scenario (clash between two EXTRA siblings of one folder; today only base-vs-extra is pinned). Document the accepted residual: a hostile sibling file can make a context of another file unavailable (availability only) |
| M1 file refs / proxy / insecure TLS | MED | RESOLVED | design §3.6 l.184-186; spec l.54-59. Tests l.955, l.1002, l.1026 (unix symlink), l.1042, l.1062; flags l.808 | G2 item: containment is checked at load, kube-client opens `token-file` and keys by path later (swap window). `connectable` should hand kube-client the canonical paths. LOW: oidc `idp-certificate-authority`, `tls-server-name` and a plain `http://` server are neither contained nor flagged |
| M2 lexical deny-list bypass | MED | PARTIAL | design §2 l.51-52, §3.2 l.155; spec l.129-138. Tests `kubeconfig_sources.rs` l.136 (case, trailing dot/space, ADS, verbatim, UNC, device, drive-relative), `sources_merge.rs` l.1348, l.1385 (unix symlink into `.ssh`) | **The Windows post-canonicalize re-check has no test** (comment l.1628-1630 defers junction tests). A junction needs no privilege (`cmd /c mklink /J`) and the FIFO test already shells out, so the deferral reason does not hold: add a `#[cfg(windows)]` junction-into-denied-dir test that FAILS when the junction cannot be created (C5) |
| M3 logic in untested Zone B | MED | PARTIAL | design §7 l.246-266; `kubeconfig_sources_ipc_guard.rs` l.110-145 thin-wrapper lint | The lint covers only `kubeconfig_sources.rs`. Wiring in `commands.rs` / `terminal.rs` / `k8x-term` is unpinned: see N3 |
| M4 paste: Windows owner-only + target | MED | PARTIAL | design §5 l.220-236; spec l.140-149; `sources_paste.rs` (`cs36p_*`: unix 0700/0600, unix symlink refused, create_new, cap before parse) | Not tested (stated in the test header): Windows ACL, Windows reparse point at target/folder, half-written-file removal. `local_app_data` is not held to the drive-letter rule (redirected profile on a share). All are 36-4 conditions (C7); not blocking 36-1..36-3 |
| M5 unbounded re-read DoS | MED | RESOLVED | design §3.2 l.159-160, §3.8; spec l.72-81. Tests l.1637, l.1651, l.1685, l.1720, l.1754, l.1788, l.1816 | LOW: the 5 s limit is checked between files; one blocking open/canonicalize (dead mapped drive) is unbounded and holds the `ReloadGate`. State it as a residual or load on a worker with a join timeout. Clarify whether the 1 MiB cap and the tight YAML budget apply to BASE files (regression risk for large legitimate base files) |
| M6 extra source supplies current-context | MED | RESOLVED | design §3.1 item 6 l.151; spec l.32-37. Tests l.419, l.465 | Zone B must call `connectable(None)`; pinned only once the N3 lint exists |
| L1 parser error echo | LOW | PARTIAL | spec l.97-102. Tests l.1163, l.1193 (public path only), l.1216 | Private mapper unit tests are implementer-written: verify at G2 |
| L2 `source` path to agents | LOW | RESOLVED | Test l.1116 `cs36_context_for_agent_has_no_source`; ipc_guard l.192; `kubeconfig_sources_guard.rs` forbidden list incl. trust identifiers | Both guards skip a crate directory that does not exist. `k8x-mcp`, `k8x-acp`, `k8x-agent` exist today, so they are effective; add an assertion that each listed crate dir exists (a rename would silently disable the guard) |
| L3 terminal list | LOW | RESOLVED | design §3.5 l.178-182 (T12 residual documented). Tests l.1880, l.1908, l.1919 | None |
| L4 debug path logging | LOW | PARTIAL | ipc_guard l.148-176 (4 new files) | `commands.rs`, `terminal.rs`, `k8x-term/kubeconfig_load.rs` carry the same paths and are outside the lint. Extend the file list or review at G2 |
| L5 test quality | LOW | PARTIAL | FIFO test now asserts mkfifo (l.1612); hard-link l.1430 and identity l.1466 added | Windows junction (see M2) and the handle-swap re-check (design l.158) remain untested |

## 2. New findings (introduced or exposed by the fix round)

| ID | Sev | Status | Evidence | Required action |
|---|---|---|---|---|
| N1 exec `env` defeats `ProgramPathNotAllowed` and the trust prompt | HIGH | OPEN | design §3.7 l.191 promises co-located programs never run, "no trust override"; l.190 hides env from the report. kube-client applies the `exec.env` of the file to the child (`auth/mod.rs` l.571-581, `cmd.envs(envs)`) and runs gcp `cmd-path` with `cmd-args` split on spaces (l.438-450). No design text, no red test (the only `env` in `sources_merge.rs` is the leak marker at l.97) | See C1 |
| N2 trust prompt shows a basename only | MED | OPEN | design l.190, ui-ux §2.4. `command: powershell` / `sh` / `python` with hostile `args`, or an absolute path to `aws.exe` in a world-writable folder (Public profile, `/tmp/aws`), all display as a harmless name | See C2 |
| N3 Zone B wiring outside the wrapper is unpinned | MED | OPEN | ipc_guard l.110-145 requires only `plan_add_source` and `load_merged_with` in one file. Nothing stops `terminal.rs` from passing the public `readable_extra_files()` (includes untrusted exec files) instead of `terminal_extra_files()`; nothing pins `cluster_connect` to `connectable(`, nor `kubeconfig_source_trust` to `trust_candidate` before `trust_kubeconfig_file` | See C3 |
| N4 Revoke can silently do nothing | MED | OPEN | design l.193 says untrust removes by path; `kubeconfig_trust.rs` l.172 removes by exact string and a miss is `Ok` (l.175). The stored key is the CANONICAL path (on Windows always the verbatim drive form), the UI holds the display path, and the wrapper may not canonicalize (ipc_guard needle) | See C4 |
| N5 trust / terminal exclusion computed per context | LOW | OPEN | design l.190-192 speak of "the resolved user" of a context. A user or cluster that no context references (exec, proxy) leaves the file listed in the terminal `KUBECONFIG`, where `kubectl --user=` reaches it | Compute `needs_trust` and terminal exclusion per FILE over all users and clusters; add a test |
| N6 webview can trust on its own | LOW | ACCEPTED | T7: a compromised webview can read the digest and call the trust command (and paste + trust + connect) | Accepted because the same webview already drives a local terminal. Say so in design §4; consider a native confirmation later |
| N7 misc | LOW | OPEN | `trust_candidate` does not require the path to be a configured extra source; paste size is checked after IPC deserialization; lint needles are substring matches; the `proposal.md` "Decided" block still says paste opens a Save dialog and #29 is unchanged (contradicts OQ-5 and design §5) | Fix the proposal text; the rest at G2 |

### N1 exploit scenario

A colleague-looking `prod.yaml` arrives in a zip with `tools/aws.exe` beside it. The file has
`command: aws` (bare, so allowed) and an `env` entry that sets `PATH` to that `tools` folder. The
Settings row says "Runs a program: aws"; the user trusts it. Rust `Command` resolves a bare program
name against the `PATH` of the child when the child environment sets one (not re-verified here for
every platform; the variables below do not depend on it), so the co-located binary runs with the
rights of the user on connect and on every token refresh. Without a planted binary the same result
comes from `LD_PRELOAD` / `LD_LIBRARY_PATH` (Linux), `DYLD_INSERT_LIBRARIES` (macOS), or
`NODE_OPTIONS` / `PYTHONPATH` / `PYTHONSTARTUP` / `BASH_ENV` against a legitimate plugin. The rule
the design calls absolute is bypassed, and the prompt names a program that is not the one that runs.

## 3. Conditions for implementation

Before 36-1 starts (planner adds red tests / lints; Opus checks them, no third design round):

- **C1 (N1, HIGH).** For extra sources, a user whose `exec.env` names a loader- or
  interpreter-steering variable makes the context `Unavailable` with no trust override. Compare
  case-insensitively; minimum set: `PATH`, `PATHEXT`, `COMSPEC`, `SYSTEMROOT`, `LD_*`, `DYLD_*`,
  `NODE_OPTIONS`, `PYTHON*`, `PERL5*`, `RUBY*`, `BASH_ENV`, `ENV`, `IFS`, `HOME`, `USERPROFILE`,
  `KUBECONFIG`. Preferred: an allow-list (`AWS_*`, `GOOGLE_*`, `CLOUDSDK_*`, `AZURE_*`, `KUBE*`
  except `KUBECONFIG`, proxy variables only when the proxy flag is shown). Apply the §2 lexical
  rules (drive-letter only, no UNC/device) to an absolute `command` / `cmd-path`. Red tests: `PATH`
  and `LD_PRELOAD` cases, plus one allowed `AWS_PROFILE` case; update design §3.7, §4 and spec l.40.
- **C2 (N2, MED).** `FileReport` / context report gains non-secret indicators: program is an
  absolute path (yes/no), argument count, env variable NAMES count; the UI shows them in the trust
  block. A known shell or interpreter basename (`sh`, `bash`, `zsh`, `cmd`, `powershell`, `pwsh`,
  `python*`, `node`, `perl`, `ruby`, `wscript`, `cscript`, `mshta`, `rundll32`) gets a stronger
  warning line. Values are still never reported. Red test in `sources_merge.rs` + `sources.test.ts`.
- **C3 (N3, MED).** Either make misuse impossible (`MergedKubeconfig::terminal_kubeconfig(..)` as
  the only public route; `readable_extra_files` not `pub`), or add source lints: `terminal.rs` and
  `k8x-term` never name `readable_extra_files`; `commands.rs` connect path names `connectable(` and
  never the legacy `connect_with(`; the trust command names `trust_candidate` before
  `trust_kubeconfig_file`.
- **C4 (N4, MED).** A Zone A function resolves the trust entry for a reported file (or `FileReport`
  carries the canonical key); untrust returns whether an entry was removed. Red test: trust, then
  revoke through the path the report shows, including the Windows verbatim form. Removing a source
  drops its trust entries.

Before 36-2 merges:

- **C5 (M2/L5).** Windows junction-into-`.ssh` test, failing if the junction cannot be made.
- **C6 (N5, L2, L4).** Per-file trust computation test; guards assert the agent crate dirs exist;
  logging lint covers every file that handles source paths.

Before 36-4 starts:

- **C7 (M4).** DECISIONS #29 amendment recorded by the maintainer; tests for half-written-file
  removal and a Windows reparse point at the target; `local_app_data` held to the drive-letter rule;
  a documented manual check of the Windows ACL on the created file.

G2 code-review items: canonical paths handed to kube-client (M1), private error mappers (L1),
handle-identity re-check (design l.158), blocking-open residual (M5), `sha2` direct dependency (I-2).

## 4. DECISIONS #29 gate for slice 36-4 — confirmed

`design.md` l.236 ("36-4 is blocked on it"), `tasks.md` l.3, l.17 (I-1), l.67 ("BLOCKED on I-1"),
`spec.md` l.141 (requirement depends on the amendment), `proposal.md` "Open questions (maintainer)",
`ui-ux.md` §2.3 (disclosure disabled before 36-4). The paste command is absent from the wrapper
until then (ipc_guard l.98-107). Not a blocker for 36-1..36-3.

## 5. Checked, no finding

- DECISIONS #34: six commands classified `OWNER_ONLY` (ipc_guard l.54-69), no cluster/context
  selector parameter (l.84-96), source and trust identifiers forbidden in `k8x-mcp` / `k8x-acp` /
  `k8x-agent`, `ContextInfo::for_agent` drops `source`. An agent cannot add, trust or list sources.
- Trust store: separate owner-only file, untouched by reset and generic settings commands, fails
  closed on a corrupt file, an invalid entry and an untrusted directory; oldest entry dropped at 256.
- Hash is over the bytes parsed in the same load (no second read at connect); `trust_candidate`
  closes the display-to-click window (test l.878); any content change drops trust (l.526).
- Terminal `KUBECONFIG` (#35): overlay first and built from `connectable`, base entries never
  dropped, extra files dropped whole at 16 KiB, fails closed on a separator inside a path, untrusted
  and cross-file files excluded; already-open terminals documented as residual T12.
- Path validation: absolute, length, control characters, `..`, extended deny-list case-insensitive,
  Windows drive-letter only; refusals do not echo the path; re-validated by the loader.
- DoS bounds (#39): per-file, per-folder and global caps, YAML budget, timeout, coalesced reloads.
- No credential, argument, env value or file excerpt in reports, Debug or JSON (l.1138, l.1163).
- No `unsafe`, no new shell-out in production design; the only shell-out is `mkfifo` in a unix test.
