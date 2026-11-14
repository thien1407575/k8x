# cs-10a-local-shell — Feature description

- Surfaces: UI + IPC (5 `terminal_*` commands) + Rust crates. No CLI command. Zones: **A** `crates/k8x-kube/src/kubeconfig/overlay.rs`, **B** `crates/k8x-term/**` (new crate) + `crates/k8x-app/src/{terminal,state,lib}.rs`, **C** `ui/src/lib/terminal/**`, `ui/src/components/terminal/**`, `ui/src/App.tsx`, `ui/src/index.css` (design.md §0, tasks.md).
- Depends on: base `99c19c9`; CS-16a command registry/keybindings, CS-18a bottom zone, CS-ui-q1 `Icon` component and tokens (already merged on the stacked base). No other change.
- Source of truth: `proposal.md`, `design.md` (frozen interfaces, §5 MUST map, §6 threat model, §8 open questions), `tasks.md`, `specs/terminal/spec.md`; frozen stubs (`crates/k8x-kube/src/kubeconfig/overlay.rs`, `crates/k8x-term/src/*`, `crates/k8x-app/src/terminal.rs`, `ui/src/lib/terminal/*`, `ui/src/components/terminal/TerminalView.tsx`); `docs/vi/design/terminal-context-pin.md` (MUST 1-10 + verified kubectl behaviour table); `docs/vi/design/ui-shell.md` §27; `docs/vi/design/ipc-contract.md` §26; DECISIONS #29 (never edit the user's kubeconfig), #32 (GUI evidence deferred), #34 (agent never changes context), #35 (pin kept, best-effort), #36 (no glyph icons). Acceptance tests (READ-ONLY, committed in `0056322` `[red]`), **57 Rust fns + 48 UI tests**:
  - R1 = `crates/k8x-kube/tests/overlay.rs` (37 fns; 31 run on Windows, 34 on Linux: 4 unix-only, 2 windows-only, 1 linux-only, 1 macos-only)
  - R2 = `crates/k8x-term/tests/session.rs` (11), R3 = `crates/k8x-term/tests/pin.rs` (5), R4 = `crates/k8x-term/tests/wire_terminal.rs` (4)
  - U1 = `ui/src/lib/terminal/ipc.test.ts` (8), U2 = `session.test.ts` (7), U3 = `pin.test.ts` (7), U4 = `focus.test.ts` (2)
  - U5 = `ui/src/components/terminal/TerminalView.test.tsx` (10), U6 = `ui/src/lib/commands/registry.terminal.test.ts` (8), U7 = `ui/src/App.terminal.test.tsx` (6)
  - Recorded planner edits to 3 pre-existing tests (design.md §4.1; B99): `registry.test.ts`, `registry.goto.test.ts`, `keybindings.test.ts`.

**The pin is best-effort, always.** Everywhere below "pinned" means "pinned best-effort": the terminal tries to make `kubectl`/`helm`/`k9s` see the window's context and namespace, detects when that stops being true, and says so. It is never described as isolation, a sandbox or a guarantee (DECISIONS #35; B76, B86).

## 1. Goal

The user can open a local interactive shell (PowerShell on Windows, `$SHELL` elsewhere) in the bottom panel of a window. `kubectl`, `helm` and `k9s` typed in that shell see the kube context and namespace the window is connected to, without k8x ever writing the user's kubeconfig or putting a credential on disk. If the pin stops applying (overlay deleted/changed, `current-context` unset, `use-context` typed in the shell) the terminal shows a banner instead of silently pointing at another cluster.

## 2. Users & entry points

- Who: cluster operator / developer in the desktop app. **Not** an AI agent: `workbench.toggleTerminal` is `agentAllowed: false`; there is no MCP path to a shell (B42).
- Entry points:
  - Command palette `> Toggle Terminal` (`workbench.toggleTerminal`, when `clusterConnected`, no args, **no default key** in 10a, Q3).
  - Bottom-zone button `+ Terminal` (`data-testid="terminal-new"`, `aria-label="New terminal"`) while the bottom zone is shown.
  - Escape hatch `Ctrl/Cmd+Shift+M` (`workbench.focusMain`, only while a terminal has focus).
  - IPC (Rust-side contract): `terminal_open` (Channel `TerminalEvent`), `terminal_write`, `terminal_resize`, `terminal_ack`, `terminal_close`.
- `TerminalOpenRequest` = `{ contextName, namespace: string | null, cols, rows }` and nothing else (`deny_unknown_fields`). The backend validates the context-name and namespace rules and the size, reads the user's kubeconfig in Rust, and requires the context to exist in it; the session is bound to the calling window's label. See §9 (A1) about the window-context comparison.

## 3. Behaviour

Notation: `Rn › name` (Rust fn), `Un › "title"` (UI `it`). Platform-gated Rust tests are tagged. Every acceptance test appears at least once; MUST 1-10 are traced in the "MUST map" at the end of this section. kubectl facts come from the verified table in `terminal-context-pin.md` (kubectl v1.37.2, overlay A before the user's file B in `KUBECONFIG`).

**Overlay content (MUST 1)**

- B1. Given a context in the user's kubeconfig, when the overlay is built and serialized, then the JSON has exactly the top-level keys `apiVersion`, `contexts`, `current-context`, `kind` (`v1`, `Config`), exactly ONE context entry with keys `context` + `name`, and context keys only among `cluster`, `user`, `namespace`, `extensions`. → R1 › `overlay_json_has_only_allowed_top_level_keys`
- B2. Given fixture users carrying token, client-key/client-certificate data, username/password, auth-provider and exec plugin, when the overlay of either context is serialized, then its bytes contain none of `clusters`, `users`, `token`, `client-key`, `client-certificate`, `exec`, `auth-provider`, `password` (case-insensitive) and none of the fixture's marker strings (server, CA data, token, key, cert, password, id-token, exec, args). → R1 › `overlay_bytes_never_contain_credential_markers`
- B3. Given a context body with an unknown field (`smuggled`), when the overlay is built, then that field is not present (only the four typed fields are copied). → R1 › `overlay_drops_unknown_context_fields`
- B4. Given `build_overlay(kc, "ctx-a", Some("other"))`, when serialized and re-read with kube's `Kubeconfig::from_yaml`, then it parses, `current-context` = `ctx-a`, one context, and `clusters`/`auth_infos` are empty. → R1 › `overlay_bytes_are_a_kubeconfig_kube_can_read`

**Verbatim copy and validation (MUST 2, MUST 3)**

- B5. Given `ctx-a`/`ctx-b` in the fixture, when built without namespace, then cluster, user, namespace and extensions (name + opaque body) are copied verbatim from the context of the same name; a context without namespace stays without. → R1 › `build_copies_cluster_user_extensions_verbatim`
- B6. Given a namespace override, when built, then the overlay differs from the no-override overlay only in the namespace. → R1 › `build_namespace_override_is_the_only_difference`
- B7. Given no namespace argument, when built, then the context's own namespace (`team-a`) is kept. → R1 › `build_without_namespace_keeps_context_namespace`
- B8. Given a context name that is not in the config (`nope`), differs only by case (`ctx-A`), is an entry without body (`empty-entry`), or an empty kubeconfig, when built, then `IpcValidation` (no overlay). There is no argument that can pick another cluster or user. → R1 › `build_rejects_unknown_context`
- B9. Given a context name that is empty, `"a\nusers:"`, `"a\rb"`, `"a\tb"`, `"nul\u{0}"`, `"del\u{7f}"`, U+0085, U+2028, U+2029 or 254 characters, when `validate_overlay_context_name` and `build_overlay` run, then both reject (`IpcValidation`). `"x: y"` has no control character, so the name rule ACCEPTS it; it exists in the fixture and the overlay stays safe because it is serialized with `serde_json` (`current-context` = `"x: y"`); `"x: z"` is not in the config and is rejected by `build_overlay`. ARN-style, GKE-style, `ctx with spaces`, non-ASCII and 253-character names are accepted. → R1 › `context_name_injection_rejected`
- B10. Given a namespace, when validated, then DNS-1123 labels up to 63 characters pass (`default`, `kube-system`, `a`, `0abc`) and `""`, `Default`, `a.b`, `-a`, `a-`, `a b`, `a\nb`, `../x`, `a/b`, 64 characters are rejected both by `validate_overlay_namespace` and `build_overlay`. → R1 › `namespace_must_be_dns1123_label`
- B11. Given a bad context name or a bad namespace or a context missing from the config, when `SessionManager::open` runs, then it fails with `IpcValidation`, no session is registered and NO overlay file is written. → R2 › `open_rejects_bad_context_or_namespace_without_spawning`

**Storage (MUST 4)**

- B12. Given Windows inputs, when the base dir is resolved, then it is `<LOCALAPPDATA>\k8x\term` (never Roaming/home fallback) and a relative `LOCALAPPDATA` is ignored. → R1 › `base_dir_windows_uses_local_app_data_not_roaming` (windows-only)
- B13. Given Linux inputs, when resolved, then `$XDG_RUNTIME_DIR/k8x/term` is preferred, else `$HOME/.local/state/k8x/term`. → R1 › `base_dir_linux_prefers_xdg_runtime_dir` (linux-only)
- B14. Given macOS inputs, when resolved, then `$HOME/Library/Caches/k8x/term`. → R1 › `base_dir_macos_uses_library_caches` (macos-only; never runs on the Windows/Linux CI, §9)
- B15. Given no usable per-user directory, when resolved, then an error (never a shared temp dir); with the real process env the result is absolute, not under `/tmp` or `/var/tmp`, ends with `k8x/term` and has no `Roaming` component. → R1 › `base_dir_never_tmp_and_requires_absolute_inputs`
- B16. Given a base directory, when `OverlayStore::open` runs, then it creates `inst-<pid>-<nanos>/` with `instance.lock`, the lock is HELD (a second handle cannot lock it) while the store lives and free after it is dropped. → R1 › `store_open_creates_instance_dir_with_held_lock`
- B17. Given an open store, when an overlay is created for `t-1`, then the file is `<instance>/t-1.kubeconfig.json` containing exactly the overlay bytes; a second create for the same id fails (`create_new`, never overwritten); session ids not matching `^[a-z]-[0-9]{1,20}$` (`""`, `t-`, `T-1`, `t-1/..`, `../t-1`, `t-1\n`, `t_1`, `tt-1`, a 23-digit id) are rejected. → R1 › `store_create_is_create_new_and_session_id_checked`
- B18. Given Unix, when the store and an overlay are created, then base and instance dirs are `0700` and the overlay is `0600`. → R1 › `unix_modes_are_0700_and_0600` (unix-only)
- B19. Given Unix, when the base dir is a symlink or has group/other permissions, then `OverlayStore::open` refuses. → R1 › `store_rejects_symlinked_or_permissive_base` (unix-only)
- B20. Given Windows, when a store is opened under `%LOCALAPPDATA%`, then `icacls` shows no grant to Everyone, BUILTIN\Users or Authenticated Users (English names and `*S-1-...` forms; locale caveat Q2). → R1 › `windows_acl_grants_no_broad_principals` (windows-only)

**Cleanup (MUST 5)**

- B21. Given an overlay and a client-go style `<file>.lock` next to it, when `OverlayFile::remove` runs, then both are gone; removing an already-missing file is `Ok`. → R1 › `overlay_file_remove_deletes_file_and_client_go_lock`
- B22. Given dead instance directories left by a crash (and a live store of this process), when `sweep_dead_instances` runs, then the dead directories' overlay files, `*.lock` files and `instance.lock` are removed (6 files, 1 dir), a directory holding an unknown file keeps that file, and the live instance is skipped. → R1 › `sweep_removes_dead_instance_files_and_locks`
- B23. Given a live instance with an overlay, when the sweep runs, then the overlay survives, `skipped_live == 1`, `removed_files == 0`. → R1 › `sweep_keeps_live_instance`
- B24. Given a dead instance containing a symlink to a file outside, a nested directory with an overlay, and a symlinked `inst-*` directory, when the sweep runs, then symlink targets are never deleted and nothing is removed recursively. → R1 › `sweep_does_not_follow_symlinks_or_recurse` (unix-only)
- B25. Given a shell that exits on its own, when it exits, then the overlay exists while it runs, is removed once `Exit` is delivered, and no `Pin(Lost{OverlayRemoved})` is emitted for a normal exit (the pin thread stops first). → R2 › `overlay_removed_only_after_shell_exit`
- B26. Given a running shell, when `close` is called, then the shell is killed (within `CLOSE_EXIT_TIMEOUT`), THEN the overlay is removed, `Exit` is delivered, the manager is empty, a second `close` is `Ok` (idempotent) and a write to the closed id is refused. → R2 › `close_kills_shell_then_removes_overlay`

**`KUBECONFIG` for the shell (MUST 6)**

- B27. Given a user list, when the value is built, then it is `<overlay><sep><user entries in order>` (`:` on Unix, `;` on Windows). → R1 › `env_value_overlay_first_then_user_list`
- B28. Given empty parts, duplicates and the overlay itself in the user list, when built, then empties are dropped, duplicates removed (overlay included), order kept. → R1 › `env_value_dedups_drops_empty_keeps_order`
- B29. Given `KUBECONFIG` unset, empty or only a separator, when built, then the default path (`~/.kube/config`) follows the overlay; with neither, the overlay alone. → R1 › `env_value_falls_back_to_default_path`
- B30. Given an overlay path, a default path or (Windows) a user entry containing the separator, when built, then the call fails closed (error). → R1 › `env_value_fails_closed_on_separator_in_path`
- B31. Given paths with spaces, when built, then no quote characters are added. → R1 › `env_value_never_quotes`
- B32. Given the platform, then `KUBECONFIG_SEPARATOR` is `;` on Windows and `:` elsewhere, and `default_kubeconfig_path()` ends with `.kube/config`. → R1 › `separator_matches_platform_and_default_path_is_home_kube_config`
- B33. Given a `ShellCommand`, when `build_command` runs, then the `CommandBuilder` carries `KUBECONFIG`, `TERM=xterm-256color`, `COLORTERM=truecolor` and the program, and k8x's OWN process env (`KUBECONFIG`, `TERM`) is unchanged (no `set_var`). → R2 › `build_command_sets_env_only_on_builder`
- B34. Given a real pty shell that prints `$KUBECONFIG`, when a session opens with a user KUBECONFIG, then the shell sees exactly `kubeconfig_env_value(overlay, user list)` (overlay first), pin = `Applied`, and the app's own `KUBECONFIG` is unchanged. → R2 › `pty_sees_kubeconfig_with_overlay_first_and_app_env_unchanged`

**Read-back, pin loss and kinds (MUST 7, MUST 8)**

- B35. Given an overlay written by k8x, when read back, then only `current-context` and that context's namespace are returned. → R1 › `read_back_extracts_only_context_and_namespace`
- B36. Given the YAML kubectl writes after `use-context other` + `set-credentials` (extra context, a `users:` block with a token), when read back, then the pin is `other` + its namespace and the credential never appears in the result. → R1 › `read_back_parses_yaml_rewrite_and_ignores_credentials`
- B37. Given a `current-context` naming a context that is not inside the overlay, an empty `current-context` (`""`) or none at all, when read back, then the context-only pin (namespace `None`), `None` and `None` respectively. → R1 › `read_back_context_outside_overlay_and_empty_current_context`
- B38. Given a file larger than 64 KiB (`OVERLAY_READ_MAX_BYTES`), when read back, then `Unreadable` (no content). → R1 › `read_back_caps_size`
- B39. Given a `current-context` with a newline, a namespace `Bad_NS`, or garbage that is not YAML, when read back, then `Unreadable`. → R1 › `read_back_rejects_control_chars_invalid_ns_and_garbage`
- B40. Given a missing file, when read back, then `Missing`. → R1 › `read_back_missing_file`
- B41. Given a symlink to a valid overlay, when read back, then `Unreadable`. → R1 › `read_back_refuses_symlink` (unix-only)
- B42. Given a pinned `(ctx-a, team-a)`, when `classify_pin` sees Missing / Unreadable / no context / same context+namespace / other context (with or without namespace) / same context but other namespace, then `Lost(OverlayRemoved)` / `Lost(OverlayUnreadable)` / `Lost(CurrentContextEmpty)` / `Applied` / `Lost(Switched{..})` ×3; an unpinned namespace (`None`) with matching context is `Applied`. → R3 › `classify_table`
- B43. Given a monitor over a live overlay file, when polled, then it starts `Applied`, reports ONLY changes (unchanged ⇒ none, same status twice ⇒ one event) through Switched → OverlayRemoved → OverlayUnreadable → CurrentContextEmpty, and `Applied` again when the file returns to the pinned content. → R3 › `monitor_reports_changes_only`
- B44. Given WSL launchers (`wsl.exe`, `wsl`, `bash.exe` in System32/Sysnative, `wslhost.exe`, `ubuntu*.exe`, `debian.exe`, `kali.exe`, `opensuse*.exe`, case-insensitive) and non-WSL programs (Git Bash, `powershell.exe`, `pwsh`, `cmd.exe`, `/bin/bash`, `/usr/bin/zsh`, `/bin/sh`, `wslview`), when `is_wsl_program` runs, then the first group is true and the second false. → R3 › `wsl_launchers_are_detected`
- B45. Given the wire enums, then `NotApplied{WslShell}` is a status different from `Applied` (the reason that makes the UI show `Pin not applied`). → R3 › `not_applied_reason_is_wsl`
- B46. Given a running shell, when its overlay file is deleted, then `Pin(Lost{OverlayRemoved})` is delivered within a few poll intervals (`PIN_POLL_INTERVAL` = 1 s) and `pin_status` reports it. → R2 › `deleting_overlay_is_reported_as_pin_lost`
- B47. Given two sessions, when opened, then ids are unique, `pin_status` tracks each as `Applied`, and ids are never reused after close. → R2 › `ids_are_unique_and_pin_status_tracks_session`
- B48. Given a kind cluster (`K8X_E2E=1`, via `just it "-E 'test(e2e_kind_pin)'"`) and a COPY of the kind kubeconfig as the user's file, when a session pinned to the kind context + namespace `kube-system` runs a script, then `kubectl config current-context` prints the pin, `view --minify` shows `kube-system`, `use-context k8x-other` is reflected as `Lost(Switched{k8x-other, ..})`, the user's file is **byte-identical** after the `use-context` and again after close, and deleting the overlay is detected. Without `K8X_E2E` the test prints SKIP and passes. → R2 › `e2e_kind_pin_current_context_minify_use_context_and_removal`
- B49. Given the wire shapes, then `PinStatus` serializes as `{"state":"applied"}`, `{"state":"lost","reason":{"kind":"overlayRemoved"|"overlayUnreadable"|"currentContextEmpty"|"switched","context":..,"namespace":..}}`, `{"state":"notApplied","reason":{"kind":"wslShell"}}`. → R4 › `pin_status_shapes`

**Session I/O, credit, wire (plumbing)**

- B50. Given a shell, when `write` sends a command, then its output comes back as `Output` events. → R2 › `write_reaches_shell_and_output_comes_back`
- B51. Given sizes, then `PtySize::new` accepts 80x24 and the maxima and rejects 0/1 cols, cols > 1000, 0 rows, rows > 500; given a session, resize works, a write over `TERMINAL_MAX_WRITE_BYTES` (64 KiB) is `IpcValidation`, and write/resize/ack/close on an unknown id fail. → R2 › `size_and_input_are_validated`
- B52. Given a shell flooding output and no ack, when 4 s pass, then at most one credit window (256 KiB) plus one read chunk is delivered; after `ack` output resumes. → R2 › `reader_stops_without_ack_and_resumes_after_ack`
- B53. Given pty reads split in the middle of a multi-byte UTF-8 sequence, when decoded, then the sequence is carried and joined; invalid bytes become U+FFFD; `finish()` flushes a dangling tail as U+FFFD once. → R3 › `utf8_carry_handles_split_and_invalid_sequences`
- B54. Given events, then `Output`/`Pin`/`Exit` serialize with `type`, `seq` and (output) `data` + `bytes`, and `TerminalHandle` as `{sessionId, pin}`. → R4 › `event_and_handle_shapes`
- B55. Given an open request, then `{contextName, namespace, cols, rows}` deserializes and each of `program`, `args`, `env`, `cwd`, `cluster`, `user`, `kubeconfig`, `shell` is refused. → R4 › `open_request_accepts_only_context_namespace_and_size`
- B56. Given session events, when `to_wire(seq, event)` maps them, then `seq` is carried and `bytes` is the UTF-8 length (`héllo` = 6). → R4 › `to_wire_maps_events_with_seq_and_utf8_bytes`

**UI — adapter (`ipc.ts`)**

- B57. Given mock mode (no Tauri), when `openTerminal` runs, then it rejects with `TERMINAL_NEEDS_DESKTOP` ("The terminal needs the k8x desktop app.") and calls no IPC. → U1 › "rejects with TERMINAL_NEEDS_DESKTOP and never calls IPC"
- B58. Given Tauri mode, when a terminal opens, then the request has ONLY `contextName`, `namespace` (string or `null`), `cols`, `rows`, plus one `Channel`. → U1 › "sends ONLY contextName/namespace/cols/rows and one Channel"
- B59. Given events arriving before the invoke resolves, then they are delivered in order. → U1 › "delivers events that arrive before the invoke resolves, in order"
- B60. Given an `exit` event without a code, then the delivered code is `null`. → U1 › "normalizes a missing exit code to null"
- B61. Given a session, then `write`/`resize`/`ack`/`close` call the commands with the session id. → U1 › "write / resize / ack / close call the commands with the session id"
- B62. Given `close()` twice, then only one `terminal_close` is sent and later events are not delivered. → U1 › "close is idempotent and stops event delivery"
- B63. Given `terminal_ack` fails, then `ack()` still resolves. → U1 › "ack failures are swallowed"
- B64. Given `terminal_open` returns a typed `IpcError`, then it is rethrown verbatim and nothing is delivered afterwards. → U1 › "a typed IpcError from terminal_open is rethrown verbatim and nothing is delivered"

**UI — reducer (`session.ts`)**

- B65. Initial state is `opening`, `lastSeq 0`, `pin null`, `exitCode null`, `unacked 0`, `error null`; `TERMINAL_ACK_THRESHOLD_BYTES` = 65536. → U2 › "starts opening with nothing pending"
- B66. Given an `output` event, then its data (escape sequences and `<b>` intact) is written verbatim, the phase becomes `live`, `unacked` grows by `bytes`. → U2 › "output is written verbatim (escapes kept) and the session becomes live"
- B67. Given consumed bytes reaching 64 KiB, then the whole consumed amount is acked once and `unacked` resets. → U2 › "acks the whole consumed amount once the threshold is reached, then resets"
- B68. Given a duplicate or stale `seq`, then state is unchanged and nothing is written or acked. → U2 › "ignores duplicate and stale seq (state unchanged, nothing written or acked)"
- B69. Given `pin` events, then the pin is updated (also back to `applied`), nothing is written, and an `opening` session becomes `live` (stub contract; not asserted by the test). → U2 › "pin events update the pin and write nothing"
- B70. Given `exit`, then phase `exited`, the code (or `null`) is stored and pending bytes are NOT acked. → U2 › "exit ends the session with its code and never acks pending bytes"
- B71. Given an event after `exit`, then nothing is written and the phase stays `exited`. → U2 › "events after exit are ignored"

**UI — banners and copy (`pin.ts`)**

- B72. Given `null` or `applied`, then no banner. → U3 › "no banner while the pin is applied or unknown"
- B73. Given the lost / not-applied rows, then the frozen copy of §6 is returned (tone warning). → U3 › "lost / not-applied rows (frozen copy)"
- B74. Given `lost/switched`, then an `info` banner `Context changed in terminal` names the new context (and `namespace from your kubeconfig` when `null`: kubectl then uses the context's own kubeconfig namespace) and says `The window context is unchanged.` → U3 › "switched: info banner names the new context and says the window context is unchanged"
- B75. Given a context name `<img src=x onerror=alert(1)>`, then the detail contains it as plain text. → U3 › "context names stay plain text (rendered by React, never HTML)"
- B76. Given the About copy, then `PIN_BEST_EFFORT_NOTE` contains `best-effort` and no copy contains `isolat` or `sandbox`. → U3 › "says best-effort and never claims isolation"
- B77. Given `PIN_USER_FILE_COMMANDS`, then it has a `kubectl config ...` entry for `set-context`, `set-credentials`, `rename-context` and `unset current-context`. → U3 › "lists the kubectl config commands that still edit the user's kubeconfig"
- B78. Given `PIN_TOOLS_NOTE`, then it mentions kubectl, helm, k9s, untested, kubectx and backup. → U3 › "tools note: kubectl verified, helm/k9s expected, others untested, kubectx fails closed, backups"

**UI — focus (`focus.ts`)**

- B79. Given the xterm helper textarea or any node (including text nodes) inside `.terminal-view`, then `terminalFocusOf` is true. → U4 › "true for xterm's helper textarea and any node inside .terminal-view"
- B80. Given an input, a look-alike class (`terminal-view-like`), another element, `null`, `window` or `document`, then false. → U4 › "false outside a terminal, for null, window, document and look-alike classes"

**UI — `TerminalView`**

- B81. Given an activity pinned to `kind-k8x-test` / `checkout`, when mounted, then exactly one shell opens with the fitted size, `onSession(activity.id, sessionId)` is called and the root is `<section class="terminal-view" data-testid="terminal-view">` containing `terminal-host`. → U5 › "opens one shell pinned to the activity context/namespace with the fitted size"
- B82. Given an all-namespaces activity (`*`), then the request namespace is `null` (the context's own namespace). → U5 › "all-namespaces activity opens with namespace null (context's own namespace)"
- B83. Given output, then it is written to xterm verbatim; acks go out past the threshold; a duplicate `seq` is not written. → U5 › "writes output to xterm verbatim and acks consumed bytes past the threshold"
- B84. Given keystrokes (xterm `onData`), then they are forwarded with `terminal_write`. → U5 › "forwards keystrokes to the shell"
- B85. Given a lost pin, then `terminal-pin-banner` (`role="status"`, with an icon, title and detail) appears; a `switched` context `<b>pwn</b>` stays text; an `applied` event hides the banner. → U5 › "shows the pin banner as text when the pin is lost, and hides it when applied again"
- B86. Given any state, then `terminal-about` (`<details>`, `About terminal pinning`) is present with the best-effort note, tools note and every file-edit command, and no isolation wording. → U5 › "always offers 'About terminal pinning' with the best-effort notes (MUST 10)"
- B87. Given `exit` with code 2, then `onSession(id, null)`, the text `Shell exited (code 2)` and `Reopen` (`terminal-reopen`) start a new shell (`onSession(id, "t-2")`). → U5 › "exit: clears the session, shows the code and Reopen starts a new shell"
- B88. Given `visible=false`, then no close and xterm is not disposed; `visible=true` again refits and sends `resize`. → U5 › "hiding (visible=false) keeps the shell; showing again refits and resizes"
- B89. Given unmount, then `terminal_close` is sent and xterm is disposed. → U5 › "unmount closes the session and disposes xterm"
- B90. Given an open failure (mock mode error, or a typed `invalid` error with `<x>` in its message), then `terminal-error` shows the message as text and no session starts. → U5 › "open failure shows the error as text and starts nothing"

**UI — registry and keybindings**

- B91. `workbench.toggleTerminal` is frozen: title `Toggle Terminal`, category Workbench, when `clusterConnected`, `mutating: false`, **`agentAllowed: false`**, empty closed args, `cliEquivalent: null`. → U6 › "is frozen: no args, connected only, never for agents, no CLI form"
- B92. An `agent` dispatch is refused with `agentForbidden` ("workbench.toggleTerminal is not available to agents") before any handler; keyboard/palette/menu succeed. → U6 › "an agent is refused before any handler runs; the user can toggle"
- B93. Any argument (`context`, `clusterId`, `kubeconfig`, `program`) is `invalidArgs`. → U6 › "rejects any argument (no context / cluster / kubeconfig / program)"
- B94. Without a connected cluster the command is disabled. → U6 › "is disabled without a connected cluster"
- B95. There is no default keybinding for `workbench.toggleTerminal`. → U6 › "has no default keybinding in 10a (chord needs sequence support — Q3)"
- B96. `workbench.focusMain` is frozen (`Focus Main Area`, `when ""`, `agentAllowed: true`, no CLI) with the single binding `mod+shift+m` / `when: terminalFocus` / `handledBy: global`. → U6 › "is frozen and open to agents (moves focus only)"
- B97. `mod+shift+m` resolves only while a terminal has focus. → U6 › "mod+shift+m resolves only while a terminal has focus"
- B98. Inside a terminal `mod+p`, `mod+shift+k`, `mod+shift+n`, `?`, `/`, `r`, `l`, `d`, `enter`, `escape` resolve to nothing (they go to the shell); `mod+shift+p` and `mod+j` still resolve. → U6 › "shell-owned chords pass through to the terminal; Shift/Cmd globals still fire"
- B99. The three recorded planner edits keep the catalog consistent: `registry.test.ts` agent-forbidden list = `workbench.switchContext`, `workbench.toggleTerminal`; `registry.goto.test.ts` catalog length 18 → 20 with the same list; `keybindings.test.ts` frozen table gains `["mod+shift+m", "workbench.focusMain", "global"]`. → `registry.test.ts`, `registry.goto.test.ts`, `keybindings.test.ts` (existing tests, edited in `[red]` by the planner)

**UI — App wiring**

- B100. Given a connected window, when `Toggle Terminal` runs, then ONE bottom terminal tab `Terminal` pinned to the window's `clusterId` opens with a `terminal-view`; a second toggle never starts another shell. → U7 › "Toggle Terminal opens ONE bottom terminal pinned to the window's context"
- B101. Given a terminal, when `+ Terminal` (`terminal-new`, `aria-label="New terminal"`) is clicked, then a second distinct shell opens as `Terminal · 2`. → U7 › "+ Terminal opens a second shell as `Terminal · 2`"
- B102. Given two terminals, when the user switches tabs and hides/shows the panel with `Ctrl+J` twice, then no shell unmounts (keep-mounted rule; the bottom zone stays in the DOM with `hidden`). → U7 › "switching tabs and hiding the panel never stop a shell (keep-mounted rule)"
- B103. Given a live terminal, when its tab close button is used, then `confirm-stop-session` appears; Cancel keeps the shell; `Stop and close` unmounts it (`terminal_close`) and removes the tab. → U7 › "closing a live terminal asks first; Stop and close ends the shell"
- B104. Given focus in the terminal, then `Ctrl+P` and `Ctrl+Shift+K` are not handled or prevented (shell chords), `Ctrl+Shift+M` moves focus to the main zone, and outside a terminal `Ctrl+Shift+M` is not bound. → U7 › "inside the terminal, shell chords pass through; Ctrl+Shift+M returns to the main area"
- B105. Given no connected cluster, then `Toggle Terminal` does nothing and no bottom zone is rendered. → U7 › "Toggle Terminal is not offered before a cluster is connected"

**Review items (no acceptance test; Claude / `security-reviewer` check)**

- B106. Never `std::env::set_var`/`remove_var`, `unsafe`, new dependency beyond design §1, WebGL addon, `dangerouslySetInnerHTML`; logs carry ids and counts only, overlay path only at `debug` (MUST 9); output and overlay content never logged. Test support: `errors_never_echo_overlay_or_kubeconfig_content` (B107).
- B107. Given errors from `build_overlay` / `validate_*` with marker strings in the inputs or the fixture, then no marker appears in any error's `Display` or `Debug`. → R1 › `errors_never_echo_overlay_or_kubeconfig_content`
- B108. `k8x-app` has no test targets (`autotests = false`): per-window cap of 8, `notFound` for another window's session, `Kubeconfig::read()` in `spawn_blocking`, `stop_window_terminals` on reload/destroy, and the `SessionManager::open` WSL branch are review items. EVD: none automatic.
- B109. GUI behaviour in both themes (xterm theme from tokens, banner contrast, 200% zoom, keyboard-only pass) → EVD-cs-10a-1, `deferred (pre-demo)`.
- B110. Given an output event, then the credit ack is sent only after xterm has PARSED the bytes (the `term.write` callback fired; xterm parses writes in order, so earlier bytes are done too), never when the event merely arrives; a throwing `term.write` drops that ack. -> U5 > "acks only after xterm has parsed the bytes (write callback)"
- B111. Given the xterm constructor options, then `linkHandler.activate` is a no-op: OSC 8 hyperlinks are not opened (no `window.open`). -> U5 > "OSC 8 links are never opened (linkHandler.activate is a no-op)"
- B112. Given an output event delivered after unmount (open still in flight), then nothing is written to xterm and no state is set. -> U5 > "an output event after unmount writes nothing"

### MUST map (docs/vi/design/terminal-context-pin.md → B-items)

| MUST | B-items | Notes |
|---|---|---|
| 1 overlay struct + serde_json, no credential | B1-B4 | `OverlayKubeconfig` has no clusters/users field |
| 2 verbatim copy, only namespace differs | B5-B8, B55 | IPC carries context + namespace only |
| 3 name validation | B9-B11 | `"x: y"` accepted by the char rule (fixture entry, safe via serde_json); `"x: z"` rejected as not-in-config |
| 4 storage dir, perms, ACL | B12-B20 | macOS/Windows/Linux per-platform tests |
| 5 cleanup | B21-B26 | direct child only; detached grandchildren out of scope |
| 6 `KUBECONFIG` | B27-B34 | separator per platform; env only on `CommandBuilder` |
| 7 untrusted read-back | B35-B41, B74 | never becomes app/window/agent state (review item: no App-level test) |
| 8 pin loss + kind e2e | B42-B49, B73, B85 | WSL branch: unit only (§9) |
| 9 logging | B106, B107 | review + error-echo test |
| 10 spec + UX copy | B76-B78, B86, §6 | About disclosure always present |

### Which `kubectl config` commands still modify the user's files (verified table, kubectl v1.37.2; overlay A before the user's file B)

This is what the `About terminal pinning` disclosure and the spec say. The pin is best-effort; none of this is a guarantee.

| In the pinned terminal | What happens | Writes |
|---|---|---|
| `config current-context`, `config view --minify` | Read from the overlay: pin applies. A context of the same name in the overlay replaces the whole entry of B | nothing |
| `config use-context <x>` | Switches the overlay only; reflected as `Context changed in terminal` (B74) | overlay only |
| `config set-credentials <new user>` | Credential lands in the overlay and stays on disk until the session ends; may be captured by Time Machine / OneDrive / backups | overlay (credential on disk until session end) |
| `config set-context <context defined in B>`, `config set-credentials <user defined in B>`, `config rename-context` | Edits B and re-formats it | **the user's file B** |
| `config unset current-context` | Drops the pin; kubectl falls back to B's current context (`Pin lost`, B73) | nothing new; pin dropped (the UI list shows it with the file-editing commands: §9) |
| overlay deleted while the shell lives, then `use-context` | Pin lost (`Pin lost`); `use-context` after that **writes B** | the user's file B |
| `config view --raw` | Credentials merged from B, same as without the overlay | nothing |

Tools: kubectl verified; helm and k9s (client-go) expected to work; Python client and other tools untested; kubectx is expected to refuse a multi-file `KUBECONFIG` (fails closed).

## 4. Flows

Open (main):
1. User runs `> Toggle Terminal` (or `+ Terminal`). App creates a `terminal` activity in the bottom zone pinned to the window's `clusterId` + namespace (`*` ⇒ `null`).
2. `TerminalView` mounts, fits xterm, calls `openTerminal({contextName, namespace, cols, rows}, onEvent)` → `terminal_open` (Rust).
3. Rust validates, reads the merged kubeconfig, `build_overlay`, `OverlayStore::create` (`create_new`, 0600), builds `KUBECONFIG`, spawns the shell on a pty (env on the `CommandBuilder` only), starts reader / waiter / pin threads, returns `TerminalHandle{sessionId, pin}`.
4. Events stream on the Channel: `output` (credit-gated), `pin` (changes only), `exit`. UI writes `output` verbatim to xterm and acks ≥ 64 KiB; `onData` → `terminal_write`; fit → `terminal_resize`.

```mermaid
sequenceDiagram
  participant UI as TerminalView
  participant App as k8x-app terminal.rs
  participant T as k8x-term SessionManager
  participant O as overlay.rs (Zone A)
  UI->>App: terminal_open(contextName, namespace, cols, rows, Channel)
  App->>T: open(kubeconfig, OpenSpec{default_shell()})
  T->>O: build_overlay + OverlayStore::create
  T-->>App: OpenedSession{id, pin}
  App-->>UI: TerminalHandle
  loop session
    T-->>UI: output(seq, data, bytes)
    UI->>App: terminal_ack(bytes) every >= 64 KiB
    UI->>App: terminal_write(data) / terminal_resize
    T-->>UI: pin(status) on change
  end
  T-->>UI: exit(code) then overlay removed
```

Alternative flows:
- **Pin lost / switched / not applied:** the pin thread polls the overlay every 1 s and emits `pin` only on change; UI shows the banner (§6); `applied` again hides it.
- **Open failure:** `terminal-error` banner with the message as text; no session; mock mode shows `The terminal needs the k8x desktop app.`
- **Shell exits (`exit`, Ctrl+D):** overlay removed after the process exit, `Exit` delivered, banner `Shell exited (code N)` + `Reopen`; `Reopen` opens a new shell (new overlay).
- **Close tab:** live terminal ⇒ `confirm-stop-session`; `Stop and close` ⇒ unmount ⇒ `terminal_close` ⇒ kill, wait ≤ 5 s, THEN remove overlay. Cancel keeps it.
- **Hide panel / switch tab / open Logs:** nothing is stopped; terminals stay mounted (`hidden`). Showing again refits + `resize`.
- **Move a tab to another zone:** remounts ⇒ the shell restarts (Q8).
- **Window reload/destroy:** `stop_window_terminals` closes that window's sessions (review item).
- **Crash:** overlays of the dead instance are removed by the next start's `sweep_dead_instances` (live instances untouched).
- **Cancel / Ctrl+C:** `Ctrl+C` is a normal key sent to the shell (`terminal_write`); k8x does not intercept it.
- **Output flood:** reader blocks at 256 KiB un-acked credit.

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| opening | mount, before `terminal_open` returns | empty xterm host | none |
| live, pin applied | `terminal_open` ok, `pin` `applied` | shell, no banner, `About terminal pinning` collapsed | none |
| live, pin lost | `pin` `lost/overlayRemoved \| overlayUnreadable \| currentContextEmpty` | warning banner `Pin lost` + detail | none |
| live, context switched | `use-context` / `set-context --namespace` in the terminal | info banner `Context changed in terminal`; window context unchanged | none |
| live, not applied | WSL shell (`notApplied/wslShell`) | warning banner `Pin not applied`; not reachable in 10a (§9) | none |
| exited | `exit` event | `Shell exited (code N)` / `Shell exited` + `Reopen` | none |
| failed to open | `terminal_open` rejected | `terminal-error` text; no shell | `invalid` (unknown context, bad name/namespace, cap 8/window or 16/process), `config` (kubeconfig or overlay dir unusable), mock mode: `TERMINAL_NEEDS_DESKTOP` |
| input refused | write > 64 KiB / unknown or foreign session | nothing visible (input dropped) | `invalid`, `notFound` |
| hidden | panel toggled off / tab inactive | shell keeps running, no output lost (credit window), refit on show | none |
| empty (no terminal yet) | before first toggle | bottom zone not rendered (CS-18a); `> Toggle Terminal` opens the first | none |
| not connected | no cluster | command disabled, no bottom zone | none |
| output flood | shell prints without ack | reader paused until ack | none |

## 6. Errors & messages

Frozen copy (test-pinned, `pin.ts`):

| Status | Tone | Title | Detail |
|---|---|---|---|
| `applied` / `null` | none | no banner | |
| `lost/overlayRemoved` | warning | `Pin lost` | `The pinned kubeconfig overlay was removed — kubectl now uses your default context.` |
| `lost/overlayUnreadable` | warning | `Pin lost` | `The pinned kubeconfig overlay was changed and can no longer be read.` |
| `lost/currentContextEmpty` | warning | `Pin lost` | `current-context was unset in this terminal — kubectl falls back to your kubeconfig.` |
| `lost/switched` | info | `Context changed in terminal` | `This terminal now uses <context> (namespace <ns or "default">). The window context is unchanged.` |
| `notApplied/wslShell` | warning | `Pin not applied` | `WSL shells do not inherit KUBECONFIG — this terminal uses WSL's own kubeconfig.` |

Other strings: `About terminal pinning` (summary), `Shell exited (code N)` / `Shell exited`, `Reopen`, `+ Terminal` (`aria-label` `New terminal`), `Terminal` / `Terminal · N`, `Stop and close` (existing confirm), `The terminal needs the k8x desktop app.` (mock). Contents of `PIN_BEST_EFFORT_NOTE`, `PIN_USER_FILE_COMMANDS` and `PIN_TOOLS_NOTE` are implementer-written but pinned by B76-B78 (must say best-effort; list `kubectl config set-context`, `set-credentials`, `rename-context`, `unset current-context`; mention kubectl, helm, k9s, untested, kubectx, backup; never `isolat`/`sandbox`). Open errors show the IpcError message as text (`invalid`: validation text; `config`: kubeconfig/overlay-dir problem). Rust errors never echo overlay content, server/user/credential text or the rejected name/namespace value (B107). The `<context>` of a switched banner is read-back data that already passed the name rule; it is rendered as text.

## 7. Security & privacy notes

- **Credentials:** the overlay type has no clusters/users field; only typed context fields are copied; unknown context keys are dropped (B1-B3). k8x never writes any kubeconfig except the overlay and never edits the user's file (#29).
- **IPC boundary:** webview supplies context name, namespace, size only (B55, B58); the program is chosen in Rust (`default_shell()`); the user's `KUBECONFIG` is read with `var_os` only; no `set_var`.
- **Injection:** `serde_json` serialization (never string concatenation) plus name/namespace/session-id rules (B9, B10, B17).
- **Local attackers:** per-user dir, 0700/0600 at create, `create_new`, write via the handle, `symlink_metadata`, owner check on Unix, inherited profile ACL checked by test on Windows (B12-B20). Sweep deletes only recognized files of dead instances, never follows symlinks or recurses (B22-B24).
- **Untrusted read-back:** capped at 64 KiB, parsed, only `current-context` + namespace extracted and validated, never logged, never state of app/window/agent (B35-B41).
- **Output:** rendered only inside xterm (escape sequences kept, never inserted as HTML); banners are React text (B75, B85). Flood control: 256 KiB credit window (B52, B67). Write cap 64 KiB; sessions cap 8/window, 16/process.
- **Agents:** `workbench.toggleTerminal` is `agentAllowed: false` and takes no args (B91-B93). A shell runs with the user's credentials; agents get tools via CS-19/20, never a shell.
- **Not mitigated (documented, best-effort):** rc files/direnv overriding `KUBECONFIG`; detached grandchildren outliving the shell (lose the pin when the overlay is removed); the `kubectl config` commands in the table above that edit the user's file; credentials typed with `set-credentials` sit in the overlay until the session ends and may be captured by backups; `wsl` typed inside PowerShell is not detected.
- **Zone:** A (overlay) + B (term, app) + C. `security-reviewer` is mandatory on A and on the A+B diff before merge (DECISIONS #35).

## 8. Out of scope

- `kubectl exec` into pods, container pick, WebSocket exec (`cs-10b-pod-exec`).
- alacritty grid, OSC 133 / prompt marks, detector + chip, sensitive-output redaction (`k8x-term/src/sensitive/*`, Zone A, later).
- Persisting terminal sessions/layout (CS-07), sessions panel / detach (W5/W7), shell choice setting (`pwsh`/`cmd`/Git Bash).
- A default key for `workbench.toggleTerminal` (needs chord support).
- Making the pin a guarantee or isolation; blocking `kubectl config` writes to the user's file; detecting rc-file/direnv overrides.
- WSL shell selection (the `notApplied/wslShell` path exists for future shells; `default_shell()` never returns WSL).
- CS-11 port-forward (uses `--context`/`--namespace`, not the overlay); agent access to a shell; GUI evidence before the first demo.
- Any change to existing tests other than the three recorded planner edits.

## 9. Spec conflicts / open questions

**Blocking: none.** Everything below is RESOLVED (accepted by Claude as planner) or an informational note.

**Open questions of design.md §8 with their defaults (RESOLVED):**
- Q1 Unix owner check without libc: dir uid compared with the uid of a probe file created by the process.
- Q2 Windows ACL: rely on the inherited `%LOCALAPPDATA%` ACL; the test uses `icacls` and matches English names and `*S-1-...`; a non-English CI locale may need `icacls /save` parsing (follow-up).
- Q3 No `` g ` `` chord (no sequence support): `workbench.toggleTerminal` has no default key in 10a.
- Q4 Default Windows shell `powershell.exe -NoLogo` (always present); Unix `$SHELL` if absolute else `/bin/sh`.
- Q5 Only the direct child is awaited; ConPTY/SIGHUP end attached children; detached grandchildren out of scope.
- Q6 macOS overlay dir `~/Library/Caches/k8x/term`; `%LOCALAPPDATA%` is not synced by OneDrive.
- Q7 No sessions panel/detach in 10a: close tab = stop the session after the `confirm-stop-session` confirm (ui-shell §13.3 fallback).
- Q8 Moving a terminal tab to another zone restarts its shell.
- Q9 The terminal IPC adapter lives in `ui/src/lib/terminal/ipc.ts`, an exception to "only `lib/api.ts`" that stays inside the adapter layer (DECISIONS #14); `api.ts` header and ipc-contract §26 record it.

**Resolved qwen spec-review MINORs (fixed in design.md/proposal.md, commit `a3c1dfa`):** (1) 5 IPC commands incl. `terminal_ack`; `TerminalOpenRequest` fields; the registry command is `workbench.toggleTerminal` (not `terminal.open`); (2) design MUST-3 row now describes the real `context_name_injection_rejected`; (3) command table uses `tauri::WebviewWindow`; (4) reducer contract adds "events after exit are ignored" and "pin ⇒ opening→live"; (5) `TerminalPin = PinStatus_Serialize`.

**Deviations between `terminal-context-pin.md` / design.md and the tests (RESOLVED; the tests are authoritative):**
- A1 (accepted note). The request is not compared with the window's context in the backend. The backend checks names, DNS-1123, size, existence in the merged kubeconfig, and binds the session to the window label; a compromised webview could open a terminal for any context that exists in the kubeconfig (the same credentials the user's own shell has). The UI always sends the window/activity context. If a stricter "must equal the window's pinned context" check is wanted, it is a new planner pass.
- MUST 3 lists `"x: y"` as an injection string; the test accepts it (fixture context, safe through `serde_json`) and rejects `"x: z"` as not-in-config.
- MUST 5 says "process tree"; Q5 and the session tests wait for the direct child only.
- MUST 8 (WSL): `default_shell()` never returns a WSL launcher in 10a, so the `Pin not applied` banner is not reachable from the UI today; it is covered by units (`wsl_launchers_are_detected`, `not_applied_reason_is_wsl`, `pin.test.ts`). No `session.rs` test covers the WSL branch of `SessionManager::open`, so it is a review item; `wsl` typed inside PowerShell is undetectable.
- MUST 7: "never becomes window state" has no App-level test (only banner copy is tested, B74); review item.
- `PIN_USER_FILE_COMMANDS` and its test group `unset current-context` with the file-editing commands, but it only drops the pin and writes nothing new (table in §3). The About copy should describe it as "drops the pin".
- `base_dir_macos_uses_library_caches` never runs on CI (Windows + Linux only).
- `k8x-app` has no tests (`autotests = false`): per-window cap, foreign-window `notFound`, window-destroy cleanup are review items (B108).
- `windows_acl_grants_no_broad_principals` has the locale caveat (Q2).
- A2 (accepted note, UI). The existing `confirm-stop-session` dialog in `App.tsx` has logs-specific copy (`Stop log stream`, `Stop streaming logs?`, pod name). The tests pin only its test ids (`confirm-stop-session`, `confirm-cancel`, `confirm-stop`) and the `Close Terminal` button, so the implementer must show terminal copy for `terminal` activities (ui-ux.md §5 proposes wording); not test-pinned.
- Design says "second toggle never opens a second shell" (a second toggle with focus inside the terminal hides the panel; otherwise shows/activates it); the App test asserts only that no second shell starts.

**Informational:** `Ctrl+J` (`mod+j`, `workbench.togglePanel`) still fires inside the terminal, so it toggles the panel instead of sending LF to readline (ui-shell §6.3: Shift/Cmd/`when: ""` bindings stay global). The pin banner and `About` copy are best-effort statements; the exact wording of the three notes is the implementer's, constrained by B76-B78.

**Evidence plan:** automatic gate logs are the merge evidence now: `just check`, `just ui-check`, `BASE_REF=99c19c9 just guard`, and the kind e2e `just it "-E 'test(e2e_kind_pin)'"` (EVD-cs-10a-2). GUI screenshots/video (EVD-cs-10a-1: bottom terminal in both themes with `kubectl config current-context` = pinned context, banners) are `deferred (pre-demo)` (DECISIONS #32).
