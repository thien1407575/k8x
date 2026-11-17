# CS-24 — Tasks

> Gate (DECISIONS #28): before code, each slice needs `feature.md` + `ui-ux.md` (slices touching `ui/`) and `design-review.md` `VERDICT: APPROVED` matching the SHA. The planner does NOT write those. Red acceptance tests are written at slice kickoff (after the design gate), not now.

## Open questions / Opus provisional rulings (OQ-24-n)

Status: provisional until the maintainer ratifies DECISIONS #44.

- **OQ-24-1 Secret values.** List shows `••••` + byte size per key. Reveal is per key via `secret_reveal` (audited, base64 decoded server side). Non-UTF-8 -> "binary, N bytes", no text reveal. Re-mask on panel close, object switch and after 30 s. Copy enabled only after reveal. No reveal-all. Command is `agentAllowed:false`, never exposed via MCP or LLM context.
- **OQ-24-2 ConfigMap `data`.** Show values after the existing displayText sanitize; 64 KiB per value + `truncated` flag. `binaryData` shows key + size only. Values are not redacted by key name (a ConfigMap is not a Secret); `is_sensitive_key` is not applied to ConfigMap values.
- **OQ-24-3 Pod detail.** `configMapKeyRef` env shows the resolved value; `secretKeyRef` env is masked with a reveal button using the same `secret_reveal`; `envFrom` and ConfigMap/Secret volumes show key lists + link to the object in the inspector; resolution is lazy on section expand.
- **OQ-24-4 Errors.** 403 -> "No permission to read <kind>"; missing object/key -> "Not found"; neither is fatal to the panel.
- **OQ-24-5 Zones/slices.** 24-0 Zone A (Opus + Fable review); 24-1 Zone B; 24-2 Zone C; 24-3 Kiri e2e evidence.
- **OQ-24-6 (proposed by planner) Command shape.** `secret_reveal(clusterId, ResourceRef, key)` instead of the contract's `resourceId`; three new read commands in 24-1. Needs `ipc-contract.md` §6.3 row update (in this commit).
- **OQ-24-7 (proposed) Reveal cap.** 64 KiB per reveal; larger -> `tooLarge` with length only.
- **OQ-24-8 (proposed) Audit sink.** Use `k8x-store` append-only audit if it is wired at 24-0 time; otherwise a dedicated `tracing` target `k8x::audit` with value-free fields. Implementer reports which; Fable decides adequacy.
- **OQ-24-9 (proposed) Base64.** Reuse a base64 crate already in `Cargo.lock` and already a dependency of the touched crate; no new dependency. If none, stop and escalate.
- **OQ-24-10 (deferred) Clipboard.** No auto-clear of the clipboard after copy in CS-24; revisit with CS-07 settings.
- **OQ-24-11 (proposed) Reveal throttle.** At most 30 `secret_reveal` calls per window per minute (static `invalid`-style error after); guards scripted bulk reads. Tune at 24-0 review.

## Allowed files (exact paths)

### 24-0 `secret_reveal` + audit (Zone A — Claude Opus; security-reviewer on Fable 5.2)
- `crates/k8x-core/src/redact.rs` (additive: `SECRET_REVEAL_MAX_BYTES`, `RevealOutcome`, `SecretAuditRecord`, `audit_secret_reveal`)
- `crates/k8x-app/src/secret_reveal.rs` (new), `crates/k8x-app/src/lib.rs` (only `mod` + command registration)
- `crates/k8x-kube/src/config_data.rs` is NOT touched here; the Secret GET helper for one key lives in `crates/k8x-app/src/secret_reveal.rs` or a `pub(crate)` fn agreed at kickoff
- `crates/k8x-core/tests/secret_reveal_leak.rs` (new, red tests at kickoff)
- `ui/src/lib/commands/registry.ts` + `ui/src/lib/commands/registry.secretReveal.test.ts` — only the `secret.reveal` descriptor (`agentAllowed:false`) at kickoff, if the registry needs the id
- `docs/vi/design/ipc-contract.md` (§6.3 row), `openspec/changes/cs-24-config-secret-data/**`
- FORBIDDEN: other Zone A files, `zones.toml`, `crates/k8x-kube/src/auth/*`, `capabilities/*`, `tauri.conf.json`

### 24-1 Config data backend (Zone B — Sonnet/cheap + security-reviewer)
- `crates/k8x-kube/src/config_data.rs` (new), `crates/k8x-kube/src/lib.rs` (only `mod`)
- `crates/k8x-app/src/config_data.rs` (new), `crates/k8x-app/src/lib.rs` (only command registration)
- `crates/k8x-kube/tests/config_data*.rs`, `crates/k8x-app/tests/wire_config_data.rs` (new; red at kickoff), `ui/src/lib/bindings.ts` (generated via `just gen-types`)
- FORBIDDEN: Zone A; editing `object_view.rs`, `manifest.rs`, describe/`PodSpec` DTOs (FROZEN); any `secret_reveal` code

### 24-2 UI (Zone C — cheap model; escalation Sonnet)
- `ui/src/lib/configData/*.ts` (new), `ui/src/components/inspector/object/ConfigMapSection.tsx`, `SecretSection.tsx` (new or replace CS-21 key-list bodies)
- `ui/src/components/inspector/object/ObjectBody.tsx` (or the CS-21 file that switches sections by kind — only the ConfigMap/Secret cases)
- Pod detail env/config section component under `ui/src/components/inspector/` (kickoff names the file) and `ui/src/lib/api.ts` (wrappers + `isMockMode()` branches only)
- `ui/src/lib/mock/*.ts` (fake marker data only)
- READ-ONLY: all existing tests and kickoff red tests

### 24-3 Evidence (Kiri e2e)
- `crates/k8x-app/tests/e2e_config_data.rs` or `crates/k8x-kube/tests/it_config_data.rs` (kickoff names it), `openspec/changes/cs-24-config-secret-data/evidence/**`, tick boxes

## Acceptance criteria

24-0
- Reveal returns exactly one key's decoded UTF-8 text; non-UTF-8 -> `binary` with length; > 64 KiB -> `tooLarge`.
- Marker value absent from tracing, audit, `IpcError`, DTO `Debug`/`Display`.
- Every call (success, failure or throttled) writes one value-free audit record.
- Value > 64 KiB -> `tooLarge`, no value returned; the 31st reveal in a minute from one window -> distinct throttled error (`IpcError::K8s{code:429, reason:"RevealThrottled"}`), audited.
- `secret.reveal` is `agentAllowed:false`; no MCP exposure; non-Secret `ResourceRef` rejected with 0 requests.

24-1
- ConfigMap DTO: sanitized values, per-value 64 KiB cap + flag, `binaryData` size only.
- Secret DTO has no value-bearing field; marker value absent from every serialized output (test).
- 24-1 maps k8s 403/404 on `resource_configmap_data` / `resource_secret_keys` / `secret_reveal` to `IpcError::K8s{code:403|404}` (never `kind:"notFound"`, which means cluster not connected); see design.md "Error mapping".
- Pod refs: configMapKeyRef resolved; secretKeyRef `Masked`; envFrom/volumes key lists; 403 -> `Forbidden`, 404 -> `NotFound` inside the DTO; objects deduped; caps and timeouts hold.
- Invalid names -> 0 requests.

24-2
- ConfigMap section shows key/value; Secret section masked by default; Reveal per key; re-mask on unmount / object switch / 30 s (fake timers); Copy disabled until revealed; no reveal-all control.
- Pod detail: lazy fetch on expand (0 calls before expand); configMapKeyRef value; secretKeyRef masked + reveal; envFrom/volume lists + inspector link.
- Error states "No permission to read <kind>" / "Not found" non-fatal; all text-only. Panel-level k8s 403/404 -> "No permission to read <Kind>" / "<Kind> not found"; throttled -> "Too many reveals — wait a minute and try again"; invalid/transport -> "Could not reveal this key."
- Stale reveal dropped: a `secret_reveal` response that resolves after any mask event (unmount, target switch, stale/disconnect, Refresh, collapse, 30 s timer, tab change) is discarded and never rendered (test: resolve a deferred reveal after each event; assert no value in state or DOM).
- B28 re-mask on object-panel Refresh, stale and disconnect: acceptance test reveals a key, triggers each of Refresh / stale / disconnect, and asserts the value is masked at once and Copy is disabled.
- B29 collapsing pod "Config & env" re-masks every value (no value in DOM); re-expand reuses cached masked refs without a new `resource_pod_config_refs` call.
- B30 ConfigMap per-value Copy works without reveal; B32 truncated ConfigMap env value shows the "truncated" badge in pod rows.

24-3
- On Kiri: ConfigMap values shown; Secret list masked with sizes; reveal of one fixture key returns the fixture marker and writes an audit record; pod env resolves; restricted-RBAC user gets 403 text. Kubeconfig never read or printed.

## Verification

- `just check && just guard`; `just ui-check`
- `cargo nextest run -p k8x-core secret_reveal` (24-0), `cargo nextest run -p k8x-kube config_data` and `-p k8x-app wire_config_data` (24-1), `pnpm -C ui vitest run configData` (24-2)
- 24-3: `just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it <filter>` (Kiri k3s v1.37.1; do not read or print that kubeconfig)
- `just gen-types` after command changes; `bindings.ts` diff reviewed

## Constraints

- No `unwrap`/`expect`/`panic!` in production paths; no `unsafe`; no new dependencies.
- Never log Secret values, ConfigMap bodies, or request bodies; redacted tracing fields only.
- Secret list/ref DTOs must not be able to carry a value (no `String` value field on any Secret type).
- Agent/MCP: no `agentAllowed:true` for `secret.reveal`; agent cannot pass `clusterId`.
- Test fixtures only: marker secrets; never real cluster data.

## Evidence plan

See `design.md` (EVD-cs-24-1..4). Manual GUI evidence deferred until the first demo (DECISIONS #32); batched maintainer review per CS.

## Definition of Done

- [ ] Design gate: `feature.md`, `ui-ux.md`, `design-review.md` APPROVED for each slice
- [ ] Acceptance tests green; `just check` + `just guard` (+ `just ui-check`) green
- [ ] security-reviewer APPROVE (24-0 on Fable 5.2; 24-1 Zone B)
- [ ] No new unsafe / dependencies
- [ ] PR from template: AI disclosure + Zone + checklist + Evidence
- [ ] Evidence IDs match the plan
- [ ] `docs/agent/03-security.md` rule added (this commit); `ipc-contract.md` §6.3 updated
- [ ] New command ID `secret.reveal` registered (no default keybinding) and, for IPC, listed in ipc-contract

## Slice status

| Slice | Status |
|---|---|
| 24-0 | design proposed; red tests at kickoff |
| 24-1 | design proposed; red tests at kickoff |
| 24-2 | blocked on 24-0 + 24-1 |
| 24-3 | blocked on 24-2 |

## Opus rulings on planner proposals (2026-11-17, interactive 060af4bf — provisional, maintainer ratifies per CS)
- OQ-24-6..9 and OQ-24-11: ACCEPTED as proposed. OQ-24-10 stays DEFERRED.
- The planner (Sonnet) edited Zone A doc `docs/agent/03-security.md` in 2308c29. Opus reviewed the text and adopts it as author of record. It restates existing policy: masked by default, one audited key per reveal, no agent/MCP access. It adds no new permission. The Fable review of slice 24-0 MUST re-review this rule together with the code. The rule is listed under STATE.md "Maintainer pending" as a Zone A doc change to ratify.
- CS-08 "never read the Secret object" is narrowed for CS-24 only: 24-1 reads Secret objects to list keys and byte sizes (no value field leaves k8x-kube), and 24-0 decodes one key per audited reveal. Frozen `PodDescribe`/`PodSpec` stay unchanged.

## Design-gate rulings (Opus, 2026-11-17)

1. spec.md gains scenarios: value over 64 KiB -> `tooLarge` with no value; reveal throttle (30/min/window) -> distinct throttled error; audit on every attempt including failures.
2. `useSecretReveal` keeps a generation per key; any mask event bumps it and a reveal response resolving under an older generation is dropped (feature B10, ui-ux §5, planned hook tests).
3. Re-mask also on object-panel Refresh, stale and disconnect (U3 accepted): feature B28, acceptance line under 24-2, design.md re-mask list updated.
4. Collapsing pod "Config & env" equals unmount for reveal state; no value stays in the DOM; cached masked refs may be reused on re-expand (feature B29).
5. Panel-level 403/404: no `forbidden`/`notFound`-for-object kind exists in `IpcError`; 24-1 maps them to `IpcError::K8s{code:403|404}` as `object_view` does; UI shows "No permission to read <Kind>" / "<Kind> not found"; notFound state added to ui-ux §2.5 and the mockup.
6. Reveal strings: throttled -> "Too many reveals — wait a minute and try again" (proposed copy); invalid and transport -> "Could not reveal this key."; throttled state in the mockup; C2/C3/U7 closed.
7. Focus stays on the same DOM node when Reveal/Hide toggle, or is restored (ui-ux §5/§6, mockup).
8. `aria-disabled` instead of `disabled` while revealing.
9. Disabled reasons via `aria-describedby` hint text, not tooltips only.
10. One persistent polite live region at inspector level outliving rows; identical messages re-announced by clearing first.
11. Mask uses visually-hidden text, not `aria-label` on a span; pod section header is `<button aria-expanded aria-controls>` (mockup fixed, no `<details>`).
12. "truncated" badge for a truncated ConfigMap env value in pod rows (wireframe, mockup; feature B32).
13. Pod Secret reveal target documented: `ResourceRef{group:"", version:"v1", resource:"secrets", namespace: pod namespace, name: EnvRef.object}` (design.md, feature B17).
14. Wireframe byte sizes aligned to the mockup values.
15. Per-value Copy for ConfigMap APPROVED (spec scenario "ConfigMap value copy", feature B30); Secret Copy rules unchanged.
16. C6 (independent reveal state per place, per-key timer) and C7 (`optional` + NotFound -> "optional, not found") accepted as assumed.
