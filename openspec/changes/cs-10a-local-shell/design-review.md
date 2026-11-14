# cs-10a-local-shell — Design review (Claude, 2026-11-14)

Reviewed: `feature.md` + `ui-ux.md` (commit `a71e182`) and the aligned `proposal.md`/`design.md` (`a3c1dfa`), against the 57 Rust and 48 UI committed tests (`0056322` `[red]`), the 3 recorded old-test edits, `docs/vi/design/terminal-context-pin.md` (Zone A MUST 1–10) and DECISIONS #29/#34/#35/#36.

Process:
- qwen spec review: PASS, 5 MINOR, fixed in `a3c1dfa`.
- Docs written by a Claude Sonnet subagent. The qwen designer was skipped because the provider content filter blocks credential-heavy specs.
- qwen design review: PASS, 5 MINOR.
- Final approval: Claude, DECISIONS #28.

Zones:
- **Zone A:** `kubeconfig/{overlay.rs,mod.rs}`. Implemented by the Claude/Sonnet implementer on this branch. **security-reviewer is mandatory.**
- **Zone B:** `k8x-term`, `k8x-app` terminal/state/lib. Done by OpenCode on a stacked `ai/oc/*` branch. **security-reviewer is mandatory.**
- **Zone C:** UI. Done by OpenCode on a stacked `ai/oc/*` branch.

New dependencies `portable-pty` 0.9.0, `@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0 are the locked stack (ADR 007). At PR time a human adds the `integrity-ack` label for the manifest findings.

## Assessment

- Every MUST item of `terminal-context-pin.md` maps to tests; the kind e2e test covers MUST 8.
- The pin is described as best-effort everywhere. Pin loss (overlay removed or unreadable, empty current-context, switched context, WSL) is detected and shown.
- The overlay is credential-free, built from a struct, and copies the cluster/user verbatim from the merged config. Writes use a per-instance local dir, `create_new` and 0600.
- `KUBECONFIG` is set only on the pty `CommandBuilder`. The overlay is removed only after the shell exits. Read-back is capped and never becomes app or window state.
- `workbench.toggleTerminal` has `agentAllowed:false` and takes no arguments (DECISIONS #34).

## Rulings (binding)

1. **A1 (no backend check against the window's context):** accepted for 10a.
   - The UI passes the window's pinned context and namespace.
   - Agents cannot reach this path: the registry command has no args, `agentAllowed:false`, and agents have no raw IPC.
   - A compromised webview can already connect to any kubeconfig context, so this check adds no boundary today.
   - **Follow-up before CS-19/CS-20:** bind the window to its pinned context in the backend and reject a mismatch. security-reviewer re-assesses A1 at merge.
2. **A2 (stop-confirm dialog):** for terminal tabs the implementer must use terminal wording, never the logs copy ("Stop log stream"). The proposal in ui-ux.md §5 is the default.
3. **`unset current-context`:** the About copy must say it **drops the pin**, not that it edits the user's file.
4. **MUST 3 / MUST 5 vs the tests:** the tests are authoritative.
   - `"x: y"` is accepted when it exists in the config.
   - Only the direct child process is awaited (Q5).
5. **qwen design-review MINORs:** ui-ux statements that are not pinned (refused write/resize dropped silently, prompt timing, focus target, next-step wording) are proposals, not contract.
6. **Accepted UI deviations:**
   - D1: long context names wrap but stay selectable.
   - D4: the reused inline confirm dialog keeps the existing focus behaviour.
   - D10: the terminal error shows the IpcError message plus the proposed next step "close and reopen the tab".
7. **Review items without an automated test:** checked by Claude and security-reviewer in code review.
   - WSL branch of `SessionManager::open`.
   - The per-window cap of 8.
   - `notFound` for another window's session.
   - Cleanup when a window is destroyed.
   - MUST 7 (read-back never becomes window state).
   - `mod+j` still toggles the panel from inside the terminal; accepted.

## Notes implementers MUST follow

1. Implement against the frozen stubs only; do not change tests (the 3 recorded old-test edits are already applied).
2. **Zone A only on this Claude branch.**
   - Never log overlay content.
   - Never call `std::env::set_var`.
   - No `unsafe`.
   - Windows ACL check via the inherited profile ACL, verified by the `icacls` test.
3. **Zone B:**
   - Env only on `CommandBuilder`.
   - Delete the overlay only after the child exits.
   - Credit window of 256 KiB.
   - Validate `TerminalOpenRequest` (`deny_unknown_fields`, name rules, DNS-1123 namespace, size bounds) before spawning.
   - No credentials in errors.
4. **Zone C:**
   - xterm output rendered only through xterm; no HTML from pty output.
   - Icons via `Icon`, colours via tokens, both themes.
   - The terminal adapter lives only in `ui/src/lib/terminal/ipc.ts` (Q9 exception to DECISIONS #14).
5. Run `CARGO_BUILD_JOBS=4`. Disk is tight; do not create extra target dirs.

VERDICT: APPROVED
Reviewed-Commit: a71e182df352ee694581d958f27fd1c79f1f2df1

## Addendum (2026-11-14): Zone A security review → binding MUST Z1–Z7 for Zone B
See `security-review-zone-a.md`. In short, Zone B must:
- get the base only through `secure_overlay_base(env, true)` and fail closed on any error;
- sweep once, then open, and keep the `OverlayStore` alive for the life of the process;
- remove the overlay only after the child process has exited;
- run read-back off the async runtime with a timeout, single-flight per session;
- set `KUBECONFIG` only on the `CommandBuilder`;
- log `Config` errors (they contain paths) at `debug` at most;
- never turn read-back into app or window state.
