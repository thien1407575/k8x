# cs-30-terminal-ui — Feature description

- Surfaces: UI (xterm terminal, CLI bar) backed by Rust detection
- Depends on: CS-10a (local shell + pin), CS-16a/b (`parseJump`, goto), CS-21/CS-23 (nav, window binding), CS-13a (discovery / `resolveResource`). Mirror/sensitive/Ask AI are **not** here (P3).
- Source of truth: proposal.md, design.md (frozen interfaces), tests: `crates/k8x-intent/tests/cli_parser.rs`, `crates/k8x-term/tests/osc_detector.rs` (30-1); 30-2/30-3 tests are added after the ui-ux gate.

## 1. Goal
A user who types `kubectl get pods -n checkout` in the app's terminal gets a one-click **Open in UI** chip to the same view in k8x, can Ctrl/Cmd+click resource names in the output to open their inspector, and can jump anywhere with the `:` CLI bar (k9s aliases included) — without the terminal being altered, and without k8x ever running anything on the user's behalf.

## 2. Users & entry points
- Who: cluster operator working in the terminal and the GUI side by side.
- Entry points: typing a supported command in a local-shell terminal tab; the chip at the end of the command row; Ctrl/Cmd+click on a name in `get` output; `:` (command `workbench.openCliBar`) when focus is not in an input / the terminal / an editor.

## 3. Behaviour (numbered, testable)
B1. Given a local shell with shell integration, when the user runs `kubectl get pods -n checkout`, then a command is detected with verb get, resource `pods`, namespace `checkout`. → `detector_emits_started_for_a_trusted_navigation_command`, `get_pods_in_namespace`
B2. Given any program prints an OSC 133/633 mark without the session nonce, then nothing is detected. → `forged_marks_without_the_nonce_are_dropped`, `detector_ignores_forged_command_line`
B3. Given `k` / `oc` / `kubecolor` / `kubectl.exe` / a full path, then they are recognised like `kubectl`; other programs are silently ignored. → `program_names_are_recognised`
B4. Given `delete`, `apply`, `edit`, `scale`, `config`, `port-forward` …, then no chip is offered. → `mutating_and_other_verbs_are_refused`
B5. Given `--context`, `--kubeconfig`, `--server`, `--token`, `--as`, … or `KUBECONFIG=… kubectl …`, then no chip is offered. → `context_override_flags_are_refused`, `env_prefix_is_refused`
B6. Given shell syntax (`;`, `&&`, `$(…)`, redirects), then no chip; a single `| grep x` pipe is allowed. → `shell_syntax_is_refused`, `a_single_pipe_is_allowed`
B7. Given logs/exec: `kubectl logs -f web-1 -c app --tail=50`, `kubectl exec -it web-1 -- sh`, then intents carry follow/container; nothing after `--` is parsed; exec opens the *inspector*, never an exec session. → `logs_flags`, `exec_stops_at_double_dash`
B8. Given an unterminated or oversized OSC, then buffering stays ≤ 4096 bytes and the stream recovers. → `overlong_osc_is_dropped_and_scanner_recovers`
B9. Given the same bytes split at any boundary, then the same marks result. → `marks_are_identical_for_every_split_point`
B10. Given arbitrary bytes / arbitrary command lines, then no panic. → `*_never_panics_on_arbitrary_*`
B11. (30-2) Given a local shell session, the integration is injected at spawn; a pod exec session gets none; `KUBECONFIG` is unchanged; WSL is skipped. → 30-2 tests
B12. (30-2) Output reaches the UI byte-identical; the chunk containing the `C` mark is split around a `Detected` event. → 30-2 tests
B13. (30-3) Chip shows only while the pin is applied; click navigates in the bound cluster; never writes to the terminal. → 30-3 tests
B14. (30-3) After a `get` finishes, names present in a live cache are links (Ctrl/Cmd+click → Inspector); Secrets output is never linked; no watcher is started. → 30-3 tests
B15. (30-3) `:` opens the CLI bar; `:dp` → Deployments; `:po -n x`, `:deploy/api`, `:ctx`, `:ns` behave as in the palette; Esc closes; unknown → inline error. → 30-3 tests

## 4. Flows
Main: spawn shell with integration → user types command → shell emits `E` (cmd) then `C` at Enter → Rust scanner validates the nonce, the parser yields an intent → `Detected` event → UI registers a marker + chip → user clicks the chip → UI navigates (existing navigation) → command output streams → shell emits `D;exit` → `CommandFinished` → UI linkifies the output rows → user Ctrl+clicks a name → Inspector.
Alternatives: unsupported/forged/other-CLI command → silent; pin lost → existing pin notice, chips hidden; shell without integration support (unknown shell, ConPTY strips marks, WSL) → the terminal works exactly as today, no chips; terminal closed → session ends, chips go with the buffer.

## 5. States & data
| State | Trigger | What the user sees | Notes |
|---|---|---|---|
| chip shown | `Detected` + pin applied + normal buffer | `↗ Open in <view>` at the right edge of the command row | |
| no chip | unsupported/forged/NotKube, pin lost/notApplied, alt screen | nothing | silent by design |
| link | name ∈ live cache | underlined name, tooltip `Open <kind>/<name> in Inspector (Ctrl+click)` | |
| no link | no cache / not found / Secrets | plain text | |
| CLI bar empty / typing / error / done | `:` … | see ui-ux.md | |
| target missing | chip clicked but object/kind not found | the destination view's normal empty/not-found state | no extra error surface |

## 6. Errors & messages
Chips and links have no error text of their own. CLI bar errors reuse the CS-16 messages verbatim (`query too long`, `invalid character`, `unknown flag`, `not a valid namespace name`, `expected one namespace`, …) plus `No such resource type` for an unresolved token. No message ever echoes terminal output, the command line, or cache names beyond what the user typed in the bar.

## 7. Security & privacy notes
PTY bytes and the command line are untrusted data; marks need the session nonce; only get/describe/logs/exec produce intents; the pin must be applied; no identity/cluster flags; the wire carries intent fields and a built label, never the raw argv; no output is logged, persisted, or sent to AI; linkify runs in the webview over the xterm buffer only and never links Secrets output; caps: 4096 B OSC, 2048 B line, 64 tokens, 2000 linkify rows, 500 links, 200 chips. Full table: design §5.

## 8. Out of scope
Mirror of `-f`/`-w`/port-forward; SensitiveDetector, Ask AI, "Detected" timeline, audit of terminal actions (P3); shim and plugin grammars (P4); Rust grid / `alacritty_terminal`; a settings UI/toggles; chips for mutating verbs; "Copy as k8x-intent"; hover cards with status/owner; `ai "…"`/`open` verbs in the CLI bar; reflecting `kubectl config use-context`; OSC 8 URL opening.

## 9. Spec conflicts / open questions
None blocking. Open questions with recommendations: `tasks.md` Q1–Q10.
