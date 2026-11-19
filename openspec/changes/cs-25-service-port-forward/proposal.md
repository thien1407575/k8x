# CS-25 — Port-forward from the Service inspector

> Maintainer request (2026-11-17, Vietnamese): "trong cửa số service có button forward port và cho phép click port để mở forward". Base: `ai/cc/p1-integration` (`f2f0a93`). Ratification pending: DECISIONS #45 (proposed).

## Problem
Port-forward (CS-11) only targets `namespace/pod:port`. Users think in Services: the Service inspector (CS-21-2d) lists ports but offers no way to forward them. Kubectl users expect `kubectl port-forward svc/x 8080:80`.

## Proposal
1. **Backend (25-1, Zone B):** a Service-target start request. The backend resolves `Service port -> Ready backing pod + pod port` (EndpointSlices first, selector fallback, named targetPort resolved against container ports) and then forwards to that pod exactly like CS-11 (kubectl semantics: forwarding is to a pod, not through the Service). No new dependencies.
2. **UI (25-2, Zone C):** Service inspector port rows are clickable and open a small popover (local port, bind `127.0.0.1` fixed, Start). A header "Port-forward" button opens the same popover with a port picker. An active forward shows on the row as `localhost:NNNN` with open-in-browser (http-ish ports), copy and stop. Forwards live in the existing registry and panel.
3. **Evidence (25-3):** e2e on the Kiri k3s cluster plus UI evidence.

## Non-goals
Bind address other than `127.0.0.1`; agent/MCP access; automatic re-pick on pod churn; UDP; forwarding ExternalName or selector-less Services; load-balancing across pods; persisting forwards across restarts.

## Slices
| Slice | Content | Zone | Implementer | Depends |
|---|---|---|---|---|
| 25-1 | `ServicePortForwardRequest` + resolution in k8x-kube + IPC glue | B | Sonnet/cheap + `security-reviewer` (opus) | CS-11, CS-21 |
| 25-2 | Service inspector UI: row click, header button, popover, active-forward row | C | cheap model, Sonnet escalation | 25-1 contract (mock mode can start earlier) |
| 25-3 | Kiri k3s e2e + evidence | C (docs/tests) | cheap model | 25-1, 25-2 |

## Existing-decision conflicts
None blocking. Amends ipc-contract §28.2 ("request only carries the pod target") with an additive Service variant, see design §1. #34 (window-bound, no agent) and the proposed #45 are consistent.
