# cs-11-port-forward — Feature description

- Surfaces: UI (+ IPC commands; no CLI)
- Depends on: CS-10 / CS-10b (merged: `describePod` payload, window-scoped session pattern, `Icon`, registry, `PodsTable` row keys), CS-16a/b (command registry, keybindings, cheat sheet)
- Split: **11-1** backend + IPC (Zone B), **11-2** UI (Zone C, after the design gate #28). No Zone A code (design.md §0).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces §3/§4), `specs/port-forward/spec.md`, `tasks.md`. Tests:
  `crates/k8x-kube/tests/port_forward.rs` (14), `crates/k8x-kube/tests/port_forward_session.rs` (20),
  `ui/src/lib/portForward/portForward.test.ts` (8), `ui/src/lib/commands/{registry,registry.goto,keybindings,cheatsheet}.test.ts` (6),
  `ui/src/App.inspector.test.tsx` (2). Test names below are quoted from those files.

Spec-owner rulings applied (review round): **Q1** port-forward is native kube-rs on the window's connection — never `kubectl`, never `--context`, never the kubeconfig current-context (the DECISIONS #35 amendment is pending; this doc states "native" as the working decision, design.md §2 D1). **Q2** caps exactly as design.md (16 connections/forward, 32/process, 8 forwards/window, 16/process, 15 min idle); **no production confirmation** (same ruling as exec, DECISIONS #37).

## 1. Goal

From a pod row the user can open a local TCP listener on `127.0.0.1` that forwards to a port of that pod, through the window's own cluster connection, without leaving k8x or typing `kubectl port-forward`. Active forwards are visible (statusbar badge + list with live counters), copyable (`127.0.0.1:<port>`) and stoppable, and they never outlive their window or cluster connection.

## 2. Users & entry points

- Who: cluster operator / developer. **Not** an AI agent: `resource.portForward` is `agentAllowed: false`, there is no MCP/ACP path (design D9, R5).
- Entry points:
  - table: `Shift+F` on the selected pod row → command `resource.portForward` (`when: tableFocus`, `handledBy: "view"`); `PodsTable` already maps Shift+F → `"portForward"`; App now passes `rowActions.portForward` (design §4.2).
  - command palette: `Port Forward` (`resource.portForward`, category `Resource`, when `clusterConnected`).
  - Inspector pod header button — optional, decided in `ui-ux.md` (design §4.3).
  - IPC (webview only, owner window only): `port_forward_start`, `port_forward_stop`, `port_forward_list` (design §3.3).

## 3. Behaviour (numbered, testable)

Backend 11-1 (Zone B). "kube" = `crates/k8x-kube/tests/port_forward.rs`, "sess" = `…/port_forward_session.rs`.

B1. Given a namespace, pod and remote port, when a target is built, then namespace must be an RFC 1123 label, pod an RFC 1123 subdomain ≤ 253, remote port 1–65535; a bad value gives `IpcValidation` naming `namespace` | `pod` | `remotePort` and never echoes control characters. → test: kube `target_accepts_valid_names_and_ports`, `target_rejects_invalid_values_naming_the_field`

B2. Given a local port, when validated, then `0` (any free port) or 1024–65535 is accepted; any other value (incl. privileged ports) gives `IpcValidation` naming `localPort` and `1024`. → test: kube `local_port_is_ephemeral_or_unprivileged`

B3. Given a start request, when deserialized, then exactly the five keys `clusterId, namespace, pod, remotePort, localPort` are accepted; any extra key (bind address, host, context, kubeconfig, container) is refused and nothing is bound or sent. → test: sess `start_request_wire_shape_and_validation`

B4. Given a valid start, when it succeeds, then the listener is bound on `127.0.0.1` only (never `0.0.0.0`/`::`), local port `0` is replaced by the OS-chosen port, and `PortForwardInfo`/`PortForwardEvent` have the frozen camelCase wire shape (`localAddress` = `127.0.0.1:<port>`). → test: sess `start_binds_loopback_and_reports_the_bound_port`, `info_and_event_wire_shape`

B5. Given the chosen local port is already bound (or access is denied, e.g. a Windows excluded range), when starting, then no API request is made and one static validation error names the port. → test: sess `local_port_in_use_is_refused_before_any_request`

B6. Given the pod does not exist, when starting, then the preflight returns `NotFound` after exactly one request; a handshake 404 also maps to `NotFound`, with a hint naming pod + namespace. → test: kube `preflight_missing_pod_is_not_found_after_one_request`, `open_missing_pod_maps_to_not_found`; kind e2e `e2e_kind_port_forward_preflight_missing_pod_is_not_found`

B7. Given the pod's `status.phase` is not `Running`, when starting, then the start is refused with `K8s{Unknown, reason "PodNotRunning"}` (hint names pod + namespace). → test: kube `preflight_pod_not_running_is_refused`

B8. Given the user may not `create pods/portforward`, when starting, then a SelfSubjectAccessReview with `allowed: false` gives `Forbidden` whose hint names `pods/portforward`, the namespace and `kubectl auth can-i create pods/portforward -n <ns>`; the SSAR `reason`/`evaluationError` is never echoed. → test: kube `preflight_ssar_denied_is_forbidden_with_portforward_hint`

B9. Given pod Running and SSAR allowed, when starting, then the preflight passes with exactly two requests (pod GET, SSAR POST). If the SSAR itself cannot be evaluated (any error, incl. 403 on the SSAR call), the preflight fails open and the start continues. → test: kube `preflight_allowed_passes_with_exactly_two_requests`, `preflight_ssar_failure_fails_open`

B10. Given a TCP connection is accepted, when the handshake opens, then it is one `GET …/portforward?ports=<remote>` request (no retry); a 403/401 maps to `Forbidden` with the `pods/portforward` hint. → test: kube `open_request_is_one_get_for_only_the_remote_port`, `open_forbidden_maps_to_portforward_rbac_hint`

B11. Given a hung preflight or handshake, when the timeout elapses (15 s / 30 s), then the result is `K8s{Unknown, reason "timeout"}`; transport/service/auth/upgrade errors map to static text that never contains the source error (URL, headers, plugin output). → test: kube `hung_preflight_and_handshake_time_out_with_static_error`, `transport_errors_map_to_static_text`

B12. Given a preflight failure, when the start returns the error, then the listener is closed, the slot freed, and nothing else was called. → test: sess `preflight_failure_releases_the_listener_and_slot`

B13. Given 8 forwards in a window or 16 in the process, when another start arrives, then it is refused (reservation before bind, no TOCTOU). → test: sess `forward_caps_per_window_and_process`

B14. Given a started forward, when a local client sends bytes, then they reach the pod, the reply comes back, and `bytesToPod`/`bytesFromPod`, `activeConnections`, `totalConnections` are counted live. → test: sess `bytes_round_trip_and_are_counted`; kind e2e `e2e_kind_port_forward_http_round_trip`

B15. Given several local TCP connections, then each opens its own stream (one WebSocket each). → test: sess `each_tcp_connection_opens_its_own_stream`

B16. Given more than 16 concurrent connections on a forward (or 32 in the process), then the extra socket is closed at once without a handshake and `rejectedConnections` grows. → test: sess `connection_caps_reject_excess_without_a_handshake`

B17. Given a connection idle in both directions for the idle timeout (15 min), then it is closed and its stream aborted. → test: sess `idle_connection_is_closed_and_its_stream_aborted`

B18. Given a handshake timeout/transport failure or a kubelet error message (e.g. connection refused inside the pod), then only that TCP connection is closed, `connectionErrors` grows and the forward stays up. → test: sess `connection_error_closes_only_that_connection`

B19. Given a handshake that finds the pod gone (`NotFound`) or RBAC revoked (`Forbidden`), then the whole forward ends: listener closed, entry removed, exactly one `ended` event with reason `podNotFound` / `forbidden`. → test: sess `handshake_not_found_ends_the_forward_with_pod_not_found`, `handshake_forbidden_ends_the_forward_with_forbidden`; kind e2e `e2e_kind_port_forward_pod_deleted_ends_forward`

B20. Given a running forward, when the user stops it, then the listener closes and every stream's `abort` has been called exactly once before `stop` returns; stopping again (or an ended id) is `Ok`; no event is emitted. → test: sess `stop_closes_listener_aborts_streams_and_is_idempotent`

B21. Given a forward of another window, when `stop` is called with its id, then the error is exactly the unknown-id error; `list` returns only the caller's forwards, in start order. → test: sess `foreign_window_is_treated_as_unknown`

B22. Given a window reload/destroy, then all that window's forwards close with no events (none after return) and other windows are untouched. → test: sess `close_window_stops_only_that_window_without_events`

B23. Given a cluster disconnect or reconnect-replace, then its forwards end and `Ended{clusterDisconnected}` is delivered before `close_cluster` returns. → test: sess `close_cluster_ends_forwards_with_cluster_disconnected`

B24. Given a start still in its preflight, when its window closes or its cluster disconnects, then the pending start returns `Err` promptly (listener dropped, slot freed, no event), even if the preflight never resolves. → test: sess `close_window_and_close_cluster_cancel_pending_starts`

UI 11-2 (Zone C). "ts" = `ui/src/lib/portForward/portForward.test.ts`.

B25. Given the browser without Tauri (mock mode), when a start is attempted, then it rejects with `PORT_FORWARD_NEEDS_DESKTOP` ("Port forwarding needs the k8x desktop app."), `listPortForwards()` is `[]`, no IPC. → test: ts `mock mode › start rejects with PORT_FORWARD_NEEDS_DESKTOP, list is empty, no IPC`

B26. Given Tauri mode, when `startPortForward` runs, then it sends exactly the five request keys and one Channel (set before the invoke); the `ended` reason reaches `onEnded`. → test: ts `sends exactly the 5 request keys and one Channel; delivers the ended reason`

B27. Given a handle, when `stop()` is called (twice), then it never rejects, is idempotent (one `portForwardStop` per id, as logged) and cuts event delivery. → test: ts `stop is idempotent, never rejects, and cuts event delivery`

B28. Given a typed `IpcError` from start (port in use, RBAC 403…), then it is rethrown verbatim and no event is delivered. → test: ts `a typed IpcError (port in use, RBAC) is rethrown verbatim and nothing is delivered`

B29. Given Tauri mode, `listPortForwards()` returns the window's forwards; a typed error is rethrown. → test: ts `listPortForwards returns the window's forwards; a typed error is rethrown`

B30. Given the dialog's text fields, then `parseLocalPort` maps `""`/`"0"` to 0, accepts 1024–65535 and rejects everything else with a message naming 1024; `parseRemotePort` accepts 1–65535. → test: ts `parses local and remote ports`

B31. Given a pod's containers, then `declaredPorts` offers TCP ports of **main** containers only, in spec order, first occurrence of a port wins; init/ephemeral containers and UDP/SCTP ports are never offered. → test: ts `declaredPorts offers TCP ports of main containers in spec order`

B32. Given an info/ended reason/count, then `localAddress` = `127.0.0.1:<localPort>`, `endedMessage` mentions the pod (`podNotFound`), names `pods/portforward` (`forbidden`), says "disconnect" (`clusterDisconnected`), names `127.0.0.1` (`listenerFailed`), and `activeForwardsLabel` is `null` / `"1 active port forward"` / `"N active port forwards"`. → test: ts `address, ended messages and badge label`

B33. Given a connected cluster and a selected pod, when the user presses `Shift+F` (or `Port Forward` in the palette), then `port-forward-dialog` opens showing the pod name, no "not available yet" hint, no tab opens and nothing is forwarded until Start. Mock mode opens it too; only Start surfaces `PORT_FORWARD_NEEDS_DESKTOP`. → test: App.inspector `Shift+F opens the port-forward dialog for the selected pod`

B34. Given the same selection, `y` still shows its not-available hint and opens nothing (the Shift+F half was removed from that test). → test: App.inspector `y shows a not-available hint and opens nothing`

B35. Given the registry, `resource.portForward` is added to `COMMAND_IDS` (22 ids after the change; exact insertion position unresolved — see C5), title `Port Forward`, category `Resource`, `when clusterConnected`, `mutating: true`, `agentAllowed: false`, `POD_ARGS`, no CLI equivalent; an agent dispatch returns `agentForbidden` before args are read. → test: registry `resource.portForward: Resource, pod args, mutating, agent-forbidden, no CLI form (CS-11)`, `the only mutating commands are resource.shell and resource.portForward…`, `only switchContext and toggleTerminal are closed to agents…`, `lists exactly COMMAND_IDS, once each, in order`; registry.goto `adds no command and keeps switchContext the only agent-forbidden one`

B36. Given the keybinding table, `shift+f` → `resource.portForward` is a `view`-handled binding (never resolved globally), shown as `Shift+F` / `Port Forward` in the cheat sheet Table section (last). → test: keybindings `binds exactly the frozen chords`; cheatsheet `adds the Table section only when the grid had focus`

B37. Given ≥ 1 forward active in the window, then the statusbar shows `port-forward-badge` with the count and `aria-label = activeForwardsLabel(n)`; at 0 it is not rendered; activating it opens the forwards list. → manual: EVD-cs-11-port-forward-3 (hidden-at-0 is protected indirectly by the unchanged `App.icons.test.tsx`)

B38. Given the forwards list, each row shows `pod:remote → 127.0.0.1:<local>`, live counters (polled ≤ 1/s only while the list is open), `Copy address` (copies `127.0.0.1:<port>` only) and `Stop`; an ended forward shows `endedMessage(reason)` until dismissed. → manual: EVD-cs-11-port-forward-3

B39. Given an `ended` event, a cluster connect/disconnect, or a start/stop, then the UI store refreshes via `port_forward_list`, so the badge count matches the backend. → manual: EVD-cs-11-port-forward-3

## 4. Flows

Main: select pod → `Shift+F` → dialog (pod name; remote port from declared TCP ports or typed; local port, empty = any) → Start → `port_forward_start` (validate → reserve → bind → preflight → commit) → info returned → dialog closes → badge `1` → user connects to `127.0.0.1:<port>` → each connection opens one WebSocket → list shows counters → Stop (`port_forward_stop`) → badge hidden.

Alternatives:
1. Start error (port in use, forbidden, not found, not running, cap, timeout): dialog stays open with the typed `IpcError` text; user edits and retries or Cancels (B5–B13). Nothing remains bound.
2. Mock mode: dialog opens; Start shows `PORT_FORWARD_NEEDS_DESKTOP` (B25, B33).
3. Pod deleted while forwarding: detected on the next local connection → `ended{podNotFound}`; listener closed, badge drops, list shows the ended message (B19). While idle it is not detected (residual R4).
4. Cluster disconnect/reconnect: `ended{clusterDisconnected}` for every forward of that cluster (B23); after reconnect the user starts again — forwards are never resumed.
5. Window reload/destroy: backend closes everything silently (B22); nothing to restore.
6. Cancel (dialog, `Esc`): no IPC, nothing forwarded.
7. Retry: starting the same pod/ports again after Stop or ended is a normal new start.

## 5. States & data

| State | Trigger | What user sees | IPC result |
|---|---|---|---|
| idle / empty | no forward | badge hidden; the list, if opened, says there are none (ui-ux §2.5) | `port_forward_list` → `[]` |
| starting | Start pressed | `Starting…`; fields and Start disabled; Cancel enabled or disabled pending ui-ux Q-UX2 | `port_forward_start` pending (≤ 15 s preflight) |
| ok | start returned | badge count n; list row with address and counters | `PortForwardInfo` |
| ended | `ended` event | row shows `endedMessage(reason)`; count decremented | `PortForwardEvent::Ended` |
| error: forbidden | SSAR denied / 403 | dialog error with `pods/portforward` hint | `K8s{Forbidden}` |
| error: not found (pod) | pod gone | dialog error naming pod + namespace | `K8s{NotFound}` |
| error: not connected | `clusterId` has no connection | dialog error (typed message verbatim) | `IpcError::NotFound` (kind `notFound`; stub `crates/k8x-app/src/port_forward.rs`, `bindings.ts`) |
| error: not running | phase ≠ Running | dialog error | `K8s{Unknown, "PodNotRunning"}` |
| error: invalid input | bad port, port in use, cap reached | dialog error naming the port or cap | `IpcValidation` |
| error: timeout / transport | slow API server | dialog error (static text) | `K8s{Unknown, "timeout"}` / `K8s{Unknown}` |

## 6. Errors & messages

- Backend errors are shown verbatim from the typed `IpcError` (message + hint) as React text; the UI does not rewrite them (B28). Backend wording is pinned only by substrings: `pods/portforward`, the namespace, `1024`, the port number, `PodNotRunning`, `timeout`.
- Frozen UI strings: `Port forwarding needs the k8x desktop app.` (`PORT_FORWARD_NEEDS_DESKTOP`); `1 active port forward` / `N active port forwards`; `endedMessage` per reason (pinned by regex/substring only — proposed copy in `ui-ux.md` §2.5).
- Never echoed: server message, SSAR reason, kubelet error text, URL, headers, tokens, forwarded bytes (design T5).

## 7. Security & privacy notes

Zone B/C; threat model design.md §6 T1–T8, residuals R1–R5 (R2: any first-party webview can forward on any connected `clusterId`, design.md §6).
- Untrusted: IPC request fields (DNS-1123 names, `u16` ports, `deny_unknown_fields`), cluster text (pod/container/port names — text nodes only), kubelet error text (classification only).
- Loopback only, no host field in the request; connection = `state.connections[clusterId]` (no new client, no current-context, no kubectl).
- Limits (Q2): 16 connections/forward, 32/process, 8 forwards/window, 16/process; one request per handshake, no retry; capped preflight bodies; timeouts 15 s / 30 s; idle 15 min.
- R1 any local process can connect to the port; R2 any first-party webview can forward on any connected `clusterId`; R3 the handshake reads a 4xx body uncapped (Zone A doc line at merge); R4 idle pod deletion; R5 A1 gate before CS-19/20.
- `mutating: true`, `agentAllowed: false`; no production confirmation (Q2 / #37).

## 8. Out of scope

UDP/SCTP; non-loopback bind or any host/bind field; privileged local ports; service/deployment targets (pod only); container selection (port-forward has none); auto-reconnect/resume of forwards; persistence across reload; production-context confirmation; agent/MCP/ACP access; bandwidth throttling; traffic inspection; `kubectl` fallback; a new setting; editing DECISIONS #35 (spec owner).

## 9. Spec conflicts / open questions

- **C1 (info, no action):** `proposal.md` and the old DECISIONS #35 text say `--context`/`--namespace`; ruling Q1 (native) governs and design.md D1 already says so. Amending #35 + the `docs/agent/` mirror is spec-owner work.
- **C5:** `resource.portForward` position in `COMMAND_IDS` is ambiguous: design.md §4.2 / tasks.md:34 say "after `resource.shell`" but also "22 ids"; `resource.shell` is 19th of 21 (followed by `table.filter`, `table.filter.clear`), so right-after-shell gives the 20th, appending gives the 22nd. Tests pin only count/membership/order-equals-`COMMAND_IDS`. Spec owner to state the exact position.
- **C2:** `tasks.md` allows `ui/src/components/inspector/*` only "if ui-ux.md adds an Inspector button"; `ui-ux.md` decides (its §9).
- **C3:** B37–B39 have no pinned automated test (EVD-3 only, deferred pre-demo, DECISIONS #32); tasks.md expects implementer tests in `components/portForward/*.test.tsx`, unpinned.
- **C4:** `endedMessage` exact copy and the `parseLocalPort`/`parseRemotePort` failure messages are pinned only by substring; proposed copy is in `ui-ux.md`.
