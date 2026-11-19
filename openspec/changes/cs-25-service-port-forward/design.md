# cs-25-service-port-forward — Service port-forward

- Zone: **B** (25-1: `crates/k8x-kube/*`, `crates/k8x-app/src/*` are Zone B per `zones.toml`; no Zone A path touched) + **C** (25-2/25-3: `ui/`, docs)
- Implementer: 25-1 cheap model on `ai/oc/cs-25-1-*` (Sonnet on escalation), `security-reviewer` runs as **opus** before merge; 25-2/25-3 cheap model
- New dependencies: NONE (`k8s-openapi` already provides `discovery.k8s.io/v1 EndpointSlice` and core `Service`)

## Context
CS-11 forwards to a pod (`docs/vi/design/ipc-contract.md` §28, `crates/k8x-app/src/port_forward.rs`, `crates/k8x-kube/src/port_forward_session.rs`). The CS-21-2d inspector shows Service ports. This change adds a Service entry point that resolves to a pod and reuses the CS-11 listener/caps/ownership machinery unchanged. DECISIONS #45 (proposed).

## 1. Frozen interfaces (names final; fields pinned by red tests at slice kickoff)
```rust
// k8x-kube/src/port_forward_session.rs (additive; existing pod request unchanged)
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServicePortForwardRequest {
    pub cluster_id: String,
    pub namespace: String,      // RFC 1123 label
    pub service: String,        // RFC 1123 subdomain, <= 253
    pub service_port: u16,      // must be declared in Service.spec.ports
    pub local_port: u16,        // 0 = any free, else 1024..=65535
}
impl ServicePortForwardRequest { pub fn validate(&self) -> Result<(), KubeError>; }

// k8x-kube/src/port_forward.rs (new resolver; pick_target is pure and unit-testable)
pub struct ResolvedTarget { pub pod: String, pub pod_port: u16 }
pub enum NotForwardableReason { ExternalName, NoSelector }
pub enum ServiceForwardError { NotForwardable(NotForwardableReason), PortNotDeclared, NoReadyEndpoints }
pub fn pick_target(svc: &Service, slices: &[EndpointSlice], pods: &[Pod], service_port: u16)
    -> Result<ResolvedTarget, ServiceForwardError>;
pub async fn resolve_service_target(client: &Client, req: &ServicePortForwardRequest)
    -> Result<ResolvedTarget, KubeError>;   // capped GETs + pick_target

// k8x-app/src/port_forward.rs (same owner/caps/events as port_forward_start)
#[tauri::command] #[specta::specta]
pub async fn service_port_forward_start(request: ServicePortForwardRequest,
    on_event: Channel<PortForwardEvent>) -> Result<PortForwardInfo, IpcError>;
```
`PortForwardInfo` gains additive optional `service` / `servicePort` (None for pod forwards) so the UI can match a forward to a Service row. `port_forward_stop` / `port_forward_list` unchanged. `PortForwardEvent` `ended.reason.kind` gains `podGone` only if existing `podNotFound` cannot express death of the chosen pod (OQ-25-7).

## 2. Resolution rules (OQ-25-1)
1. GET Service (capped via `fetch_capped`, 1 MiB). `type=ExternalName` -> `NotForwardable(ExternalName)`; empty/absent `spec.selector` -> `NotForwardable(NoSelector)`. `service_port` must match a `spec.ports` entry whose `protocol` is `TCP` or absent (defaults to TCP); not declared -> `PortNotDeclared` (`invalid`); declared but UDP/SCTP -> `invalid` with a clear message, e.g. `Port 53 is UDP; only TCP can be forwarded` (the port number and protocol are request/Service-derived scalars, no free cluster text).
2. Prefer EndpointSlices labelled `kubernetes.io/service-name=<svc>` (capped list). Candidate = endpoint with `conditions.ready` true (absent = ready per API), `targetRef.kind=Pod` in the same namespace; the slice port matched by the service port's `name` (or the single unnamed port) gives `pod_port`. Pick deterministically (lowest pod name).
3. Fallback when no slice yields a candidate (slices empty or list denied by RBAC): list pods by `spec.selector` (capped, limit), keep Running + Ready condition true + no `deletionTimestamp`; resolve `targetPort`: integer -> itself; string -> container port with that name (unresolved -> `No ready endpoints`); absent -> `service_port`.
4. No candidate in either path -> error text exactly `No ready endpoints` (token-only, no cluster text). Then the existing CS-11 preflight (pod GET, Running, SSAR `create pods/portforward`) runs against the chosen pod.
5. Forwarding is pod-direct (kubectl semantics); the pod chosen at start is fixed (OQ-25-4).

## 3. Lifecycle, ownership, churn
- Same `PortForwardManager`, caps (8/window, 16/process) and window ownership as CS-11; Service forwards count toward them. Window destroy/reload -> closed silently; `cluster_disconnect` / reconnect-replace / rebind -> `ended{clusterDisconnected}` (existing hooks, unchanged).
- Pod churn: death of the chosen pod ends the forward with an `ended` event (`podNotFound`, or `podGone` per OQ-25-7). UI offers "Restart", which re-issues the original Service request (re-resolves). No auto re-pick.
- Not agent-reachable: `service_port_forward_start` is NOT wired to MCP/ACP/app-control; UI registry command `resource.portForwardService` has `agentAllowed:false`, `mutating:true` (like `resource.portForward`).

## 4. UI (25-2; detail in feature.md / ui-ux.md at the design gate)
- Service inspector (CS-21-2d Service section of `ObjectBody`): each port row is a button (TCP only; UDP/SCTP disabled with reason). Unforwardable Service (ExternalName / no selector): rows disabled with the reason as text (computed from the object view; backend re-checks).
- Popover (reuse `PortForwardDialog` pieces where possible): local port input, fixed read-only `127.0.0.1`, Start. Default local port (pinned): the service port if it is >= 1024 and not used as `localPort` by another active forward in this window (from the registry list, best-effort; backend authoritative), otherwise 0 (auto). Header "Port-forward" button -> same popover plus port picker.
- Row structure: the port description button is the single click target and starts the forward popover (one tab stop per row; no separate Forward button). Active forward on the row: `localhost:NNNN`, Copy, Stop. Matching via `PortForwardInfo.service/servicePort`.
- Ended / Restart: for a Service forward the UI keeps `{namespace, service, servicePort, localPort}` client-side. The ended row stays until Restart or Dismiss (reusing the existing `PortForwardList` ended-item pattern). Restart re-sends `ServicePortForwardRequest` with those values. Rows are matched by `(service, servicePort)`.
- Deferred (not in v1): an "Open in browser" action. It needs a separate Zone A change (opener capability, loopback-http-only scope, security review) and is not part of this change; no http-ish heuristic exists.
- All cluster-derived values render as text; no HTML.

## 5. Mini threat model (Zone B)
| Input | Trust | Control |
|---|---|---|
| `service`, `namespace`, `servicePort`, `localPort` from webview | untrusted | `validate()` before any lock/network; `deny_unknown_fields`; no bind address/host/context/kubeconfig field |
| Service / EndpointSlice / Pod objects from cluster | untrusted data | capped reads (`fetch_capped`), error text token-only, never logged; ports range-checked; pod name re-validated RFC 1123 before building paths |
| Resolved pod name -> API path | derived | validated, safe path building; targetRef must be kind Pod in the request namespace (foreign refs ignored) |
| Local listener | local | `127.0.0.1` only (CS-11 invariant); caps unchanged; other local users can connect (as CS-11) |
| Agent path | forbidden | not registered in MCP/ACP; registry `agentAllowed:false` |

Tests: tokens/bodies absent from errors and tracing; hostile Service (huge port list, targetRef to another namespace, name with `../`) rejected; `No ready endpoints` text pinned; no-selector/ExternalName reasons pinned; EndpointSlice list RBAC-denied falls back to selector (not a hard error).
RBAC: `get services`, `list endpointslices` (optional), `list pods`, `create pods/portforward`; a missing permission degrades per §2 or reports `Forbidden` with the existing hint.

## 6. Docs to update in the same PRs
- `docs/vi/design/ipc-contract.md`: new §32 (service request, `PortForwardInfo` additive fields, optional `podGone`).
- `docs/agent/03-security.md` (Zone A doc, spec owner on merge): add the new capped list paths to the capped-reads sentence. No rule in `docs/agent/00-rules.md` changes.

## Evidence plan (mandatory — docs/agent/04-evidence.md)
- EVD-cs-25-1: Rust test log, resolver unit tests (named targetPort, ExternalName, no selector, no ready pod, slice vs selector fallback) green.
- EVD-cs-25-2: web demo (mock mode) screenshots: Service inspector with clickable port rows, popover, active `localhost:NNNN` row, disabled ExternalName rows.
- EVD-cs-25-3: Kiri k3s e2e (`just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it <filter>`): nginx + Service with named targetPort, start via `service_port_forward_start`, HTTP GET through the local port returns 200; delete the pod -> `ended` event; no-ready Service -> `No ready endpoints`. The kubeconfig is never read or printed.
- Capture method: Playwright/manual in mock mode (25-2); `just it` logs (25-1, 25-3). Maintainer demo review is batched and non-blocking (DECISIONS #32).
