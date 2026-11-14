# cs-10b-pod-exec — Feature description

- Surfaces: UI + IPC (5 `pod_exec_*` commands) + Rust crates. No CLI command (`resource.shell` has `cliEquivalent: null`). Stages: **10b-1** Zone B (`crates/k8x-kube/src/exec.rs`, `crates/k8x-term/src/pod_exec.rs`, `crates/k8x-app/src/{pod_exec,state,lib,commands}.rs`), **10b-2** Zone C (`ui/src/lib/terminal/podExec.ts`, `ui/src/lib/commands/*`, `ui/src/components/terminal/*`, `ui/src/App.tsx`, Inspector header button) — design.md §0, tasks.md. No Zone A part.
- Depends on: CS-10a (`TerminalView`, `reduceTerminalEvent`, ack-after-xterm-parse rule, `Utf8Carry`, `PtySize`, credit constants), CS-15 (`logs.rs` credit/Notify registry pattern), CS-08a (row keys, Inspector), CS-16a (command registry/keybindings), CS-18a (bottom zone), CS-ui-q1 (`Icon`, tokens). DECISIONS #37 (kube `ws` approved, commit `3ef8933`).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces §3/§4, threat model §6), `tasks.md`, `specs/terminal/spec.md`; DECISIONS #28, #29, #32, #34, #35, #37; tests (READ-ONLY, committed `92e1b16` `[red]`, **43 tests**):
  - K = `crates/k8x-kube/tests/pod_exec.rs` (14), T = `crates/k8x-term/tests/pod_exec.rs` (17), U = `ui/src/lib/terminal/podExec.test.ts` (8), R = `ui/src/lib/commands/registry.test.ts` (3: 2 new + 1 evolved) and `keybindings.test.ts` (1 evolved).

## 1. Goal

From a pod row (key `s`), the Inspector "Shell" button or the palette, the user opens an interactive tty shell (`/bin/sh`, or `/bin/bash` when chosen) in a main container of that pod, in a terminal tab of the bottom panel. It runs over the Kubernetes exec WebSocket on the window's own connection — never `kubectl`, never a new client, never the kubeconfig `current-context` — and says clearly how it ended (exit code, shell missing, RBAC denied, connection lost).

## 2. Users & entry points

- Who: cluster operator / developer in the desktop app. **Never an AI agent** (DECISIONS #37, #34): `resource.shell` is `agentAllowed: false`, no MCP/ACP/app-control path (B24, B25, B32).
- Entry points:
  - Row key `s` on a selected pod row (`{ key: "s", command: "resource.shell", when: "tableFocus", handledBy: "view" }`; PodsTable already maps `s` → `"shell"`).
  - Inspector header button `Shell` (file named in `ui-ux.md` §3).
  - Command palette `> Shell` (`resource.shell`, category `Resource`, when `clusterConnected`, args `POD_ARGS` = `{namespace, name}`, `mutating: true`).
  - IPC (Rust-side contract, design §3.3): `pod_exec_open` (Channel `PodExecEvent`), `pod_exec_write`, `pod_exec_resize`, `pod_exec_ack`, `pod_exec_close`.
- `PodExecOpenRequest` = `{ clusterId, namespace, pod, container, shell: "sh" | "bash", cols, rows }` and nothing else (`deny_unknown_fields`). The webview never sends a command, argv, env or context.

## 3. Behaviour

Notation: `K › name`, `T › name` (Rust fn), `U › "title"` (UI `it`), `R › "title"`. Items without a frozen test carry an evidence ID or are marked **review**; they are the designer's reading of design.md and must be approved before code. Evidence IDs are listed at the end of this section.

**Target, shell and argv (K)**

- B1. Given a shell enum, then `ExecShell::Sh.argv()` = `["/bin/sh"]` and `Bash.argv()` = `["/bin/bash"]` — one fixed absolute path, no `-c`; and only the strings `sh`/`bash` deserialize. → K › `shell_argv_is_one_fixed_absolute_path`, K › `shell_wire_is_sh_or_bash_only`
- B2. Given a valid namespace (RFC 1123 label), pod (subdomain ≤ 253) and container (label ≤ 63), then `ExecTarget::new` accepts it. → K › `exec_target_accepts_valid_names`
- B3. Given an invalid name (path characters, `..`, control chars, over-long), then `ExecTarget::new` fails with an `IpcValidation` naming `namespace`, `pod` or `container`, never echoing control characters. → K › `exec_target_rejects_invalid_names_naming_the_field`
- B4. Given an open call, then exactly ONE `GET …/pods/<pod>/exec` is sent with `stdin=true&stdout=true&tty=true`, `container=<c>` and `command=<argv[0]>` (stderr is merged into stdout by the runtime). → K › `exec_request_is_one_get_with_fixed_argv_tty_and_container`

**Request validation (T)**

- B5. Given `PodExecOpenRequest` JSON with an unknown field (`command`, `env`, `context`, …) or a `shell` string other than `sh`/`bash`, then deserialization fails and nothing is sent to the API server. → T › `open_request_wire_shape_rejects_unknown_fields_and_shell_strings`
- B6. Given a blank or > 253-char `clusterId`, an invalid namespace/pod/container, or an out-of-bounds size, then `validate()` fails naming the offending field; a valid request yields target and size unchanged. → T › `open_request_validation_names_the_field`
- B7. Given the wire types, then `PodExecEvent` serializes as `{type:"output", seq, data, bytes}` / `{type:"exit", seq, exit}`, `ExecExit` as `{kind: exited|shellNotFound|failed|connectionLost, …}` and the handle as `{sessionId}` (camelCase). → T › `event_and_handle_wire_shapes`

**Session (T)**

- B8. Given a connected pod, when a session is opened, then the connector is called once and stdout is delivered as `Output {seq, data, bytes}` with `seq` from 1, +1 per event. → T › `open_connects_once_and_streams_output_with_seq_and_bytes`
- B9. Given an open session, when the user types, then `write` reaches the remote stdin; a write above `TERMINAL_MAX_WRITE_BYTES` (64 KiB) is rejected. → T › `write_reaches_remote_stdin_and_oversized_write_is_rejected`
- B10. Given an open session, when the tab is resized, then the new size reaches the remote tty (`stty size` shows it). → T › `resize_is_forwarded_to_the_remote_tty`, e2e T › `e2e_kind_exec_sh_roundtrip_resize_and_exit_code` (EVD-1)
- B11. Given a producer faster than the consumer, then output is read only while the 256 KiB credit window allows (outstanding ≤ window + one chunk) and resumes after `ack`. → T › `output_is_credit_gated_until_ack`
- B12. Given a multi-byte UTF-8 sequence split across two reads, then the output text is reassembled. → T › `utf8_split_across_reads_is_reassembled`

**How it ends (K classify, T)**

- B13. Given the exec status frame, then `Success` → `Exited{code:0}`; `NonZeroExitCode` with a parseable `ExitCode` cause → `Exited{code}`. → K › `classify_success_and_exit_codes`
- B14. Given a failure whose message says `no such file or directory` or `executable file not found`, then the result is `ShellNotFound` (message used only to classify). → K › `classify_missing_shell_as_shell_not_found`
- B15. Given any other failure, then the result is `Failed{reason}` with a reason token only; the server message is never echoed. → K › `classify_other_failures_never_echo_the_message`
- B16. Given the session ends, then `Exit` is the last event, nothing follows, the slot is freed and the id is remembered so `close` stays idempotent. → T › `exit_status_is_the_last_event_and_frees_the_slot`
- B17. Given stdout EOF with no status within `CLOSE_EXIT_TIMEOUT` (5 s), then the last event is `Exit{connectionLost}`. → T › `stream_lost_without_status_reports_connection_lost`
- B18. Given `/bin/bash` in a container without bash, then the session ends with `ShellNotFound` (no automatic fallback); the UI names `/bin/bash`, suggests `/bin/sh` and offers "Open with /bin/sh". → T › `e2e_kind_exec_bash_missing_reports_shell_not_found` (EVD-1); copy: U › `execExitMessage explains non-normal endings`; the action button: **review** + EVD-3
- B19. Given a working shell, when the user runs `exit 3`, then the session ends with `Exited{code:3}` and the tab shows the code. → T › `e2e_kind_exec_sh_roundtrip_resize_and_exit_code` (EVD-1)

**Errors (K)**

- B20. Given a 403 on exec, then `K8s{Forbidden, reason}` with a hint naming `pods/exec`, the namespace and a `kubectl auth can-i create pods/exec -n <ns>` check (not claiming only one verb); the server message is never in `Display`/`Debug`; exactly one request (no retry). → K › `forbidden_exec_maps_to_pods_exec_rbac_hint_without_retry`
- B21. Given a 403 whose body cannot be parsed as a `Status`, then it is still `Forbidden` (classified by HTTP code). → K › `forbidden_with_unparseable_body_is_still_forbidden`
- B22. Given a missing pod, then `K8s{NotFound}` whose hint names the pod and namespace. → K › `missing_pod_maps_to_not_found`, e2e K › `e2e_kind_exec_missing_pod_is_not_found` (EVD-1)
- B23. Given a transport failure (`Service`/`Auth`/`UpgradeConnection`/other) or a handshake past `timeout`, then `K8s{Unknown}` with static text (reason `timeout` for the hang); the source error's Display (URL, headers, plugin output) is never used. → K › `transport_errors_map_to_static_text`, K › `hung_handshake_times_out_with_static_error`

**Agent gate (R)**

- B24. Given `resource.shell`, then its descriptor is `{title:"Shell", category:"Resource", when:"clusterConnected", mutating:true, agentAllowed:false, cliEquivalent:null}`, required args `["namespace","name"]` and no other property; an agent dispatch returns `agentForbidden` before args are read and the audit records `args: null`. → R › `resource.shell: Resource, pod args, agent-forbidden, no CLI form (CS-10b)`
- B25. Given the catalog, then `resource.shell` is the ONLY mutating command and is in the closed-to-agents list. → R › `the only mutating command is resource.shell (CS-10b planner edit, design §4.2)`, R › `only switchContext and toggleTerminal are closed to agents …` (evolved; lists `resource.shell`)
- B26. Given the default keybindings, then `s` → `resource.shell` (view-handled, when `tableFocus`) is in the frozen table. → `keybindings.test.ts › binds exactly the frozen chords` (evolved)

**Ownership, caps, lifecycle (T)**

- B27. Given 8 sessions in a window or 16 in the process, then a further open is refused with `IpcValidation` BEFORE any connect (counted separately from local shells). → T › `caps_are_enforced_before_connecting`
- B28. Given a failed connect, then the error is returned once, no retry, and the slot is free. → T › `connect_error_is_returned_once_and_frees_the_slot`
- B29. Given a session of window A, when window B uses its id (write/resize/ack/close), then it gets the same error as for an unknown id and the session stays open. → T › `foreign_window_is_treated_like_an_unknown_id`
- B30. Given `close`, then the WebSocket is aborted, the pump stops and no event is delivered after `close` returns. → T › `close_aborts_and_nothing_is_delivered_afterwards`
- B31. Given `close_window(label)` (reload/destroy) or `close_cluster(clusterId)` (disconnect/reconnect-replace), then only the matching sessions are closed and counted. → T › `close_window_and_close_cluster_close_only_their_sessions`; the app hooks (`stop_window_pod_execs` ×2 in `lib.rs`, `stop_cluster_pod_execs` ×2 in `commands.rs`) are glue: **review** + EVD-2
- B32. Given a window's `clusterId`, then `pod_exec_open` uses `state.connections[clusterId]` only (`NotFound` if not connected), never a new client or the kubeconfig `current-context`; the 5 commands are not reachable from any MCP/ACP/agent path. → **review** (security-reviewer; design §6 T2, T6) + EVD-2

**UI adapter and helpers (U)**

- B33. Given browser/mock mode, then `openPodExec` rejects with `Pod shell needs the k8x desktop app.` and calls no IPC. → U › `rejects with POD_EXEC_NEEDS_DESKTOP and never calls IPC`
- B34. Given the desktop app, then `openPodExec` sends exactly the 7 request keys and one Channel and delivers early events in order. → U › `sends exactly the 7 request keys, one Channel, and delivers early events in order`
- B35. Given a session, then `write/resize/ack/close` use the session id, `ack` failures are swallowed, `close` is idempotent and cuts delivery. → U › `write / resize / ack / close use the session id; close is idempotent and cuts delivery`
- B36. Given a typed `IpcError` from `pod_exec_open` (e.g. RBAC 403), then it is rethrown verbatim and no event is delivered. → U › `a typed IpcError (e.g. RBAC 403) is rethrown verbatim and nothing is delivered`
- B37. Given nothing chosen, then the default shell is `sh`. → U › `default shell is /bin/sh`
- B38. Given exec events, then `toTerminalEvent` passes output through and maps exit → `code` for `exited`, else `null`, so the CS-10a reducer (seq de-dup, credit ack, exit) is reused. → U › `toTerminalEvent maps onto the CS-10a reducer contract`
- B39. Given an exit, then `execExitMessage` is `null` for `exited` (any code), names `/bin/bash` and `/bin/sh` for `shellNotFound`, says "connection" for `connectionLost`, shows the reason token for `failed` and "unknown" when the reason is absent. → U › `execExitMessage explains non-normal endings`
- B40. Given the container list of a pod, then only `main` containers are offered (init and ephemeral excluded), the default is `defaultContainer` when listed else the first main container, and the picker is shown only with more than one main container. → U › `execContainers lists main containers only and picks the default`

**UI behaviour not pinned by a frozen test (design §4.2 delegates it to `ui-ux.md`)**

- B41. Given a selected pod row, when the user presses `s` (or clicks Inspector `Shell`, or runs `> Shell`), then the "Shell (s) is not available yet" hint is gone and the container/shell flow starts (picker only with > 1 main container; otherwise open directly with `/bin/sh`). → `PodExecPicker.test.tsx` / App test (implementer, tasks.md) + EVD-3
- B42. Given the picker, then the user can choose the container and `/bin/sh` (default) or `/bin/bash` by keyboard, and `Esc` cancels with no IPC. → `PodExecPicker.test.tsx` + EVD-3
- B43. Given an opened session, then a bottom-panel tab appears with pod/container in its title, keeps running when hidden or when another tab is active, and uses the CS-10a xterm view (ack only after xterm parsed the bytes, OSC 8 off, escapes only into xterm). No pin banner and no "About terminal pinning" (there is no overlay). → CS-10a `TerminalView.test.tsx` rules + EVD-3
- B44. Given a live pod shell, when the tab is closed, then the existing stop-session confirm appears (terminal copy) and `Stop and close` calls `pod_exec_close`; an exited tab closes without confirm. → App test (implementer) + EVD-3
- B45. Given the session ended, then the tab shows how it ended (B39 text or the exit code), keeps the last output read-only and offers `Reopen` (same container/shell); after `ShellNotFound` of `/bin/bash` it also offers `Open with /bin/sh`. → EVD-3
- B46. Given open fails (typed `IpcError`: Forbidden, NotFound, validation, cap), then the tab shows the message and hint as text with `Reopen`, and nothing else starts. → EVD-3

**Evidence (design §7, DECISIONS #32)**
- EVD-cs-10b-pod-exec-1: `just it "-E 'test(e2e_kind_exec)'"` log (B10, B18, B19, B22) — mandatory.
- EVD-cs-10b-pod-exec-2: `just check` + `just ui-check` + `just guard` logs (B31 hooks, B32, whole suite) — mandatory.
- EVD-cs-10b-pod-exec-3: GUI video ≤ 90 s (row `s` → picker → shell → resize → exit; RBAC 403 message), both themes — **deferred (pre-demo)** (B41–B46).

**Coverage check:** K 14 → B1–B4, B13–B15, B20–B23 (+ e2e missing pod → B22); T 17 → B5–B12, B16–B19, B27–B31 (+ 2 e2e → B10, B18, B19); U 8 → B33–B40; R 3 + keybindings 1 → B24–B26.

## 4. Flows

Main:
1. User selects a pod row and presses `s` (or Inspector `Shell` / palette `Shell`).
2. App resolves containers via the existing `resource_pod_containers` (`api.podContainers`); `execContainers` keeps main containers only.
3. One main container → open directly with `/bin/sh`; several → picker (container + shell).
4. `openPodExec` → `pod_exec_open` (validate → `state.connections[clusterId]` → caps → `open_exec`, 30 s handshake).
5. Tab opens; `onData → pod_exec_write`, fit → `pod_exec_resize`, xterm parsed → `pod_exec_ack`.
6. Shell exits / connection ends → last `Exit` event → tab shows the outcome (B45).

Alternatives:
- **Shell missing:** `/bin/bash` → `ShellNotFound` → message naming `/bin/bash` + "Open with /bin/sh" → new session in the same tab with `shell: "sh"`.
- **RBAC 403 / pod gone / timeout / cap:** `pod_exec_open` rejects with the typed `IpcError`; the tab shows it (B46); one request, no retry.
- **Cancel:** `Esc` in the picker → nothing sent. Ctrl+C inside the shell is a keystroke to the remote tty. Closing a live tab → confirm → `pod_exec_close` (idempotent).
- **Reconnect / disconnect / reload:** `close_cluster` / `close_window` abort every affected WebSocket; the tab shows `connectionLost` (or is gone with the window). No automatic re-establishment; `Reopen` starts a new session.
- **Pod deleted while open:** the stream ends → outcome per the status frame (no special handling).

## 5. States & data

| State | Trigger | What user sees | Exit / IPC error |
|---|---|---|---|
| opening | `pod_exec_open` in flight (≤ 30 s) | tab with empty xterm; no spinner (as CS-10a) | — |
| live | first `Output` | remote prompt; typing and resize work | — |
| empty (no main container) | `execContainers` → `names: []` | nothing opens; inline message (ui-ux §4) | none (no IPC) |
| exited | `Exit{exited, code}` | last output read-only; exit code | `code` |
| shell not found | `Exit{shellNotFound}` | message naming the path + `Open with /bin/sh` | — |
| failed / lost | `Exit{failed,reason}` / `Exit{connectionLost}` | `execExitMessage` text | — |
| error: forbidden | 403 | permission message + `pods/exec` hint | `K8s{Forbidden}` |
| error: not found | 404 / no connection | pod/namespace message, or not-connected message | `K8s{NotFound}` / `NotFound` |
| error: unreachable / timeout / auth | transport, 30 s | static text | `K8s{Unknown}` |
| error: invalid input / cap | bad name; 8/window or 16/process | validation text naming the field, or cap text | `IpcValidation` |
| desktop-only | mock mode | `Pod shell needs the k8x desktop app.` | — |

## 6. Errors & messages

Pinned strings: `Pod shell needs the k8x desktop app.` (U); `execExitMessage` must contain `/bin/bash` and `/bin/sh` (shellNotFound), "connection" (connectionLost, case-insensitive), the reason token (failed) or "unknown" (reason absent). All other wording is a proposal for approval:

| Source | User-facing text (proposal) |
|---|---|
| `K8s{Forbidden}` | backend message + hint produced by `map_exec_error`: names `pods/exec`, the namespace and `kubectl auth can-i create pods/exec -n <ns>`; UI shows it as text, unmodified |
| `K8s{NotFound}` | backend message/hint naming the pod and namespace, as text |
| `NotFound` (no connection) | the IpcError message, as text |
| `K8s{Unknown}` / timeout | static backend text, as text |
| `IpcValidation` | backend message naming `namespace`/`pod`/`container`/`clusterId`/size, or the cap text |
| `shellNotFound` | "`/bin/bash` was not found in this container. Open with `/bin/sh` instead?" (must contain both paths) |
| `connectionLost` | "The connection to the pod was lost." |
| `failed` | "The shell ended with an error: `<reason token>`." / "… unknown error." |

Never echoed: exec URL, headers, tokens, server `Status` message, plugin output, stdin/stdout content (design §6 T4).

## 7. Security & privacy notes

- Webview is untrusted: the request is the 7-key struct (B5); shell is an enum → fixed argv, no `sh -c`, no string built from user/cluster text (B1); DNS-1123 validation before building `/namespaces/{ns}/pods/{pod}/exec` — kube-core does not percent-encode (B3, B6).
- Cluster = the window's connection only (B32). Exec is a **write** (mutation-capable): `mutating: true`; **no prod confirmation** in 10b (DECISIONS #37, design Q3).
- Limits: 8 sessions/window, 16/process, separate from local shells (B27); credit window 256 KiB + kube buffers 64 KiB (B11); write ≤ 64 KiB (B9); handshake 30 s; write/resize bounded by 5 s.
- Remote output is untrusted: only into xterm (OSC 52/8 off per CS-10a); never logged; tracing = ids + counts.
- Residuals (design §6): **R1** any first-party webview can exec on any connected `clusterId`; **R2 / A1 gate (DECISIONS #37)**: before CS-19/CS-20, `pod_exec_*` and `terminal_*` MUST be excluded from MCP/ACP/app-control by an explicit allow-list + test; **R3** kube reads 4xx bodies uncapped (spec owner tracks it in ipc-contract §20.8 / `03-security.md`, Zone A).

## 8. Out of scope

Ephemeral/debug containers in the picker (DECISIONS #37); init containers; arbitrary command or `-c` string; automatic shell fallback chain; stderr channel (tty merges); prod confirmation; agent/MCP/ACP exec; port-forward; file copy; session persistence/detach/auto-reconnect; kubeconfig overlay/pin for pod exec; a persisted shell-choice setting; any window→cluster binding (R1); changes to `terminal_*` / `SessionManager` / `TerminalOpenRequest`.

## 9. Spec conflicts / open questions

No blocking contradiction between proposal, design and the 43 tests. design.md deliberately overrides the proposal (separate `pod_exec_*` registry instead of a `terminal_open` `pod` variant and a `PodExec` backend in `SessionManager`, design §2). To confirm:

1. **Exec tab ↔ `TerminalView` contract is not frozen.** `TerminalView` takes `{activity, visible, onSession}` and opens a local shell from `activity` (CS-10a); design §4 / tasks.md only say it "accepts a pod-exec session via `toTerminalEvent`, no pin banner". How the pod target (namespace/pod/container/shell) is carried by the activity/tab, and whether the exec tab reuses activity kind `terminal` or a new kind, is unspecified. Needs a planner decision (`ui-ux.md` §9 Q-UX1).
2. **No frozen UI test for picker, tab, banners, confirm copy, `Open with /bin/sh`, row-key wiring (B41–B46).** Only helpers (U) and registry/keybinding tests are pinned; these map to implementer tests + EVD-3 (deferred pre-demo, #32). Reviewer to confirm that is acceptable for the design gate.
3. **UI wording** beyond the strings pinned in §6 is a proposal.
4. **403/404 hint wording** is produced by `k8x-kube` (Zone B); the UI shows it verbatim.
5. **design.md §8 still lists Q1–Q5 as open "defaults"**; DECISIONS #37 (2026-11-14) resolves Q1 (approved), Q2 (8/16), Q3 (no prod confirm), Q4 (ephemeral excluded) and A1/Q5. This document follows #37; the Q1 checkbox in tasks.md "Before any code" should be ticked by the spec owner (`ws` applied in `3ef8933`).
6. **`integrity-ack` label** is required on the 10b-1 PR (DECISIONS #37); tasks.md DoD does not mention it.
