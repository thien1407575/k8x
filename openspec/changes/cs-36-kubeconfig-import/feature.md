# cs-36-kubeconfig-import — Feature description

- Surfaces: UI (+ IPC owner-only commands; no CLI, no MCP/ACP)
- Depends on: CS-01 (kubeconfig loader), CS-37 (safe cluster), DECISIONS #29 amended by #56 (paste file), #34, #35, #57
- Source of truth: `proposal.md` (decided Q1-Q4), `design.md` (frozen interfaces §3, wrapper §7), `ui-ux.md` (copy table §8 is frozen), `specs/kubeconfig-sources/spec.md`, `design-review.md`.
- Tests: `crates/k8x-kube/tests/sources_merge.rs`, `crates/k8x-config/tests/kubeconfig_trust.rs`, `crates/k8x-core/tests/kubeconfig_sources_ipc_guard.rs`, `kubeconfig_sources_guard`, `ui/src/lib/kubeconfig/sources.test.ts`.

This file summarizes behaviour. Exact rules, names and strings live in the documents above and are not repeated here; where this file and `design.md` / `ui-ux.md` differ, those documents win (and the difference is a bug in this file).

## 1. Goal

The user can add kubeconfig files and folders that live outside `KUBECONFIG` / the default path, from inside k8x, and use their contexts in the picker and in the k8x terminal, without editing environment variables or restarting. k8x never edits, deletes or rewrites those files. Programs and risky settings in an added file run only after the user trusts that exact file content.

## 2. Users & entry points

- Who: the desktop user (owner). AI agents never see, add, trust or list sources (#34; all commands `OWNER_ONLY`, agent-forbidden identifiers).
- Entry points: Settings > Kubeconfig sources (a prop-gated `kubeconfig` nav section of the CS-52 Settings dialog; gear, `Ctrl+,`); first-run `EmptyMain` ("No Kubernetes contexts found") with an added "Add kubeconfig" CTA that opens Settings at that section; context picker (source label only). IPC: the seven `kubeconfig_source*` commands in `design.md` §7 (paste added by 36-4).

## 3. Behaviour

B1. Given a valid file path, when the user adds it, then the source row appears with its context count and the contexts appear in the picker after the base sources. → `sources_merge.rs`, `sources.test.ts`
B2. Given a folder, when it is added, then every regular file directly inside it is read (no recursion; 100 files, 1 MiB each); an invalid file shows a per-file error and does not hide the others. → `sources_merge.rs`
B3. Given two sources define the same context name, then the first source wins (kubectl order) and a shadowed warning lists the hidden ones. → `sources_merge.rs`, `sources.test.ts`
B4. Given a context in an extra file references a cluster or user from another file, then it is Unavailable (`CrossFileReference`), with no trust override. → `sources_merge.rs`
B5. Given an extra file that runs a program (exec / gcp `cmd-path`) or sets a risky flag (`insecure-skip-tls-verify`, `proxy-url`), then its contexts are shown disabled "needs trust" until the user trusts that file; trust binds to the canonical path plus content hash, and any content change voids it. → `sources_merge.rs`, `kubeconfig_trust.rs`
B6. Given an exec entry sets an env name outside the allow-list (`exec_env_allowed`, design §3.7), or uses a relative / in-folder program path, or a user has both exec and auth-provider, then the context is Unavailable (`ProgramEnvNotAllowed`, `ProgramPathNotAllowed`, `ConflictingAuth`) and trust cannot override it. → `sources_merge.rs`
B7. Given the trust block, when the user opens **Show program details**, then the full program path, arguments and env names for that file digest are shown (sanitized, capped); **Trust** is enabled only after that detail is shown for the current digest. → `sources.test.ts`, `kubeconfig_sources_ipc_guard.rs`
B8. When the user revokes trust or removes a source, then k8x matches on the canonical `trust_key` from the backend, and removing a source never deletes or edits the file. → `kubeconfig_trust.rs`, `sources.test.ts`
B9. Given extra sources, when the user opens a k8x terminal, then its `KUBECONFIG` lists base parts plus the extra files (#35). → `sources_merge.rs` (`terminal_kubeconfig_value`), `kubeconfig_sources_ipc_guard.rs`
B10. Connecting to a context always goes through `connectable(`; an unavailable or untrusted context cannot connect. → `kubeconfig_sources_ipc_guard.rs`
B11. Given no context and no source, then the first-run empty state offers "Add kubeconfig". → `sources.test.ts`
B12. (36-4) When the user pastes a kubeconfig and a file name, then k8x creates one new owner-only file in `<local app data>/k8x/kubeconfigs/` (create-only, never overwrite) and adds it as a source (#56). → 36-4 tests

## 4. Flows

Add: type path → live `checkSourcePath` → **Add** → Rust validate/parse (no network) → row + live-region message. Trust: row "needs trust" → **Show program details** → review → **Trust** → contexts become available. Remove / Revoke: icon button on the row (#57) → confirm → reference removed. Reload: re-read on window focus; a missing source shows its contexts unavailable, not silently gone. Details: `ui-ux.md` §2.2-§2.4, §5.

## 5. States & data

See `ui-ux.md` §2.1 (row states), §4 (shadowed / unavailable), §5 (first run), §6 (loading: skeleton rows; load error: inline alert + Reload; read-only settings: section disabled).

## 6. Errors & messages

Frozen copy: `ui-ux.md` §8 (also in `sources.ts`). Errors are static text mapped from `IpcError.kind`; they never contain file content, tokens, program arguments or env values. `program_detail` output is never logged.

## 7. Security & privacy notes

Added files are untrusted input. Capped reader and YAML budget (design §3.2); cross-file refusal; per-file trust over content hash; env allow-list and program path rules (§3.7); `ConflictingAuth`; program detail digest-bound, sanitized and capped; no logging macro in the module or wrapper (lint); `ContextInfo` stays the only shape that leaves the module; agents have no path to any of it. Threats T1-T18 in `design.md`.

## 8. Out of scope

Native open/save dialog (OQ-2), "Test connection" button (OQ-4), palette command (OQ-1), recursive folders, file watching, editing a kubeconfig or `current-context`.

## 9. Spec conflicts / open questions

None. `ui-ux.md` §2.3 still says paste is "blocked on the #29 amendment"; DECISIONS #56 approved it, and `design-review.md` records that 36-4 is unblocked (runs after 36-2).
