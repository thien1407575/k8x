# CS-25 G2 whole-change security review (Sonnet)

Scope: `git diff 027f015..HEAD` (Rust in `k8x-kube`/`k8x-app` read in full; UI helpers/registry skimmed; tests skimmed).
Checklist: DEV-WORKFLOW §4.2-4.3, docs/agent/03-security.md, spec conformance.

## Verdict: APPROVE

No BLOCKER, no HIGH.

## Checked (all OK)
- Command `service_port_forward_start`: `request.validate()` first, then `resolve_cluster` (F1 guard, added to `window_f1_guard.rs` RESOLVED list), connection looked up by the resolved id, owner/tracing use the resolved id. Post-start re-check of connection identity + window binding (stop on stale). Agents cannot reach it (`agentAllowed: false`, mutating).
- Request type: `deny_unknown_fields`, names + two ports only; no host/bind/context/pod fields. Bind stays 127.0.0.1 (shared `start_inner`); UI shows read-only 127.0.0.1.
- Cap 8/window and ownership enforced in the shared backend `start_inner` (not UI-only). TCP-only gate in `pick_target` (non-TCP -> static token text, unknown protocol string never echoed).
- Path building: namespace/service re-validated in `resolve_service_target` before path formatting; pod names from EndpointSlice/Pod validated with `validate_subdomain` before use; cross-namespace targetRef skipped.
- Resource limits: capped bodies (1 MiB Service, 4 MiB lists), `limit=500`, whole resolution under `PORT_FORWARD_PREFLIGHT_TIMEOUT`.
- No unwrap/expect/panic/unsafe in new prod code; no new deps (no Cargo.toml change); no Tauri capability/permission files changed; no `dangerouslySetInnerHTML`/`window.open`/open-in-browser in the diff; copy text built from numeric port only.
- Logging: tracing logs ids, window, ports only; errors are static/mapped strings. No bodies/secrets.
- Service-level policy (agentAllowed false) lives in the registry, outside any LLM.

## Findings

### LOW-1 -> CS-H2 follow-up
`crates/k8x-kube/src/port_forward.rs` (`list_capped`, `resolve_service_target`): all list failures (403 on endpointslices/pods, timeout of the body read, oversized body, decode error) collapse to `None`/empty and surface as "No ready endpoints". A user lacking `list endpointslices` RBAC gets a misleading message. Fix: distinguish Forbidden from other failures and return the mapped K8s error (or a distinct hint) when both lists fail for RBAC reasons.

### LOW-2 -> CS-H2 follow-up
`port_forward.rs` `resolve_service_target` selector string: Service `spec.selector` keys/values (cluster data) are joined into a label-selector query without validation. Impact is limited (the query is URL-encoded by `ListParams`, selector is read-only on a namespaced list, results re-filtered locally by `pick_from_pods`), but a hostile value containing `,`/`!`/`in (` can broaden the server-side filter. Fix: validate key/value against the K8s label grammar (or skip invalid pairs and fail "No ready endpoints") before building the string.

### LOW-3 -> CS-H2 follow-up
`pick_from_slices`: the EndpointSlice port protocol is not checked (a slice port entry with `protocol: UDP` and matching name is accepted). The Service-port gate already requires TCP so exposure is minimal, but check `p.protocol` is `None`/`TCP` for consistency.

### MED-1 -> CS-H2 follow-up
`pick_from_slices`/`resolve_service_target`: the 500-item list limit is applied without pagination or continue handling, and the "lexicographically smallest ready pod" rule is computed over the first page only. In a Service with >500 slices/pods the choice is arbitrary but still a valid ready backing pod; not a security issue, but design rule "smallest name" is only guaranteed under 500 items. Fix: document the bound in design.md or surface a truncation note.

### NIT-1 -> CS-H2 follow-up
`port_forward.rs`: the `pick_from_pods` early `continue` on `name >= best.pod` runs before readiness checks; correct, but the comment-less ordering is subtle. Add a one-line comment.

### NIT-2 -> CS-H2 follow-up
`ui/src/lib/portForward/service.ts` `SERVICE_STATE_MESSAGES` duplicates backend wire strings (exact-string match on `message`); a backend text change silently flips the popover heading. Consider a typed error code in a future IPC revision; the pinned tests currently guard it.

## Counts
BLOCKER 0, HIGH 0, MED 1, LOW 3, NIT 2.

Tests: security acceptance tests for the new behavior exist (`service_port_forward.rs`: gating/refusal texts, caps, bind; `window_f1_guard.rs`: resolve_cluster presence; UI pins for no host field/no markup).
