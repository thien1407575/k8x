# CS-25 — Tasks

> Gate (DECISIONS #28): before code, each slice needs `feature.md` + `ui-ux.md` (UI slices) and `design-review.md` `VERDICT: APPROVED` matching the SHA. Planner wrote the 25-1 red tests at kickoff (see "25-1 kickoff" below). Order 25-1 -> 25-2 -> 25-3; 25-2 may start in mock mode once the 25-1 wire types are committed. One heavy worker at a time. Acceptance tests READ-ONLY; escalate after 2 CI failures.

## Open questions - Opus provisional rulings (maintainer ratifies via DECISIONS #45)
- **OQ-25-1** Target resolution: EndpointSlice -> selector fallback -> pod targetPort (named resolved via container ports); pod-direct forwarding; no new deps; none ready = `No ready endpoints`; ExternalName / no-selector not forwardable, reason shown on the port.
- **OQ-25-2** UI: port row click -> popover (local port default = service port if >= 1024 and not used by another active forward in this window, else auto; bind 127.0.0.1 only; Start); header "Port-forward" button -> same popover with picker; active forward row `localhost:NNNN` + copy + stop (no Open-in-browser in v1); uses the existing registry/panel.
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
- `docs/vi/design/ipc-contract.md` (new §32 only)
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
- UI: row click and header button open the popover; active row shows `localhost:NNNN` + copy/stop; disabled rows show the reason; Restart after `ended`

## Evidence plan
EVD-cs-25-1..3 as in `design.md`; attach IDs in PRs.

## Definition of Done
- [x] Acceptance tests green; `just check` + `just guard` green
- [x] No new `unsafe` / dependencies
- [x] security-reviewer (opus) APPROVE for 25-1
- [ ] PR from template: AI disclosure + Zone + checklist + Evidence
- [x] ipc-contract §32 + `docs/agent/03-security.md` capped-read note updated
- [x] New command id has descriptor; no new setting

## Opus rulings on planner questions (2026-11-17, interactive 060af4bf — provisional, maintainer ratifies per CS)
- OQ-25-6: ACCEPT the new registry id `resource.portForwardService` (`agentAllowed:false`). The 25-2 [red] kickoff bumps the frozen registry-count pins. Those pin changes need an integrity-ack in the batch list.
- OQ-25-7: ACCEPT the additive `PortForwardInfo.service` / `servicePort` fields (optional, null for pod forwards). Add a `podGone` event kind ONLY if `podNotFound` cannot express that the chosen pod died. The 25-1 kickoff decides after reading port_forward.rs.
- docs/agent/03-security.md note (capped reads): the Opus spec owner adds it in the 25-1 kickoff commit.

## Design-gate rulings (Opus, 2026-11-17)
1. BLOCKER: "Open in browser" dropped from v1 (needs a separate Zone A change: opener capability, loopback-http-only scope, security review); http-ish heuristic removed; active rows show `localhost:N`, Copy, Stop. Resolves review item 2.
3. Backend rejects a service port whose Service entry is not TCP/absent with `invalid` (e.g. "Port 53 is UDP; only TCP can be forwarded"); added to design resolution rules and spec.
4. Ended/Restart: UI keeps `{namespace, service, servicePort, localPort}` client-side; ended row stays until Restart or Dismiss (existing `PortForwardList` pattern); Restart re-sends `ServicePortForwardRequest`; rows match by `(service, servicePort)`; feature Q3 closed.
5. ipc-contract section for this change is **§32** (next free after §31); the "§29" references are fixed; `ipc-contract.md` is not edited until the 25-1 kickoff.
6. ui-ux.md is authoritative for "Restart disabled while disconnected" and the extra ended labels; spec scenario added; mockup has a "Simulate disconnect" toggle.
7. Row structure: the port description button is the single click target (no separate Forward button); one tab stop per row, plus Copy and Stop when active.
8. Accessibility listed as implementation requirements in ui-ux.md (`aria-describedby`, polite live region, popover Tab trap, focus return, radiogroup arrow keys); ui-ux Q6 closed: live region.
9. Default local port: service port if >= 1024 and not used by another active forward in this window, else 0 (auto); pinned in design.md.
10. "Port N is already in use" and disabled-reason strings marked as proposed UI copy; the backend message is passed through when present.
11. Cap reached (8 per window, 16 per process): disabled state with reason "Port-forward limit reached (8 per window)" in ui-ux.md, feature.md, spec and mockup.

## 25-1 kickoff (planner, 2026-11-17) - red tests + implementer steps

### Red tests (READ-ONLY for the implementer)
- `crates/k8x-kube/tests/service_port_forward.rs` - 34 tests: pure `pick_target` (Service gate, EndpointSlice path, selector fallback), `ServicePortForwardRequest` wire/validate, `PortForwardInfo` additive fields, `PortForwardManager::start_service` caps/ownership reuse, `resolve_service_target` on the fake API server. Location note: the resolver lives in `k8x-kube` per design (`k8x-core` has no k8s-openapi dependency), so tests are in `k8x-kube`, not `k8x-core`.
- Planner-edited existing test: `crates/k8x-kube/tests/port_forward_session.rs` `info_and_event_wire_shape` gains `service: None, service_port: None` in the struct literal only (JSON pin unchanged because the fields are skipped when `None`). Integrity-ack item.
- Stubs committed (signatures only, `todo!()`): `k8x-kube/src/port_forward.rs` (end of file), `k8x-kube/src/port_forward_session.rs` (`ServicePortForwardRequest`, `ServiceOrigin`, `PortForwardInfo.service/service_port`, `PortForwardManager::start_service`). `start_service` currently delegates to `start` without recording the origin.

### Steps (implementer)
1. [x] `port_forward.rs`: implement `pick_target` exactly per design section 2 plus the pins below; no I/O.
   - Gate order: `ExternalName` -> `NoSelector` (absent or empty) -> `PortNotDeclared` (match `spec.ports[].port == service_port`) -> `NotTcp{protocol}` (anything but `TCP`/absent).
   - Slices: ignore slices whose `kubernetes.io/service-name` label is not the Service name; endpoint ready = `conditions.ready != Some(false)`; `targetRef.kind == "Pod"`, `targetRef.namespace` absent or == Service namespace, pod name passes RFC 1123 subdomain (<= 253, `../` rejected); slice port chosen by the Service port `name` (absent/empty name matches an absent/empty slice port name); lowest pod name across all slices wins; a slice port that does not match = no candidate (falls back).
   - Fallback pods: keep `phase == Running`, `Ready` condition `True`, no `deletionTimestamp`, labels satisfy `spec.selector`, name valid; resolve `targetPort` (int / named via container `ports[].name` of THAT pod / absent = service port); a pod that cannot resolve is skipped; lowest name wins; none -> `NoReadyEndpoints`.
2. [x] `ServiceForwardError::to_k8x_error(service_port)` -> `K8xError::IpcValidation` with the exact pinned texts (see tests `error_texts_are_pinned`).
3. [x] `resolve_service_target`: `Service` GET via `fetch_capped(..., SERVICE_BODY_CAP)`; then EndpointSlice list (`labelSelector=kubernetes.io/service-name=<svc>`, `limit=SERVICE_LIST_LIMIT`, cap `SERVICE_LIST_BODY_CAP`); on any list failure (403/404/too large/read) or no candidate -> pod list (`labelSelector` built from `spec.selector`, sorted keys, `limit=SERVICE_LIST_LIMIT`). GET only, one overall timeout `PORT_FORWARD_PREFLIGHT_TIMEOUT`. Service GET errors map like the CS-11 preflight (token-only, never `Status.message`). Over-cap Service body -> error without echo. Re-validate every name before building a path.
4. [x] `ServicePortForwardRequest::validate` (same rules/messages style as `PortForwardStartRequest::validate`, naming `clusterId` / `namespace` / `service` / `servicePort` / `localPort`).
5. [x] `PortForwardManager::start_service` shares ALL logic with `start` (cap reservation, ownership, events); store `ServiceOrigin` in `Forward` and report it from `info()`. Do not duplicate the start body.
6. [x] `k8x-app/src/port_forward.rs`: `service_port_forward_start` = validate -> connection lookup (same not-connected `NotFound`) -> `resolve_service_target` (map via `IpcError::from`) -> `PortForwardTarget::new` -> `start_service` -> same `ptr_eq` re-check. Register in `k8x-app/src/lib.rs` (command list only). `just gen-types` regenerates `bindings.ts`.
7. [x] `ipc-contract.md` section 32 already drafted by the planner; implementer only fixes it if behaviour differs (tell the planner).
8. [x] Decision `podGone`: NOT added (`podNotFound` from a handshake 404 on the chosen pod covers pod death) - closes OQ-25-7 for 25-1; the `PortForwardEndReason` enum is unchanged.

### 25-1 implementation status (Opus implementer, 2026-11-17)
- Done: steps 1-6 (kube `5ba2610`, app command + bindings `5b456c5`); step 7 verified, section 32 matches the behaviour (no edit); step 8 closed at kickoff.
- Open for planner: OQ-25-14 a failed pod-list read (403/over cap/decode) currently yields `No ready endpoints`; recommended: map a pod-list 403 to `K8s{Forbidden}` with an RBAC hint naming `list pods`/`list endpointslices`.
- Note: bindings.ts exports `PortForwardInfo` as `_Serialize | _Deserialize` (repo-wide specta convention for `specta(optional)` Options); `_Serialize` has `service?: string`, `servicePort?: number`.

### Integrity-ack items (batch list)
- IA-25-1: `crates/k8x-kube/tests/port_forward_session.rs` `info_and_event_wire_shape` - struct literal gains `service: None, service_port: None` (planner edit; assertion unchanged).
- IA-25-2 (pending, owner Opus, Zone A doc): `docs/agent/03-security.md` capped-read sentence (new list paths: endpointslices, pods by selector). Not touched by the planner.
- IA-25-3 (25-2 kickoff, not now): frozen registry-count pins for `resource.portForwardService`.

### 25-3 placeholder
- (done, 25-3) `crates/k8x-kube/tests/service_port_forward_e2e.rs` on Kiri: named targetPort, HTTP 200 via local port, pod delete -> `ended`, no-ready -> `No ready endpoints`. Written 2026-11-19; see "25-3 implementation status" below.

### Open questions (planner; recommended answers - maintainer ratifies via DECISIONS #45)
- OQ-25-8 `No ready endpoints` wire kind: `IpcError::Invalid` (via `K8xError::IpcValidation`) so the exact string reaches the UI; the alternative `K8s{reason}` obscures it. Recommended: Invalid (pinned by the tests).
- OQ-25-9 Pinned proposed copy: `Port N is not declared on this Service`, `ExternalName services cannot be port-forwarded`, `Service has no selector, so there are no pods to forward to` (UDP and `No ready endpoints` come from the design). Recommended: accept; 25-2 may show them verbatim.
- OQ-25-10 `PortForwardInfo.service/servicePort` serialize as omitted (not `null`) for pod forwards (`skip_serializing_if` + `specta(optional)`) so the existing JSON pin and UI test fixtures stay valid; TS type becomes `service?: string`. Recommended: omitted.
- OQ-25-11 Selector fallback also runs when slices exist but none yields a candidate (design rule 3, literal). Risk: a pod excluded by a not-ready slice endpoint can be re-picked only if it is Ready by its own condition (so rare). Recommended: keep as designed.
- OQ-25-12 Service port lookup is by port NUMBER only (the request carries `servicePort`); no name lookup. Recommended: keep.
- OQ-25-13 `start_service` + `ServiceOrigin` added as an extra manager entry point (design froze only the request type); alternative: a new field on `PortForwardTarget` (rejected: it is validated/reused by CS-11 tests). Recommended: keep.

### 25-1 Opus provisional rulings (2026-11-17, maintainer ratifies per CS)
- OQ-25-8 ACCEPT: `No ready endpoints` → `K8xError::IpcValidation` (wire `invalid`).
- OQ-25-9 ACCEPT the pinned copy verbatim; 25-2 shows it as-is.
- OQ-25-10 ACCEPT omitted (not `null`) for pod forwards; supersedes the earlier design-gate wording "null". TS `service?: string`, `servicePort?: number`.
- OQ-25-11 KEEP selector fallback when slices yield no candidate (design rule 3).
- OQ-25-12 KEEP lookup by port number only.
- OQ-25-13 KEEP `start_service` + `ServiceOrigin`; `PortForwardTarget` unchanged.
- OQ-25-7 closed: no `podGone`; `podNotFound` covers it.
- IA-25-1 (port_forward_session.rs struct literal gains `service: None, service_port: None`; JSON assertion unchanged) — Opus accepts; listed for maintainer integrity-ack.
- IA-25-2 03-security capped-read note: Opus writes in Zone A before 25-1 merge, Fable reviews.
- **Ruling OQ-25-14 (Opus provisional, 2026-11-17):** recommended option — a 403 on the EndpointSlice or Pod list maps to `K8s{Forbidden}` with an RBAC hint naming `list endpointslices`/`list pods`; over-cap/decode keep falling back to `NoReadyEndpoints`. Not blocking 25-1 merge; implemented as a small Zone B fix in 25-3 (with a Kiri RBAC e2e if feasible). IA-25-2 note added to `docs/agent/03-security.md` (Zone A, Opus).
- **25-1 DONE (2026-11-17):** integration (CS-23) merged into branch 8aabc5e; security review CHANGES (HIGH: missing CS-23 window binding) → fix 326acf6 → Fable re-review **APPROVE**; `just check` 1023/1023 green. Follow-ups: test for the `not TCP` fallback arm (hostile protocol string) → 25-3; UI shows resolved pod/port (EndpointSlice steering, accepted LOW) → 25-2; OQ-25-14 → 25-3.

## 25-2 kickoff (planner, 2026-11-18) - red tests + implementer steps

Zone C, lane `ui`. Pin contract, not structure (DECISIONS #46): tests pin test ids, accessible names, copy, the `resource.portForwardService` descriptor and the IPC call arguments - not component internals.

### Red tests (READ-ONLY for the implementer)
- `ui/src/lib/portForward/service.test.ts` (pure helpers: forwardability + reasons, default local port, row match, cap, ended labels, error copy/heading)
- `ui/src/lib/api.servicePortForward.test.ts` (`startServicePortForward`: five request keys, one channel, onmessage before invoke, ended delivery, idempotent stop, typed error rethrown, mock mode)
- `ui/src/components/inspector/object/ObjectBody.serviceForward.test.tsx` (row click -> popover, default port rule, 127.0.0.1 only, header button + picker, error copy, disabled states, cap, active row `localhost:NNNN` + Copy + Stop, ended row Restart/Dismiss)
- `ui/src/components/portForward/PortForwardList.service.test.tsx` (service label in the badge panel; pod rows unchanged)
- `ui/src/lib/commands/registry.portForwardService.test.ts` (new id: `agentAllowed:false`, `mutating:true`, args `namespace,name`, agent refused)

Compile stubs committed with the tests (the implementer replaces them): `ui/src/lib/portForward/service.ts` (all functions throw `not implemented: CS-25-2 ...`; delete its file-level eslint-disable), `startServicePortForward` in `ui/src/lib/api.ts` (throws; delete its eslint-disable block), and the type-only optional prop `serviceForward?: ServiceForwardController` on `ObjectBodyProps`. `pnpm -C ui tsc --noEmit` is CLEAN because of these stubs (tests import real symbols); the red state is runtime only.

### Run commands
- `pnpm -C ui vitest run src/lib/portForward/service.test.ts src/lib/api.servicePortForward.test.ts src/components/inspector/object/ObjectBody.serviceForward.test.tsx src/components/portForward/PortForwardList.service.test.tsx src/lib/commands/registry.portForwardService.test.ts`
- Pins edited by the planner (must go green once the id exists): `pnpm -C ui vitest run src/lib/commands`
- Full gate: `just ui-check` (tsc + eslint + vitest), then `just guard`.
- Red state at kickoff: 58 of the 62 new tests fail (4 guard-style negatives pass), plus 3 edited pin tests fail until the id is added (`registry.test.ts` x2, `registry.goto.test.ts` x1).

### Implementer file allowlist (exact)
- `ui/src/components/inspector/object/ObjectBody.tsx` (Service section + `serviceForward` prop use only)
- `ui/src/components/inspector/ObjectInspector.tsx` (pass-through of `serviceForward` only; OQ-25-16)
- `ui/src/components/portForward/ServicePortPopover.tsx` (new)
- `ui/src/components/portForward/PortForwardList.tsx` (service label only)
- `ui/src/lib/portForward/service.ts` (replace stubs; keep exported names/signatures)
- `ui/src/lib/api.ts` (`startServicePortForward` + mock branch)
- `ui/src/lib/commands/registry.ts` + `ui/src/lib/commands/schema.ts` (id inserted right AFTER `resource.portForward`, `title` matching /port.?forward/i, `when: "clusterConnected"`, args `{required:[namespace,name], properties: namespace,name}`; update the header comments)
- `ui/src/App.tsx` (wiring only: controller built from the existing forwards state, handler for the new id)
- NOT allowed: any test file, `ui/src/lib/bindings.ts` (dirty, pre-existing drift; leave it), `zones.toml`, any spec doc of this change.

### Integrity-ack list (IA-25-3) - pre-existing tests edited by the planner (OQ-25-6)
1. `ui/src/lib/commands/registry.test.ts`: `resource.portForwardService` added after `resource.portForward` in the exact mutating list and in the exact agent-forbidden list (exact pins KEPT; one line each).
2. `ui/src/lib/commands/registry.goto.test.ts`: `toHaveLength(29)` replaced by a uniqueness + `COMMANDS.length === COMMAND_IDS.length` invariant; added `toContain("resource.portForwardService")`; the id added to the exact agent-forbidden list after `resource.portForward`.
3. `ui/src/lib/commands/newWindow.test.ts`: both `toHaveLength(29)` replaced by `COMMANDS.length === COMMAND_IDS.length`; the "LAST id" pin is kept; test title no longer says "29th".
4. `ui/src/lib/commands/registry.sidebar.test.ts`: `toHaveLength(29)` dropped; the "second to last" position pin is kept (title reworded).
No membership assertion was loosened: the agent-allowed / agent-forbidden / mutating sets remain exact pins and now include the new id on the forbidden/mutating side.

### Steps (implementer)
1. [x] `service.ts`: implement the helpers per the tests (gate order ExternalName -> no selector -> per-port protocol; default port rule; last-match-wins; cap 8; labels; error heading/text).
2. [x] `api.ts`: `startServicePortForward` mirrors `startPortForward` (one Channel, `onmessage` before invoke, idempotent stop, request exactly five keys); mock branch returns a synthetic handle without IPC.
3. [x] Registry: new id + descriptor; palette/cheatsheet must still pass.
4. [x] `ServicePortPopover.tsx` + ObjectBody Service section + PortForwardList label; App wiring (controller state, 8-cap from the live forwards list, ended list kept until Dismiss, Restart = start again with the same ports).
5. [x] `just ui-check`, `just guard`; no new dependencies, no `any`, cluster text only as React text nodes.

### 25-2 implementation status (opencode/qwen4-max-preview, 2026-11-18)
- Done: steps 1-5 in commit 2eb345f (`feat(ui): CS-25-2 [green]`). Red state confirmed first
  (58/62 fail at kickoff, EVD-1); all 62 new tests green, full `just ui-check` 1856/1856 (206 files),
  `BASE_REF=2f98ba8 just guard` OK (changed=8, zoneA=0, zoneB=0, test-integrity OK) — EVD-2.
- `schema.ts` needed no edit: the descriptor reuses `POD_ARGS` (`{namespace, name}`, OQ-25-21).
- OQ-25-18: Copy on an active row copies `localhost:NNNN` (the displayed value).
- Restart dismisses the ended row on success; a failed Restart shows the typed error under the rows.
- `ui/src/lib/bindings.ts` pre-existing drift left unstaged (kickoff ruling). No test file touched.
- GUI/web-demo screenshots: deferred (pre-demo) per DECISIONS #32; mock mode pinned by tests (OQ-25-17).
- Evidence: `evidence/EVD-cs-25-service-port-forward-1.txt` (red), `-2.txt` (green gates).

### Open questions (planner; recommended answers - maintainer ratifies via DECISIONS #45)
- OQ-25-15 Heading rule: the three Service-state failures (`No ready endpoints`, `ExternalName services cannot be port-forwarded`, `Service has no selector, so there are no pods to forward to`) arrive as wire kind `invalid` (OQ-25-8), but ui-ux wants "Cannot forward to <service>" for them and "Check the port" for port problems. Recommended: heading chosen by message match on those three strings; every other `invalid` => "Check the port"; k8s / notFound / auth => "Cannot forward to <service>". Pinned in `service.test.ts`.
- OQ-25-16 `ObjectInspector.tsx` must pass `serviceForward` through but is not in the "25-2 UI" allowlist above. Recommended: add it (pass-through only), as in the list above.
- OQ-25-17 Mock mode (web demo, no `__TAURI_INTERNALS__`): `startServicePortForward` makes no IPC and resolves a synthetic handle (`localPort` = requested, else >= 1024; `localAddress` `127.0.0.1:<port>`). Recommended: accept; pinned.
- OQ-25-18 Copy value on an active row: the row shows `localhost:NNNN` (ui-ux) while CS-11 copies `127.0.0.1:NNNN`. Recommended: copy `localhost:NNNN` to match what is displayed; the test accepts either, so the implementer chooses without a re-red.
- OQ-25-19 Badge panel label for a Service forward is unspecified. Recommended: `<service>:<servicePort>` prefix in front of the existing text (`web:80 -> web-abc:8080 -> 127.0.0.1:8080`); the test pins only `web:80` + the loopback address and leaves pod rows byte-identical.
- OQ-25-20 Row matching also compares `namespace` (design says `(service, servicePort)`): two namespaces can hold a Service of the same name and the window can forward both. Recommended: match `(namespace, service, servicePort)`, last match wins; pinned.
- OQ-25-21 Registry args for `resource.portForwardService` are `{namespace, name}` (the Service) with no port, like `resource.portForward`; the port is chosen in the popover (picker). Recommended: accept; pinned.

### 25-2 kickoff rulings (architect, provisional, 2026-11-18 — re-checked at G2)
- OQ-25-15 ACCEPT: heading chosen by exact match on the three pinned Service-state strings; any other `invalid` shows "Check the port". The strings live in one shared constant; a typed wire reason is a follow-up (CS-H2), not 25-2.
- OQ-25-16 ACCEPT: `ui/src/components/inspector/ObjectInspector.tsx` joins the 25-2 allowlist, pass-through of `serviceForward` only.
- OQ-25-17 ACCEPT: mock mode makes no IPC and returns a synthetic handle.
- OQ-25-18 ACCEPT the recommended option: copy `localhost:NNNN` (what is displayed).
- OQ-25-19 ACCEPT: `<service>:<servicePort>` prefix; pod rows stay byte-identical.
- OQ-25-20 ACCEPT: match `(namespace, service, servicePort)`. This is stricter than `design.md`; the doc is reconciled at G2, not now (editing it would void G1).
- OQ-25-21 ACCEPT: registry args `{namespace, name}`, no port.
- Integrity-ack IA-25-3 (batched, maintainer): `registry.test.ts`, `registry.goto.test.ts`, `newWindow.test.ts`, `registry.sidebar.test.ts` — total-count pins (29) replaced by invariants; the mutating / agent-forbidden membership lists stay exact and gain `resource.portForwardService`.
- Never stage `ui/src/lib/bindings.ts` (pre-existing drift in this worktree).

### 25-3 implementation status (opencode/qwen4-max-preview, 2026-11-19)
- Scope per dispatch: Kiri e2e evidence ONLY (allowed files = `crates/k8x-kube/tests/service_port_forward_e2e.rs` + `evidence/**`). No production code changed, so no [red]/[green] pair — the tests exercise the already-merged 25-1 implementation; the first Kiri run is the acceptance run.
- Done: 3 e2e tests, all PASS on first Kiri run (`just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it e2e_kiri_service_port_forward`): named targetPort 8080 -> named container port `http` (80) + HTTP 200 via the local port (nginx:1.27-alpine, two connections); pod delete -> `ended{podNotFound}` + forward removed; Running-not-Ready pod -> exactly `No ready endpoints`. Start flow mirrors `service_port_forward_start` (validate -> resolve -> target -> `start_service`). EVD-3.
- Gates: `just check` + `BASE_REF=e1c8e31 just guard` — see EVD-4. `ui/src/lib/bindings.ts` drift left unstaged (kickoff ruling); no test of another change touched; no new dependencies / `unsafe` / `#[allow]` / `#[ignore]`.
- Left open for the planner (outside the 25-3 allowlist): OQ-25-14 Zone B fix (list 403 -> `K8s{Forbidden}` + RBAC hint) and its Kiri RBAC e2e; the hostile-protocol `not TCP` unit-test follow-up from the 25-1 DONE note.
- Evidence: `evidence/EVD-cs-25-service-port-forward-3.txt` (Kiri e2e), `-4.txt` (check + guard).
