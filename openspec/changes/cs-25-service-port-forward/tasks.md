# CS-25 — Tasks

> Gate (DECISIONS #28): before code, each slice needs `feature.md` + `ui-ux.md` (UI slices) and `design-review.md` `VERDICT: APPROVED` matching the SHA. Planner writes red tests at slice kickoff (not yet written). Order 25-1 -> 25-2 -> 25-3; 25-2 may start in mock mode once the 25-1 wire types are committed. One heavy worker at a time. Acceptance tests READ-ONLY; escalate after 2 CI failures.

## Open questions - Opus provisional rulings (maintainer ratifies via DECISIONS #45)
- **OQ-25-1** Target resolution: EndpointSlice -> selector fallback -> pod targetPort (named resolved via container ports); pod-direct forwarding; no new deps; none ready = `No ready endpoints`; ExternalName / no-selector not forwardable, reason shown on the port.
- **OQ-25-2** UI: port row click -> popover (local port default = service port if free else auto; bind 127.0.0.1 only; Start); header "Port-forward" button -> same popover with picker; active forward row `localhost:NNNN` + open-in-browser (http-ish) + copy + stop; uses the existing registry/panel.
- **OQ-25-3** Ownership: window that started it (#34); ends on window close or cluster rebind; `agentAllowed:false` (new id `resource.portForwardService`, `mutating:true`).
- **OQ-25-4** Pod churn: pod fixed at start; pod death -> `ended` event + UI "Restart"; no auto re-pick in v1.
- **OQ-25-5** Zones/slices: 25-1 Zone B (both paths are Zone B in `zones.toml`, no Zone A), security-reviewer on opus; 25-2 Zone C; 25-3 Kiri e2e evidence.
- **OQ-25-6** (planner) The new registry id bumps the count pinned by frozen registry tests; the 25-2 `[red]` kickoff commit (planner-owned) updates those pins, not the implementer.
- **OQ-25-7** (planner) `PortForwardInfo` gets additive `service`/`servicePort` for row matching; a `podGone` event kind is added only if `podNotFound` cannot express chosen-pod death (25-1 implementer proposes, planner ratifies).

## Allowed files (exact)

### 25-1 Backend (Zone B)
- `crates/k8x-kube/src/port_forward.rs` (resolver), `crates/k8x-kube/src/port_forward_session.rs` (request type, info fields, event kind), `crates/k8x-kube/src/lib.rs` (only `pub use`)
- `crates/k8x-kube/tests/service_port_forward*.rs` (new; red tests committed by planner)
- `crates/k8x-app/src/port_forward.rs` (new command), `crates/k8x-app/src/lib.rs` (register command only)
- `ui/src/lib/bindings.ts` (regenerate via `just gen-types`)
- `docs/vi/design/ipc-contract.md` (new §29 only)
- `openspec/changes/cs-25-service-port-forward/**` (tick boxes, evidence)
- FORBIDDEN: all Zone A (`client.rs`, `auth/*`, `capabilities/*`, `tauri.conf.json`, `zones.toml`...), changing existing pod `PortForwardStartRequest` fields, `Cargo.toml`/lockfiles, MCP/ACP wiring

### 25-2 UI (Zone C)
- `ui/src/components/inspector/object/ObjectBody.tsx` (Service section only), `ui/src/components/portForward/ServicePortPopover.tsx` (new), `ui/src/components/portForward/PortForwardList.tsx` (service label only), `ui/src/lib/portForward/service.ts` (new, pure helpers: forwardability, http-ish, default local port), `ui/src/lib/api.ts` (wrapper + mock branch), `ui/src/lib/commands/registry.ts` + `schema.ts` (id + descriptor, per kickoff), `ui/src/App.tsx` (wiring only)
- READ-ONLY: new red tests + all existing tests (except pins updated by the planner at kickoff)

### 25-3 Evidence (Zone C)
- `crates/k8x-kube/tests/service_port_forward_e2e.rs` (new, `just it` gated), `openspec/changes/cs-25-service-port-forward/evidence/**`

## Verification
- 25-1: `cargo nextest run -p k8x-kube service_port_forward`, `just check && just guard`, security-reviewer (opus) APPROVE
- 25-2: `just ui-check`, web demo screenshots, `just guard`
- 25-3: `just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it service_port_forward` (never read/print the kubeconfig)

## Constraints
- No `unwrap`/`expect`/`panic!` in production paths; no `unsafe`; no new dependencies
- No logging of bodies/tokens/cluster error text; ids, ports, counts only
- Capped reads only (`fetch_capped`); bounded candidate lists
- Bind `127.0.0.1` only; request carries no bind/host/context/kubeconfig

## Acceptance criteria
- Resolver: named targetPort, slice preferred, selector fallback, not-ready skipped, foreign-namespace targetRef ignored, deterministic pick, `No ready endpoints`, ExternalName/no-selector reasons
- IPC: owner/caps/cluster-disconnect behave as CS-11; not agent-reachable
- UI: row click and header button open the popover; active row shows `localhost:NNNN` + open/copy/stop; disabled rows show the reason; Restart after `ended`

## Evidence plan
EVD-cs-25-1..3 as in `design.md`; attach IDs in PRs.

## Definition of Done
- [ ] Acceptance tests green; `just check` + `just guard` green
- [ ] No new `unsafe` / dependencies
- [ ] security-reviewer (opus) APPROVE for 25-1
- [ ] PR from template: AI disclosure + Zone + checklist + Evidence
- [ ] ipc-contract §29 + `docs/agent/03-security.md` capped-read note updated
- [ ] New command id has descriptor; no new setting

## Opus rulings on planner questions (2026-11-17, interactive 060af4bf — provisional, maintainer ratifies per CS)
- OQ-25-6: ACCEPT the new registry id `resource.portForwardService` (`agentAllowed:false`). The 25-2 [red] kickoff bumps the frozen registry-count pins. Those pin changes need an integrity-ack in the batch list.
- OQ-25-7: ACCEPT the additive `PortForwardInfo.service` / `servicePort` fields (optional, null for pod forwards). Add a `podGone` event kind ONLY if `podNotFound` cannot express that the chosen pod died. The 25-1 kickoff decides after reading port_forward.rs.
- docs/agent/03-security.md note (capped reads): the Opus spec owner adds it in the 25-1 kickoff commit.
