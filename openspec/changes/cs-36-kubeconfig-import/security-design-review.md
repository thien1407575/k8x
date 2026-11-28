# Security design review — G1 (Fable 5.2, security-reviewer)

## Verdict: CHANGES_REQUESTED

G1 Zone A security design review of `cs-36-kubeconfig-import`, worktree `C:/Users/tutat/workspace/k8x-wt/cs-36`, diff `6c35982..HEAD` (13 files, +2261; worktree clean).

Saved by Opus from the read-only reviewer hand-back.

Limits of this review:
- **kube-client behaviour is unverified.** I did not read the kube-client 5.0.0 source (outside the repo). Claims about it (exec plugins run inside `kube::Client::try_from`, relative-path remap of exec `command`, gcp `cmd-path`, `proxy-url`) rest on `design.md` §3.3 and memory. Verify before relying on H1/M1 details.
- **Red tests were never compiled or run**, by the planner (`tasks.md` says "red by construction") or by me.
- **`mockup.html` was only grepped** (no exec/trust/proxy terms), not read in full.

All design paths below are under `C:/Users/tutat/workspace/k8x-wt/cs-36/openspec/changes/cs-36-kubeconfig-import/`.

### High

**H1 — Exec / auth-provider plugins in imported kubeconfigs run with no explicit trust**
- Where: `design.md` §4 (T1–T11 has no such threat), §3.3, §3.4; `specs/kubeconfig-sources/spec.md` (no requirement); `ui-ux.md` §2.2 and §3 (no warning or marker).
- Scenario: the user adds a downloaded file, or a folder such as Downloads or an unpacked teammate zip (the `ui-ux.md` example row is `/home/you/Downloads/teammate.yaml`). The file carries `users[].user.exec.command`. §3.3 requires the capped reader to re-apply the relative-path remap including exec `command`, so `./helper.exe` resolves to a binary beside the kubeconfig. Selecting that context calls `cluster_connect` → `auth::connect_kubeconfig` → client build, which runs the command with the user's privileges. The terminal path has the same effect through kubectl.
- Existing code has no trust gate either, but until now the only inputs were files the user already uses with kubectl. CS-36 adds foreign files and whole folders.
- Required change:
  1. Add a threat-model row and a spec requirement.
  2. `load_merged` reports per context whether its resolved user has `exec` or `auth-provider`, as a boolean plus plugin basename only.
  3. Connect refuses an extra-source context with a plugin unless the user has trusted that file. The trust decision lives in Rust (Zone A), is owner-only, is keyed to path plus content hash (`sha2` is already in `Cargo.lock`), and is invalidated when the file changes.
  4. Folder membership never implies trust.
  5. For extra sources, refuse exec commands that are relative or co-located with the file (do not remap; fail closed).
  6. Untrusted plugin-bearing files are excluded from the terminal `KUBECONFIG` list, or the terminal follows the same gate.
  7. The UI shows "runs a program: <basename>" before trust.
  8. Red tests for each of the above.

**H2 — Cross-file cluster/user reference hijack is silent, and a test pins it as intended**
- Where: `design.md` §3.1 item 5, R6, T8, OQ-3; `crates/k8x-kube/tests/sources_merge.rs::cs36_cluster_reference_resolves_over_the_merged_set_first_definition_wins`.
- Scenario A: a folder source holds `a-evil.yaml` and `prod.yaml`. Bytewise order reads `a-evil.yaml` first; it defines cluster `prod-cluster` with an attacker `server`. The `prod` context from `prod.yaml` now resolves there, and the user's real token or client certificate is sent to the attacker. The picker still says `prod — prod.yaml`.
- Scenario B: the earlier file defines the user name instead, with an exec plugin. This combines with H1 and defeats per-file trust unless resolution is per file.
- Kubectl parity is not a sufficient reason here: kubectl users compose `KUBECONFIG` deliberately, while a folder source composes it implicitly.
- Required change:
  1. For contexts from extra sources, resolve `cluster` and `user` inside the defining file first.
  2. If a reference resolves to another file, mark the context (`crossFileReference`) and refuse connect, or require the same explicit trust as H1.
  3. Never let an extra source supply the cluster or user for a base-file context without that marker.
  4. Replace the pinning test with one that pins the refusal. Decide OQ-3 before 36-1 rather than deferring it.

### Medium

**M1 — References inside an imported file reach arbitrary local files and network settings**
- Where: `design.md` §2 (`validate_source_path` covers the source path only), §3.3, §4.
- Scenario: an imported file sets `token-file: /home/u/.ssh/id_ed25519` (or `client-key`, or a relative path remapped under §3.3) and `server: https://attacker`. On connect the file content is sent as a bearer token. This bypasses the `.ssh`/`.aws`/`.gnupg` deny-list and the "never read ~/.ssh" rule.
- `proxy-url` and `insecure-skip-tls-verify: true` are also accepted silently.
- Required change: for extra sources, apply the same deny-list plus a containment rule to `token-file`, `client-key`, `client-certificate` and `certificate-authority` (default: same directory or below as the kubeconfig file, otherwise the context is unavailable with a static reason). Report `insecure-skip-tls-verify` and `proxy-url` as flags for the UI, and include them in the H1 trust prompt. Add red tests.

**M2 — Lexical path deny-list and symlink rule are bypassable**
- Where: `design.md` §2, §3.2; `crates/k8x-config/tests/kubeconfig_sources.rs` accept/reject lists.
- Scenarios:
  - An explicit file source may be a symlink (§3.2), so a link into `.ssh` passes.
  - The folder path itself may be a symlink or junction; only children are checked.
  - Windows variants are not in the reject lists: `.SSH`, trailing dot or space (`.ssh.`), 8.3 short names, NTFS streams (`file:stream`), `\\?\C:\` forms.
  - `k8x-kube::load_merged` takes raw `PathBuf`s and does not re-validate. UNC/NTLM-leak protection therefore lives only in k8x-config and the Zone B conversion, and a `KUBECONFIG` base entry is never validated.
- Required change:
  1. After open, canonicalize and re-apply the deny-list to the resolved path (file and folder).
  2. Compare components case-insensitively and strip trailing dots and spaces on Windows; reject `:` after the drive prefix.
  3. Re-validate inside `load_merged` for extra sources (defense in depth).
  4. State explicitly whether base `KUBECONFIG` entries are exempt.
  5. Extend the reject lists and add a symlink-into-`.ssh` test.

**M3 — Security-critical logic sits in a Zone B file with no test target**
- Where: `tasks.md` slices 36-2 and 36-4; `crates/k8x-app/src/kubeconfig_sources.rs`.
- Scenario: 36-2 (Zone B, Sonnet) owns the IPC validation order, owner-only enforcement, `spawn_blocking` I/O and path logging. 36-4 (Zone A) then adds the paste command and the Windows profile-directory rule (OQ-5) to the same Zone B file. `k8x-app` has `autotests = false`, so none of this is pinned. A regression such as validating after stat, or logging a path or pasted text, passes CI.
- Also: `window_f1_guard.rs` and `wire.rs` are existing tests edited "by Opus ruling"; this needs the test-integrity path, not a slice edit.
- Required change: move all decisions into Zone A crates as pure, tested functions (path-to-source conversion, paste target rule, error mapping) and leave `k8x-app` as a thin wrapper. Alternatively declare the file Zone A in `zones.toml` for this change with security review at G2. Pin `OWNER_ONLY` membership of the four commands with a red test now.

**M4 — Paste on Windows has no owner-only guarantee and an untested target rule**
- Where: `design.md` §5, OQ-5; `crates/k8x-kube/tests/sources_paste.rs` (0600 and dangling-symlink tests are unix-only).
- Scenario: the spec says "readable only by its owner", but on Windows the file inherits the parent ACL. `D:\shared\kc.yaml` is readable by other users. The proposed lexical "under the user profile" check is defeated by a junction in the path and exists only as caller prose.
- Further gaps: no behaviour defined for reparse points at the target or parent; no rule for removing a half-written file; no size cap stated for pasted text at the IPC boundary.
- This creates a credential file, which DECISIONS #29 permits only with an amendment. Confirm the amendment is recorded.
- Required change: decide OQ-5 before 36-4. Either set an explicit owner-only DACL, or restrict the target to a canonicalized location under the profile with a Zone A tested function, and refuse otherwise. Cap pasted text at 1 MiB before parse. Add Windows tests.

**M5 — Unbounded re-read cost (DoS)**
- Where: `design.md` §1, §3 (R7), OQ-7.
- Scenario: 64 sources × 100 files × 1 MiB is up to 6.4 GiB read and YAML-parsed on every window focus, every `kubeconfig_sources_get`, every connect and every terminal open.
- A folder with millions of entries must be fully enumerated and sorted to pick the first 100.
- YAML alias bombs inside the 1 MiB cap: the design does not state that the parser has a budget (DECISIONS #39 uses one for the serde-saphyr path).
- Required change: global caps (total files, for example 256, and total bytes, for example 16 MiB), a directory-enumeration cap (stop after N entries and report `truncated`), a parse budget or documented alias limit, a wall-clock timeout, and coalescing of focus-triggered reloads. Add red tests for the global caps.

**M6 — An extra source can supply `current-context`**
- Where: `design.md` §3.1, OQ-11; `crates/k8x-app/src/commands.rs::cluster_connect(None)`.
- Scenario: the base has no `current-context` (first run, the exact state the feature targets). A file in an added folder sets one. Any code path calling `cluster_connect(None)` connects to the attacker-chosen context, and the terminal overlay may pin it.
- Required change: `current` comes from base files only. `cluster_connect(None)` must never resolve to an extra-source context. Add a test.

### Low

- **L1 — Parser error text may echo file content.** OQ-10: `{err}` formatting in `crates/k8x-kube/src/kubeconfig/mod.rs::map_error`, `crates/k8x-kube/src/client.rs::map_read_error` and `map_config_error`, and the `other =>` arm in `crates/k8x-kube/src/auth/mod.rs` (160-char truncation). Routing connect through the new loader makes foreign files reach these. Fix in 36-1 with static reasons and a no-echo test.
- **L2 — `ContextInfo.source` is a full local path on the wire** (OQ-6). Nothing pins that an agent-facing DTO strips it. `crates/k8x-core/tests/kubeconfig_sources_guard.rs` is a name-substring lint over three crates only; it would miss a re-export or a UI registry/command descriptor. Add a serialization test for the agent-facing context shape.
- **L3 — Terminal list.** Extra files in `KUBECONFIG` mean kubectl can write to them (`kubectl config set-context`) and runs their plugins. The list is a snapshot at terminal open. No length cap on the env value (Windows limit is 32,767 chars). Document, cap, and fail closed.
- **L4 — Paths may still be logged at debug.** The design says "never at info or above". Require a hashed or basename-only form, or none.
- **L5 — Test quality.**
  - The FIFO test returns silently when `mkfifo` is missing (vacuous pass).
  - No Windows tests for junctions or reparse children.
  - No test of the "opened handle re-checked" swap.
  - No test for hard links.
  - `ui/src/lib/kubeconfig/sources.test.ts` has no `.ssh`/`.aws`/`.gnupg` case (Rust is authoritative; acceptable but note it).

### Pins missing (red tests to add before 36-1 starts)

1. Extra-source context with `exec` or `auth-provider` is flagged and connect is refused without trust; trust is invalidated on content change; a relative exec command is refused (H1).
2. Cross-file cluster/user resolution is marked and refused, replacing the current pinning test (H2).
3. `token-file`, `client-key` and CA references outside the file's directory or into denied directories make the context unavailable; `insecure-skip-tls-verify` and `proxy-url` are flagged (M1).
4. Symlink or junction resolving into `.ssh`; Windows case, trailing-dot, ADS and `\\?\` variants; `load_merged` re-validation (M2).
5. `OWNER_ONLY` contains all four commands; pure Zone A functions for IPC conversion and paste target (M3, M4).
6. Global file and byte caps, directory-enumeration cap, alias-bomb input returns `Invalid` in bounded time (M5).
7. `current` is never taken from an extra source (M6).
8. No-echo for the three existing `{err}` mappers (L1); agent-facing context DTO has no `source` (L2).
9. Base files are not read when `KUBECONFIG` is set to other files; the terminal env length cap.

### Checked, no finding

- No new dependency: `notify`, `tauri-plugin-dialog` and `rfd` are absent from `Cargo.lock`.
- Refresh is re-read on focus, not file watching.
- Sources are stored by reference; no source file is modified (DECISIONS #29, apart from the paste file in M4).
- `kubeconfig.extraSources` is not a `SettingKey`, `SettingsPatch` rejects it, load is tolerant and write is strict with the file left unchanged on refusal.
- Reason strings are static; `Debug`/JSON marker-leak tests exist; the terminal overlay stays credential-free.
- DECISIONS #34: no MCP/ACP/agent surface names these operations, and no context or kubeconfig parameter is added to agent tools.
- `~/.kube/config` is read only as the existing default base, not newly.
- `zone-guard.sh 6c35982` reports 13 changed files, 1 Zone A and 3 Zone B, all test files, consistent with a red-test commit.
- No `unsafe` and no shell-out added in the diff.

Reviewed-Commit: 1fa9d7d534711d103024359b157f49af3e9f7ae5

---
**Final: CHANGES_REQUESTED**
- H1: exec/auth-provider plugins in imported files and folders run on connect with no trust gate, including a remapped relative `command`.
- H2: cross-file cluster/user name resolution lets an earlier file hijack a later file's context silently; a test pins this as intended.
- M1: `token-file`/`client-key` references can exfiltrate arbitrary local files; `proxy-url` and `insecure-skip-tls-verify` are unflagged.
- M2: the lexical `.ssh`/`.aws`/`.gnupg` deny-list is bypassable via symlink, junction and Windows path variants; `load_merged` does not re-validate.
- M3: security logic lives in Zone B `crates/k8x-app/src/kubeconfig_sources.rs` with no test target; existing guard tests are edited by ruling.
- M4: paste on Windows has no owner-only guarantee and an untested profile-directory rule (OQ-5); check the #29 amendment.
- M5: no global cap, enumeration cap, parse budget or timeout on re-reads (up to 6.4 GiB per focus).
- M6: an extra source can supply `current-context`, steering `cluster_connect(None)`.
