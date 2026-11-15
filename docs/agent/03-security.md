# Security

## Zones

**`zones.toml` at repo root is the SINGLE SOURCE OF TRUTH** (Zone A glob list + Zone B glob list; everything else = Zone C). Enforced by `scripts/ci/zone-guard.sh` + `.github/CODEOWNERS` + CI. Read `zones.toml` before editing anything unfamiliar. The guards treat a rename as delete + add (`--no-renames`: the source path is classified and a test renamed away counts as deleted) and match paths case-insensitively (`.CARGO/` is `.cargo/`); GitHub CODEOWNERS stays case-sensitive. They read raw git output (`-z`, no C-quoting): every symlink/gitlink is Zone A, as is a name matching a Zone A directory (`.cargo` vs `.cargo/*`); test-integrity scans added lines with `--text --no-textconv --no-ext-diff` and fixed `a/`/`b/` prefixes (attributes, NUL bytes, diff drivers and local diff config cannot hide lines) and reports any diff header it cannot parse; both scripts fail on any git error (e.g. an unknown base ref).

| Zone | Who | Summary |
|---|---|---|
| **A — red** | Claude Opus/human writes; Claude Fable 5.2 security-reviews (DECISIONS #41). Sonnet and cheap models (OpenCode) MUST NOT edit. | auth, kubeconfig, policy/approval, store (keychain/audit), `k8x-config` (settings engine), MCP HTTP, redaction, plugin Capability Broker (`k8x-plugin-host/src/broker`), terminal SensitiveDetector (`k8x-term/src/sensitive`), Tauri capabilities + `tauri.conf.json` and every other Tauri/Cargo input of `k8x-app` (`build.rs`, `Cargo.toml`, `Info.plist`, `permissions/`, `.taurignore`, `.cargo/`), `justfile`/`.justfile` at any depth, `.gitattributes` at any depth, `.gitmodules`, every symlink/gitlink, the packaging/guard pins (`crates/k8x-core/tests/{packaging,guard_scripts}.rs`), CI/`.github`, guard scripts, all agent-config & instruction files (`AGENTS.md`, `CLAUDE.md`, `docs/agent/**`, `docs/vi/PRINCIPLES.md`, `opencode.json`, `.claude/**`, `.opencode/**`, `.mcp.json`, `.pr_agent.toml`), `zones.toml`, `deny.toml`, `rust-toolchain.toml`, `SECURITY.md` |
| **B — yellow** | Cheap models on frozen interfaces; Claude if hard | rest of `crates/*` (core, kube, registry, agent, mcp, acp, helm, metrics, intent, term, plugin-host), `k8x-app/src`, dependency manifests (`Cargo.toml/lock`, `ui/package.json`, lockfile) |
| **C — green** | Cheap models | `ui/**` (except untrusted-content render paths), `k8x-cli` output, `xtask/`, docs, tests, i18n |

Never edit your own permission/config/instruction files (`AGENTS.md`, `docs/agent/**`, `opencode.json`, `.claude/**`, `.github/**`, ...) — propose changes in the PR, a human merges.

## Data handling

- Test cluster only: `just kind-up` → `./.tmp/kubeconfig`. **⏳ planned (P1):** fixtures with marker secrets + restricted RBAC user, and the CI `secret-leak` test that greps all logs/outputs. Until then, `kind-up` creates an empty cluster and nothing in CI catches leaks — redact manually and add your own leak assertions in tests.
- Forbidden reads: `~/.kube`, `~/.aws`, `~/.ssh`, `.env`, anything outside the repo/worktree.
- Redaction is mandatory in: `tracing` logs, audit records, MCP tool output, LLM context, screenshots/videos used as evidence (mask tokens, Secret `data`, real hostnames).
- Settings store (CS-07, `k8x-config`): typed keys only (3 keys, `SettingsPatch` with `deny_unknown_fields`); an untrusted file (oversized, too deep, non-UTF-8, other-writable on Unix, reparse point/symlink swap) loads as defaults and is never written; writes are atomic and owner-only (temp `create_new` 0600 + rename) and fail closed if any untouched key would change; settings values are never logged; duplicate known keys load as corrupt defaults; Windows settings dir must be a drive-letter path (`C:\…`, `\\?\C:\…`; UNC/device refused before any fs access; mapped/subst drive letters are not detected). The UI treats read-only settings as typed-delete ON and freezes the confirm mode when a dialog opens.
- Terminal overlays (CS-10a, `k8x-kube/src/kubeconfig/overlay.rs`): on Windows the base dir comes only from a drive-letter `%LOCALAPPDATA%` (same lexical rule as the settings dir; UNC/device refused before any fs access, no fallback).

## Security acceptance (Zone A/B PRs — must be in the spec and pass review)

- [ ] Mini threat model: where does input come from, how trusted, what can leak/break.
- [ ] External input (cluster responses, MCP messages, LLM output, IPC args) validated: schema, size limits, timeouts.
- [ ] Write actions: RBAC `SelfSubjectAccessReview` before acting; dry-run → diff → approval → verify for agent-driven writes.
- [ ] Secrets never logged/echoed; `ExecCredential` tokens in-memory only, zeroized.
- [ ] No new shell-out (exception: Helm via args array, never string interpolation).
- [ ] Rate limits/timeouts/buffer caps on every stream (logs 50k lines default).
- [ ] MCP HTTP: Origin/Host validation, auth token, body size limit, rate limit.
- [ ] Prompt-injection: cluster-derived strings wrapped as data with delimiters; policy decisions never made by the LLM.

## Tauri specifics

- Capabilities: minimal per window; plugin `shell`/`fs` broad scopes forbidden (capability files are Zone A).
- CSP: no `unsafe-eval`, no remote scripts; Monaco/workers bundled locally, never CDN.
- Dependencies: none added without maintainer approval. Approved direct deps beyond the locked stack: `http-body` (k8x-kube, capped 4xx/5xx error-body reads via `Client::send` — DECISIONS #31); `serde-saphyr` (k8x-kube, YAML manifest text with a `Budget` against alias/anchor bombs — DECISIONS #39). Raw API GETs (discovery, table, metrics, events) go only through `k8x_kube::discovery::fetch_capped` (2xx per-path caps, 4xx/5xx ≤ 64 KiB); never `Client::request`/`request_text` (kube logs raw bodies on decode errors). Known uncapped exceptions, tracked (ipc-contract §20.8): typed `Api<Pod>` get/list/log paths in `describe.rs`, `metrics.rs` (pod GET), `resources.rs`, `pod_table.rs`, `logs.rs`, `log_stream.rs`, `watch.rs`; and the pod exec WebSocket handshake (`exec.rs` via kube `Client::connect`: 4xx body read uncapped but bounded by the 30 s open timeout, logged by kube only at debug, k8x keeps code + reason token only; tungstenite default frame/message limits 16/64 MiB — residuals I1/I4 of CS-10b, DECISIONS #37); and the port-forward WebSocket handshake per TCP connection (`port_forward.rs` via kube `Client::connect`, same bounds; preflight pod GET via `fetch_capped` 1 MiB and SSAR response capped 64 KiB — CS-11 R3). Manifest view/dry-run/apply (CS-09) are fully capped: GET via `fetch_capped` 4 MiB, PATCH responses 4 MiB (error bodies 64 KiB) through a private capped sender. Mutations (CS-12) likewise: GET 4 MiB via `fetch_capped`, dry-run/execute error bodies 64 KiB, SSAR 64 KiB.
- Updater: ed25519-signed manifests only; deep-link scheme validated.
- Packaging (CS-14): bundle identifier `dev.k8x.desktop` (frozen); no updater, signing, notarization or `webviewInstallMode` change without maintainer approval and a Zone A review. `build-check.yml` uses only actions pinned by SHA as in `ci.yml`, `permissions: contents: read`, `persist-credentials: false`, no secrets or artifact upload, cache saved only from `main`; tauri-cli pinned exactly (=2.12.4, which pins tauri-bundler =2.10.4); AppImage is excluded from `bundle.targets` and from every `cargo tauri build` (always called with explicit `--bundles`) until linuxdeploy downloads are hash-verified. Only `tauri.conf.json` configures Tauri (`generate_context!()` without argument): platform/alternate config files, any `-c…`/`--config…` token on a Tauri line, `TAURI_CONFIG`, `TAURI_APP_PATH`, `TAURI_FRONTEND_PATH`, `TAURI_CLI_CONFIG_DEPTH` and `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` are forbidden, and `package.build` is not set in any spelling; `crates/k8x-app` top-level entries are frozen; `crates/k8x-app/{tauri*,Tauri*,build.rs,Cargo.toml,Info.plist,permissions/,.taurignore}`, `justfile` and `.cargo/` at any depth (`.cargo/*`, `*/.cargo/*`) are Zone A (a root `.cargo` must be a real directory). Justfile `cargo install` uses `--locked` and crates.io only. Every justfile/workflow/`build.rs`/root `.cargo` config line mentioning Tauri, `binstall` or `cargo … install` must match a per-file exact allowlist (`crates/k8x-core/tests/packaging.rs`); app-manifest keys/headers are bare (no quotes/escapes, no root keys); `crates/k8x-app/src` names `generate_context` once (`tauri::generate_context!()`) and never uses `config_mut`, `tauri_build_context` or `set_config`.
- xterm.js: sensitive escape sequences off by default (OSC 52 clipboard write, auto-open hyperlinks).

## If you find a security problem

Do not fix Zone A silently, do not post secrets in issues. Report to the human maintainer via the PR/issue with reproduction on fixtures only. Vulnerability reports follow `SECURITY.md` (private channel).
