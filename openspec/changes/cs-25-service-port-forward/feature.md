# cs-25-service-port-forward — Feature description

- Surfaces: UI (plus one new IPC command; no CLI)
- Depends on: CS-11 (pod port-forward, ipc-contract §28), CS-21-2d (Service section of the object inspector)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces §1), `specs/service-port-forward/spec.md`, `tasks.md`.
  Tests: **none committed yet** — `tasks.md` line 3 says the planner writes the red tests at each slice kickoff
  (`crates/k8x-kube/tests/service_port_forward*.rs`, UI tests under `ui/src/components/portForward/` and `ui/src/lib/portForward/`; names not yet pinned). The test column below is therefore `planned: <slice>` or `manual: EVD-…`; see §9 conflict C1.

## 1. Goal
From the Service inspector the user can forward a Service port to `127.0.0.1` with one click, like `kubectl port-forward svc/x 8080:80`. The backend resolves the Service port to a Ready backing pod and pod port and then forwards to that pod using the CS-11 machinery unchanged.

## 2. Users & entry points
- Who: cluster operator / developer using the desktop app. AI agents are explicitly excluded (design §3).
- Entry points:
  - UI: click a port row in the Service section of the object inspector (`ObjectBody`).
  - UI: header "Port-forward" button of the Service inspector, opens the same popover with a port picker.
  - IPC: `service_port_forward_start(request: ServicePortForwardRequest, onEvent) -> PortForwardInfo` (design §1). `port_forward_stop` / `port_forward_list` are the existing CS-11 commands.
  - Command registry: `resource.portForwardService` (`agentAllowed:false`, `mutating:true`) (tasks OQ-25-3, design §3).

## 3. Behaviour
Resolution (design §2):

B1. Given a forwardable Service and a Ready backing pod, when the user starts a forward for a declared Service port, then a listener on `127.0.0.1:<localPort>` forwards to that pod and the returned `PortForwardInfo` carries `service` and `servicePort`. → test: planned 25-1 (IPC/start); manual: EVD-cs-25-3
B2. Given EndpointSlices labelled `kubernetes.io/service-name=<svc>` contain a ready endpoint whose `targetRef` is a Pod in the request namespace, when resolving, then that endpoint is used and the slice port matched by the Service port's `name` (or the single unnamed port) gives the pod port. → test: planned 25-1 (`pick_target` unit); EVD-cs-25-1
B3. Given several candidates, when resolving, then the pick is deterministic (lowest pod name). → test: planned 25-1 (`pick_target`); EVD-cs-25-1
B4. Given an endpoint with `conditions.ready` false, or a `targetRef` that is not a Pod or points to another namespace, when resolving, then it is skipped; absent `ready` counts as ready. → test: planned 25-1 (`pick_target`); EVD-cs-25-1
B5. Given no slice yields a candidate (slices empty, or listing slices denied by RBAC), when resolving, then the backend lists pods by `spec.selector` (capped), keeps Running + Ready + no `deletionTimestamp`, and resolves `targetPort` (integer as is; string = container port of that name; absent = service port). RBAC denial on slices is not a hard error. → test: planned 25-1; EVD-cs-25-1
B6. Given the Service port has `targetPort: http` and the pod container port named `http` is 8080, when resolving, then the pod port is 8080. A named port with no matching container port is "no candidate". → test: planned 25-1; EVD-cs-25-1, EVD-cs-25-3
B7. Given no candidate in either path, when starting, then the start fails with exactly `No ready endpoints` and no listener remains bound. → test: planned 25-1; EVD-cs-25-1, EVD-cs-25-3
B8. Given the Service is `ExternalName` or has an empty/absent selector, when starting, then the backend returns `NotForwardable` (reason ExternalName / NoSelector). A `service_port` not declared in `spec.ports` returns `invalid` (`PortNotDeclared`). → test: planned 25-1; EVD-cs-25-1
B9. Given a resolved pod, when starting, then the existing CS-11 preflight (pod GET, Running, SSAR `create pods/portforward`) runs against that pod, and the CS-11 caps (8/window, 16/process) apply to Service forwards too. → test: planned 25-1
B10. Given an invalid request (`service`/`namespace` not RFC 1123, `localPort` not 0 or 1024..=65535, unknown field), when starting, then `validate()` rejects it before any lock or network call; the request has no bind/host/context/kubeconfig field and the listener binds `127.0.0.1` only. → test: planned 25-1

UI (design §4, spec):

B11. Given a forwardable Service, when the user clicks a TCP port row, then a popover opens for that port with local port prefilled (the service port if free, otherwise auto) and a fixed read-only `127.0.0.1`; confirming calls `service_port_forward_start`. → test: planned 25-2; EVD-cs-25-2
B12. Given the user presses the header "Port-forward" button, then the same popover opens with a port picker listing the Service's TCP ports. → test: planned 25-2; EVD-cs-25-2
B13. Given a UDP or SCTP port, or a non-forwardable Service (ExternalName / no selector), then the affected port rows are disabled and show the reason as text; the header button is disabled with the reason. → test: planned 25-2 (`ui/src/lib/portForward/service.ts` forwardability helper); EVD-cs-25-2
B14. Given an active forward for a Service port (matched through `PortForwardInfo.service`/`servicePort`), then the row shows `localhost:NNNN` with copy and stop; open-in-browser appears only for http-ish ports (80, 443, 3000, 5000, 8000, 8080, 8443, 8888, 9000, or port name starting `http`) and opens `http://127.0.0.1:N` only. → test: planned 25-2; EVD-cs-25-2
B15. Given a start error, then the popover stays open with the error text; `No ready endpoints` is shown verbatim. → test: planned 25-2; EVD-cs-25-2

Lifecycle and security:

B16. Given a Service forward, then it is owned by the window that started it, appears in the existing registry/panel (`port_forward_list`), and ends silently on window close/reload; on `cluster_disconnect` / reconnect-replace / rebind it ends with `ended{clusterDisconnected}`. → test: planned 25-1 (same hooks as CS-11); EVD-cs-25-3
B17. Given the chosen pod is deleted while the forward is active, then the forward ends with an `ended` event (`podNotFound`, or `podGone` per OQ-25-7) and the row offers Restart, which re-issues the original Service request (re-resolves). No automatic re-pick. → test: planned 25-1 (event) + 25-2 (Restart); EVD-cs-25-3
B18. Given an agent source, when it invokes `resource.portForwardService` or any Service forward IPC, then it is refused: the command is `agentAllowed:false` and not wired to MCP/ACP/app-control. → test: planned 25-2 (registry pin, count bump per OQ-25-6); EVD-cs-25-1
B19. Given errors, logs or tracing from the resolver, then they contain only static tokens, ids, ports and counts — no Service/EndpointSlice/Pod text, bodies or tokens; reads are capped (`fetch_capped`). → test: planned 25-1; EVD-cs-25-1

## 4. Flows
Main flow:
1. User opens a Service in the object inspector; port rows are listed (`80/TCP → 8080`).
2. User clicks a row → popover (focus on Local port field).
3. User confirms → `service_port_forward_start` → backend: validate → GET Service → slices (or selector fallback) → CS-11 preflight on the chosen pod → bind `127.0.0.1` → `PortForwardInfo`.
4. Popover closes; row shows `localhost:NNNN` + open/copy/stop; the forward also appears in the existing port-forward panel.

Alternative flows:
- Header button: same popover with a port picker (B12).
- Start pending: Cancel closes the popover only (CS-11 dialog: no cancel IPC for a pending start). Late success after Cancel: see §9 Q4.
- Error: popover stays open with error text; user edits local port and retries (e.g. port in use → `invalid`).
- Stop: row stop → `port_forward_stop` (idempotent); row returns to idle.
- Pod churn: `ended` event → row shows ended reason + Restart (B17).
- Cluster disconnect / rebind: `ended{clusterDisconnected}`; window close: silent.

## 5. States & data
| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| idle (forwardable) | Service loaded | port rows are buttons | — |
| disabled row | UDP/SCTP port, ExternalName, no selector | row disabled + reason text | backend re-check → `NotForwardable` |
| starting | popover Start | Start shows "Starting…", Cancel stays enabled | — |
| active | start OK | row `localhost:NNNN`, open (http-ish), copy, stop | — |
| ended (pod gone / disconnected / forbidden / listener failed) | `ended` event | row shows ended reason + Restart | event `ended.reason.kind` |
| error: no ready endpoints | no candidate | popover error `No ready endpoints` | see §6 |
| error: invalid input | port in use, undeclared port, bad local port | popover error, focus on Local port | `invalid` |
| error: forbidden | SSAR denied / RBAC | popover error with existing CS-11 hint (`pods/portforward`, namespace, `kubectl auth can-i`) | `k8s Forbidden` |
| error: not found / not connected | cluster not connected, Service or pod gone | popover error | `notFound` |
| error: cap reached | 8/window or 16/process | popover error | existing CS-11 error |

## 6. Errors & messages
- `No ready endpoints` — exact, token-only (design §2.4, spec scenario "No ready pod").
- Disabled-row reasons: ExternalName, NoSelector, non-TCP — wording **proposed in ui-ux.md §4**, not pinned by design (see §9 Q2).
- All other errors reuse the CS-11 mapping: `k8s` ⇒ `reason — hint`; others ⇒ `message` (existing `PortForwardDialog.tsx` `startErrorText`). Never echo tokens, bodies, `Status.message`, kubelet/SSAR text or cluster-derived strings in errors.

## 7. Security & privacy notes
Source: design §5.
- Webview inputs are untrusted: `validate()` first, `deny_unknown_fields`, no bind/host/context/kubeconfig field. Listener `127.0.0.1` only; other local users can connect (CS-11 residual R1).
- Cluster objects are untrusted: capped reads, bounded candidate lists, ports range-checked, pod name re-validated RFC 1123 before building API paths, foreign-namespace `targetRef` ignored.
- Cluster-derived values (Service/port names, pod names, error text) render as text only; no HTML.
- Not agent-reachable (B18).
- Open-in-browser targets only `http://127.0.0.1:<localPort>`, never a cluster-derived host.
- Required RBAC: `get services`, `list endpointslices` (optional), `list pods`, `create pods/portforward`.

## 8. Out of scope
Bind address other than `127.0.0.1`; agent/MCP/ACP access; automatic re-pick on pod churn; UDP/SCTP; ExternalName and selector-less Services; load balancing across pods; persisting forwards across restarts; new settings; new dependencies; changing the existing pod `PortForwardStartRequest` (proposal.md, tasks.md).

## 9. Spec conflicts / open questions
- **C1 (no tests):** no acceptance test is committed for this change (`tasks.md`: red tests not yet written; glob `**/*service_port_forward*` is empty). The "every acceptance test maps to a B-item" rule is vacuous until kickoff; the planner must map the red tests to B1–B19 then.
- **C2 (§29 collision):** design.md §6 / tasks.md say "new §29" in `docs/vi/design/ipc-contract.md`, but §29 already exists ("Cập nhật CS-09", `ipc-contract.md:502`). The spec owner must assign a new section number.
- **Q1 (default local port):** design says default = service port "if free, else auto", but the backend accepts only `localPort` 0 or 1024..=65535 (ipc §28.2). Presumed: service ports < 1024 (e.g. 80) default to auto (0). Needs confirmation.
- **Q2 (reason wording):** exact UI strings for ExternalName / NoSelector / UDP-SCTP disabled reasons and for `PortNotDeclared` (`invalid`) are not pinned in design.
- **Q3 (ended rows):** design does not say whether an ended forward stays in `port_forward_list` (needed for Restart to render on the Service row) or the UI retains the last Service request client-side.
- **Q4 (late success):** behaviour when the popover is cancelled while a start is pending and the start then succeeds is not specified for Service (CS-11 dialog: App closes the dialog, forward stays active).
- **Q5 (multiple forwards per port):** whether one Service port may be forwarded to several local ports at once, and how the row then displays them, is unspecified.
- **Q6 (open-in-browser mechanism):** design names the action but no IPC/opener command; none is invented here. 25-2 must reuse an existing opener, otherwise the item is blocked.
- **Q7 (`podGone`):** undecided until the 25-1 kickoff (OQ-25-7); the UI must treat both `podNotFound` and `podGone` as "pod ended" until then.
- **Q8 (registry pin):** B18's test depends on the OQ-25-6 registry-count bump; the integrity-ack is pending.
