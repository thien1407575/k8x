# CS-10a — Tasks

> Routing: **Zone A → Claude / `implementer` (Sonnet) on `ai/cc/cs-10-exec-terminal`** (this branch) — then
> `security-reviewer` (mandatory, DECISIONS #35). **Zone B/C → OpenCode** on stacked branches `ai/oc/cs-10a-term`
> (Rust B) then `ai/oc/cs-10a-ui` (UI C), each created from the tip of the previous one after it is green.
> Interfaces, constants, wire names, copy and test ids in `design.md` are FROZEN.

## Allowed files (exact)

Zone **A** (Claude/Sonnet, this branch):
- `crates/k8x-kube/src/kubeconfig/overlay.rs` — stub → implement (design §3.1); may add private helpers in the same file only.
- `crates/k8x-kube/src/kubeconfig/mod.rs` — **only** the `pub mod overlay;` line (already added) — no other change.

Zone **B** (OpenCode `ai/oc/cs-10a-term`):
- `crates/k8x-term/src/{shell,utf8,pin,session,wire}.rs` — stub → implement (design §3.2). New private modules inside `crates/k8x-term/src/` allowed (NOT `src/sensitive/**` = Zone A).
- `crates/k8x-app/src/terminal.rs` — stub → implement (design §3.3).
- `crates/k8x-app/src/state.rs` — add the `terminals` field (lazy store + manager) only.
- `crates/k8x-app/src/lib.rs` — **only** call `terminal::stop_window_terminals` next to `stop_window_logs` (page load Started + window Destroyed). Command registration already done.
- `ui/src/lib/bindings.ts` — regen only (`just gen-types`); must not drift from the `[red]` commit.

Zone **C** (OpenCode `ai/oc/cs-10a-ui`):
- `ui/src/lib/terminal/{ipc,session,pin,focus}.ts` — stub → implement (design §4).
- `ui/src/components/terminal/TerminalView.tsx` — stub → implement (design §4.2 lifecycle + test ids).
- `ui/src/App.tsx` — wire `workbench.toggleTerminal` / `workbench.focusMain` handlers; `terminalFocus` =
  `terminalFocusOf(target)` in `whenContextOf` (when true, also `inputFocus = tableFocus = false`); bottom-zone
  `+ Terminal` button (`Terminal · N` targets, design §4.2); render `TerminalView` for `terminal` activities with
  `onSession` ⇒ shell `setSession`; terminal tabs never go through the logs `sessions.dispose` (close/confirm just
  closes the tab ⇒ unmount ⇒ `terminal_close`); keep-mounted rule (design §4.2: every terminal body of a zone stays
  mounted, a zone holding a terminal stays in the DOM with `hidden` when toggled off).
- `ui/src/index.css` — tokens/classes for `.terminal-view` only (no hex outside tokens).
- `openspec/changes/cs-10a-local-shell/**` — feature.md, ui-ux.md, evidence, ticking DoD (never design.md).

Planner-only (already done in `[red]` — implementers MUST NOT touch): `Cargo.toml`, `Cargo.lock`,
`crates/k8x-kube/Cargo.toml`, `crates/k8x-term/Cargo.toml`, `crates/k8x-app/Cargo.toml`, `ui/package.json`,
`ui/pnpm-lock.yaml` (Zone B; `@xterm/xterm@6.0.0` + `@xterm/addon-fit@0.11.0`, MIT, exact),
`ui/src/lib/commands/{registry,keybindings}.ts` descriptor/binding data, `ui/src/lib/api.ts` (header comment only),
`docs/vi/design/{ui-shell,ipc-contract}.md`, `docs/vi/TASKS.md`.

Recorded planner edits to pre-existing tests (in `[red]`; design §4.1): `ui/src/lib/commands/registry.test.ts`
(agent-forbidden list + `workbench.toggleTerminal`), `ui/src/lib/commands/registry.goto.test.ts` (catalog 18 → 20 +
same list), `ui/src/lib/commands/keybindings.test.ts` (frozen table + `mod+shift+m` → `workbench.focusMain`).

READ-ONLY acceptance tests (never edit/skip — test-integrity):
- `crates/k8x-kube/tests/overlay.rs`, `crates/k8x-term/tests/{session,pin,wire_terminal}.rs`
- `ui/src/lib/terminal/*.test.ts`, `ui/src/components/terminal/TerminalView.test.tsx`,
  `ui/src/lib/commands/registry.terminal.test.ts`, `ui/src/App.terminal.test.tsx`
- every pre-existing test (Rust `crates/*/tests/**`, `#[cfg(test)]`; UI `**/*.test.ts(x)`).

FORBIDDEN: `std::env::set_var` / `remove_var`; `unsafe`; `unwrap`/`expect`/`panic!` outside tests; new dependency
(crate or npm) beyond design §1; writing ANY kubeconfig other than the overlay (#29); copying clusters/users into the
overlay; logging terminal output, overlay content or kubeconfig data (path only at `debug`); IPC args carrying
program/argv/env/cwd/cluster/user/kubeconfig; WebGL xterm addon; `dangerouslySetInnerHTML`; `eslint-disable`;
marketing the pin as isolation ("isolated", "sandboxed") anywhere in UI/docs; other Zone A paths.

## Steps

- [x] 1. Planner: design + spec delta + stubs + failing tests + deps + bindings — commit `[red]`
- [ ] 2. Zone A: `overlay.rs` → `cargo test -p k8x-kube --test overlay` 31/31 on Windows (34/34 on Linux CI)
- [x] 2b. Zone A security-review fixes (design.md §3.1.1): `secure_overlay_base` (verified root + one-level
      non-recursive create + per-level verify, XDG fallback), verified sweep base, atomic `new-*` to `inst-*` instance
      dir (Windows: in place + young-dir grace), read-back handle re-check. Windows: `cargo nextest run -p k8x-kube`
      399/399, clippy `-D warnings`, fmt clean. Added tests (all in `crates/k8x-kube/tests/overlay.rs`, none existing
      changed): all-platform `secure_base_creates_verified_chain_and_is_idempotent`,
      `secure_base_without_create_reports_missing_and_creates_nothing`, `secure_base_fails_closed_without_usable_env`,
      `open_leaves_no_temporary_instance_dir`, `sweep_cleans_stale_temporary_dirs_but_never_fresh_ones`,
      `read_back_refuses_a_directory`.
      **Unix-only, written without compiling, MUST run on Linux/macOS CI:** `store_open_does_not_create_missing_ancestors`,
      `secure_base_refuses_permissive_k8x_or_term_dir`, `secure_base_refuses_symlinked_term_dir`,
      `sweep_refuses_permissive_base_and_deletes_nothing`; Linux only (`cfg(all(unix, not(macos)))`):
      `secure_base_refuses_permissive_xdg_runtime_dir`, `secure_base_falls_back_to_home_when_xdg_root_fails`,
      `secure_base_refuses_symlinked_xdg_root_and_permissive_home`. The "other uid owns `k8x`" case is simulated
      by mode (no root on CI); the owner check itself is unexercised.
- [ ] 3. `security-reviewer` on Zone A diff (MUST 1–7, 9) → fix → MERGE-OK in `design-review.md`
- [x] 4. Zone B `k8x-term`: utf8 → pin → shell → session → wire → `cargo test -p k8x-term` (pin 5/5, wire 4/4, session 11/11)
- [x] 5. Zone B `k8x-app`: `terminal.rs` + state + window hooks; `just gen-types && git diff --exit-code ui/src/lib/bindings.ts`
- [x] 6. Zone C UI: lib/terminal → TerminalView → App wiring; `just ui-check`
- [x] 7. `just it "-E 'test(e2e_kind_pin)'"` on kind (MUST 8) — log into evidence EVD-cs-10a-2
- [x] 8. `just check` · `just ui-check` · `BASE_REF=99c19c9 just guard` (Zone A only `crates/k8x-kube/src/kubeconfig/**` on `ai/cc/*`)
      Zone B part done: `just check` green (537/537) · `BASE_REF=b3fe2fd just guard` zoneA=0 / integrity OK
      (evidence/EVD-cs-10a-local-shell-3.txt; re-run after fix round 1 in EVD-cs-10a-local-shell-4.txt;
      re-run on base a2bf730 after security round 2 in EVD-cs-10a-local-shell-5.txt: 544/544, zoneA=0, integrity OK).
      Zone C part done (`ai/oc/cs-10a-ui`, base b0de765): `just check` green (549/549, 1 leaky pre-existing) ·
      `just ui-check` green (tsc + eslint + 1219/1219) · `BASE_REF=b0de765 just guard` zoneA=0 zoneB=0 / integrity OK ·
      `just it "-E 'test(e2e_kind_pin)'"` 1 passed — evidence/EVD-cs-10a-local-shell-6.txt.
- [ ] 9. `security-reviewer` on the full change (Zone A+B: pty env, IPC boundary, window scoping, credit) → MERGE-OK

## Zone B status (OpenCode, `ai/oc/cs-10a-term`)

Commits: `fecbdcd` (k8x-term: utf8/pin/shell/session/wire) + `cb2af63` (k8x-app: terminal.rs/state/lib hooks).
Additive deviation (no frozen signature change): `k8x_term::session` re-exports `kube::config::{Kubeconfig,
KubeconfigError}` — `k8x-app` has no direct `kube` dependency and must call `Kubeconfig::read()` (design §2/§3.3).
App-layer review items (feature.md B108): per-window cap 8 (re-checked after open), foreign/unknown ⇒ `notFound`,
lazy store after one `sweep_dead_instances`, `stop_window_terminals` on PageLoad Started + Destroyed, sink
self-heals a dead channel off-thread (never inline — the waiter delivers `Exit` through the same sink).
Evidence: `evidence/EVD-cs-10a-local-shell-{1,2,3,4}.txt` (1 = screenshot deferred, DECISIONS #32 / Zone C).

Fix round 1 (independent verifier `VERDICT=FAIL` → fixed, gates re-run green): commits `4a41907` + `b45ca89`.
- [MAJOR] `k8x-app/terminal.rs`: `read_user_kubeconfig` echoed `KubeconfigError` Display into the IPC error;
  `Parse` carries a serde-saphyr snippet (~64 char of file content, can hit a token/client-key line — MUST 9).
  Now `kubeconfig_load_reason` maps every variant to a static, content-free reason (path only); never `{err}`.
- [MINOR] `k8x-term/session.rs`: `open` inserted into `state.sessions` after spawning threads → an immediately
  exiting shell leaked a dead session into the map/caps. Now inserted before any thread spawn (waiter removal wins).
Re-run: `just check` 537/537 (1 leaky pre-existing) · `BASE_REF=b3fe2fd just guard` zoneA=0 / integrity OK ·
`just it "-E 'test(e2e_kind_pin)'"` 1 passed — all in `evidence/EVD-cs-10a-local-shell-4.txt`. Only Allowed files
touched; no Zone A / test / dependency change. `just ui-check` still pending Zone C (`ai/oc/cs-10a-ui`).

Security round 2 — Zone B MUST Z1–Z7 (binding `security-review-zone-a.md`, base `a2bf730`):
commits `8a96d2d` [red] (Z4 test) → `8304afa` [green] (Z4) → `f6c0d26` [green] (Z1/Z2).
- [Z1] `init_runtime` now obtains the base ONLY via `secure_overlay_base(&OverlayDirEnv::from_process(), true)`;
      `Ok(None)` ⇒ error, any `Err` refuses the terminal (no `/tmp`/temp fallback); the SAME verified `PathBuf`
      feeds `sweep_dead_instances` + `OverlayStore::open`. `overlay_base_dir` no longer used for I/O.
- [Z2] `get_or_init_runtime` holds the `AppState.terminals` async lock across the off-runtime init ⇒ sweep + open
      exactly once per process under concurrent first opens; store (holding the instance lock) kept in `AppState`
      for the process lifetime. Failed init not cached (retryable).
- [Z4] `PinMonitor` read-back now runs on a dedicated worker thread (off the async runtime) with a 2 s timeout ⇒
      `Unreadable`/pin lost; single-flight per session (a blocked FIFO never piles up reads). New unit test
      `blocked_pin_read_times_out_and_stays_single_flight` (additive, in `pin.rs`; no acceptance test touched).
- [Z3/Z5/Z6/Z7] audited, already compliant (overlay removed only post-exit; `KUBECONFIG` only on `CommandBuilder`
      via `kubeconfig_env_value`, no `set_var`; `Config` paths at `debug` only, never audit/MCP; read-back
      `PinStatus` never app/window/agent state). Detail in `evidence/EVD-cs-10a-local-shell-5.txt`.
Re-run: `just check` 544/544 (1 leaky pre-existing) · `cargo nextest -p k8x-kube -p k8x-term` 420/420 ·
`BASE_REF=a2bf730 just guard` zoneA=0 / integrity OK · `just it "-E 'test(e2e_kind_pin)'"` 1 passed — all in
`evidence/EVD-cs-10a-local-shell-5.txt`. Only Allowed files touched; no Zone A / acceptance-test / dependency
change. `just ui-check` still pending Zone C (`ai/oc/cs-10a-ui`).

Security round 3 — Zone B review findings M1/M2/L1/L2/L3/L6 (commits `e187205` [red] → green fix commit):
- [M1] exit path no longer waits unboundedly for the reader: after the child is reaped the waiter stops the
      threads, drops the master, joins the pin thread and waits for the reader through a done-channel with a
      1.5 s bound (a detached job holding the pty slave keeps `read` blocked on Unix). Then overlay removed, `Exit`
      sent, caps released. `Session.finalized` (checked under the sink lock, set together with `Exit`) keeps an
      abandoned reader silent. Test `background_job_holding_pty_does_not_block_exit` (`#[cfg(unix)]`, unverified
      on this Windows host).
- [M2] kubeconfig load logic moved to `k8x_term::kubeconfig_load` (static `REASONS`, never `Display`); `k8x-app`
      delegates. Tests in `tests/hardening.rs` (invalid YAML next to `token`/`client-key-data`, missing file,
      wrong kind; message/path secret-free and from the static set).
- [L1] the child is polled via `try_wait`; `reaped` is set under the child+killer locks, `close` skips signals once
      set; after `CLOSE_GRACE` (2 s) it escalates to `Child::kill()` (SIGHUP then SIGKILL on Unix).
- [L2] reader + writer taken from the master BEFORE `spawn_command`; a thread-start failure after spawn kills and
      reaps the child before the overlay is removed (`abort_open`).
- [L3] cap slot reserved under the state lock (`State.reserved`, RAII `Reservation`), released on every failure.
- [L6] `default_shell()` now returns `Result<ShellCommand, K8xError>`; Windows uses
      `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` (`windows_powershell_path`), missing/empty/
      relative SystemRoot fails closed. (Signature change vs design §3.2; the only caller is `k8x-app`.)
- Follow-ups (documented, not done): L4, L5, L7 per the security review. Residual: an abandoned reader thread
  lives until the slave holder dies (bounded, silent; no unsafe fd tricks).

## Zone C status (OpenCode, `ai/oc/cs-10a-ui`)

Base b0de765. Red state verified first: 36 failed / 12 passed of the 48 terminal tests (planner Status).
Implemented the 7 Allowed files: `ui/src/lib/terminal/{ipc,session,pin,focus}.ts`,
`ui/src/components/terminal/TerminalView.tsx`, `ui/src/App.tsx`, `ui/src/index.css`.
Terminal IPC only in `ipc.ts` (typed IpcError rethrown verbatim on open/write/resize; ack/close swallow;
close idempotent); TerminalView lifecycle per design §4.2 (reopenToken, pending-ack flush, token-only
xterm theme, jsdom-guarded observers); App wiring per design §4.2 + rulings A2 (stop-confirm copy),
About lists `unset current-context — drops the pin`, best-effort wording, switched context as React text.
Keep-mounted: every terminal body stays mounted; a zone holding a terminal stays in the DOM `hidden`
when toggled off; terminal tabs never use logs `sessions.dispose` (unmount ⇒ `terminal_close`).
Gates (evidence/EVD-cs-10a-local-shell-6.txt): `just check` 549/549 (1 leaky pre-existing; +5 vs EVD-5 =
round-3 hardening tests now in base) · `just ui-check` tsc + eslint + 1219/1219 · `BASE_REF=b0de765 just guard`
zoneA=0 zoneB=0 / integrity OK · `just it "-E 'test(e2e_kind_pin)'"` 1 passed · bindings no drift.
Two earlier ui-check runs flaked ONLY on the pre-existing timing test
`src/lib/logs/search.hardening.test.ts` (1039 ms vs 1000 ms budget under load); later full runs green —
no test edited. GUI EVD-cs-10a-1 remains deferred (pre-demo) per DECISIONS #32.
Only Allowed files touched; no Zone A/B, acceptance-test or dependency change.

## Verification

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4
cargo test --locked -p k8x-kube --test overlay -p k8x-term --test session --test pin --test wire_terminal
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run src/lib/terminal src/components/terminal src/lib/commands/registry.terminal.test.ts src/App.terminal.test.tsx
just check && just ui-check && BASE_REF=99c19c9 just guard
just kind-up && just it "-E 'test(e2e_kind_pin)'"
```

## Status (planner, `[red]` commit)

New tests: **Rust 57 fns** (51 run on Windows: 10 green / 41 red) · **UI 48** (12 green / 36 red). Pre-existing UI
1171/1171 green.

| File | Tests | With stub |
|---|---|---|
| `crates/k8x-kube/tests/overlay.rs` | 37 fns — 31 run on Windows, 34 on Linux (4 unix-only, 2 windows-only, 1 linux, 1 macos) | Windows: 5 green guards (`env_value_fails_closed…`, `read_back_caps_size`, `build_rejects_unknown_context`, `errors_never_echo…`, `read_back_rejects…`), 26 red |
| `crates/k8x-term/tests/pin.rs` | 5 | 1 green (`not_applied_reason_is_wsl`), 4 red |
| `crates/k8x-term/tests/session.rs` | 11 | 1 green (e2e skips without `K8X_E2E`), 10 red |
| `crates/k8x-term/tests/wire_terminal.rs` | 4 | 3 green (shapes), 1 red (`to_wire`) |
| `ui/src/lib/terminal/ipc.test.ts` | 8 | 8 red |
| `ui/src/lib/terminal/session.test.ts` | 7 | 1 green (initial state), 6 red |
| `ui/src/lib/terminal/pin.test.ts` | 7 | 1 green (applied ⇒ null), 6 red |
| `ui/src/lib/terminal/focus.test.ts` | 2 | 1 green (negative cases), 1 red |
| `ui/src/components/terminal/TerminalView.test.tsx` | 10 | 10 red |
| `ui/src/lib/commands/registry.terminal.test.ts` | 8 | 8 green (descriptor/binding data is planner-owned, already in) |
| `ui/src/App.terminal.test.tsx` | 6 | 1 green (not offered before connect), 5 red (incl. keep-mounted rule) |

At `[red]`: `just check` / `just ui-check` are expected RED at nextest / vitest only (fmt, clippy, deny, tsc, eslint
clean). `just guard` reports the manifest changes (Cargo.toml ×4, `ui/package.json`) — needs the human
`integrity-ack` label (new deps: `portable-pty`, `@xterm/xterm`, `@xterm/addon-fit`).

## Definition of Done

- [ ] All tests above green on Windows + Linux CI (unix-only tests run on CI); no pre-existing test edited except the
      three recorded planner edits above
- [ ] `just check`, `just ui-check`, `just guard` (with `integrity-ack` for the manifests) green; bindings do not drift
- [x] `just it "-E 'test(e2e_kind_pin)'"` green on kind (MUST 8)
- [ ] No `set_var`, `unsafe`, new dependency, credential in overlay, log of overlay/terminal content
- [ ] `security-reviewer` MERGE-OK (Zone A + B) recorded in `design-review.md`
- [x] UI: both themes, `Icon` + tokens, CS-16a focus rules (`terminalFocus` passthrough, `mod+shift+m` escape)
      (Zone C: token-only xterm theme covers both themes by construction; `+ Terminal` is ASCII text per
      design §4.2 — no new icon; focus rules test-verified. Visual both-themes screenshot deferred with
      EVD-cs-10a-1 per DECISIONS #32.)
