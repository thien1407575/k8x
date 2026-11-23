# cs-24-config-secret-data — Feature description

- Surfaces: UI (new IPC commands behind it; no CLI)
- Depends on: CS-21 (object inspector, `view.showResource`), CS-08 (pod inspector, `PodDescribe` frozen), CS-09 (`ResourceRef` validation)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), `tasks.md` (acceptance criteria 24-0..24-3), `specs/config-secret-data/spec.md`, `docs/vi/design/ipc-contract.md` §6.3/§8
- Tests: **none committed yet** — `tasks.md` header: red acceptance tests are written at slice kickoff, after this design gate. Planned files (from `tasks.md`): `crates/k8x-core/tests/secret_reveal_leak.rs`, `ui/src/lib/commands/registry.secretReveal.test.ts` (24-0); `crates/k8x-kube/tests/config_data*.rs`, `crates/k8x-app/tests/wire_config_data.rs` (24-1); `ui/src/lib/configData/*` vitest, run as `pnpm -C ui vitest run configData` (24-2); `crates/k8x-app/tests/e2e_config_data.rs` or `crates/k8x-kube/tests/it_config_data.rs` (24-3). See conflict C1.

## 1. Goal

A user can read the key/value data of a ConfigMap and see what a pod is actually configured with (env, envFrom, ConfigMap/Secret volumes) without leaving k8x for `kubectl get ... -o yaml`. Secret values stay masked by default; the user reveals one key at a time through an audited command, and the value is masked again automatically.

## 2. Users & entry points

- Who: cluster operator / developer using the k8x UI. **Not** an AI agent: `secret.reveal` is `agentAllowed:false` and never reaches MCP or LLM context (`design.md` threat model, DECISIONS #33/#34).
- Entry points:
  - UI: object panel of a ConfigMap or Secret (CS-21 `ObjectInspector`, reached by `view.showResource {gvr, select}` or go-to object); pod inspector section "Config & env" (CS-08 `InspectorView`).
  - UI controls: per-key `Reveal` / `Hide` / `Copy` buttons. No keybinding for reveal (`design.md`: "no default keybinding (UI button only)").
  - IPC (frozen in `design.md`): `secret_reveal(clusterId, ResourceRef, key)`, `resource_configmap_data`, `resource_secret_keys`, `resource_pod_config_refs`.
  - Registry id: `secret.reveal` (`agentAllowed:false`, `mutating:false`, audited).

## 3. Behaviour

Test column: "AC" = `tasks.md` acceptance bullet; "planned" = file named in `tasks.md`, red at kickoff; "EVD" = `design.md` evidence plan.

**ConfigMap**

B1. Given a ConfigMap with two `data` keys, when the user opens it in the object panel, then both keys and their values are shown as text. → AC 24-2.1; planned `pnpm -C ui vitest run configData`; spec scenario "ConfigMap values"; EVD-cs-24-1.
B2. Given a value above 64 KiB, when the panel renders, then the value is cut at the cap and marked `truncated`. → AC 24-1.1 (`ConfigEntry.truncated`); planned `crates/k8x-kube/tests/config_data*.rs`; spec scenario "Oversized value".
B3. Given `binaryData` keys, when the panel renders, then only key and byte size are shown (no bytes, no text). → AC 24-1.1; planned `config_data*.rs`.
B4. Given a ConfigMap over the entry cap (256) or the 4 MiB GET cap, when the panel renders, then a "truncated" notice is shown. → `design.md` threat model (256 entries, 4 MiB; `ConfigMapData.truncated`); planned `config_data*.rs`.
B5. Given a value longer than 2 KiB, when the panel renders, then it is collapsed with a per-value expand control. → `design.md` Behaviour details; planned vitest `configData`.

**Secret**

B6. Given a Secret, when the user opens it, then every key shows a mask and its byte size, the Secret type is shown, and no value exists in any payload. → AC 24-1.2 (marker value absent from every serialized output); AC 24-2.1; spec scenario "Secret opens masked"; planned `config_data*.rs`, `wire_config_data.rs`.
B7. Given a masked key, when the user presses `Reveal`, then only that key's decoded UTF-8 text is shown with `Hide` and `Copy`, and exactly one audit record without the value is written. → AC 24-0.1, 24-0.3; spec scenario "Reveal one key"; planned `secret_reveal_leak.rs`, vitest `configData`; EVD-cs-24-1.
B8. Given a non-UTF-8 value, when the user presses `Reveal`, then the row shows "binary, N bytes" and no text; Copy stays disabled. → AC 24-0.1; spec scenario "Binary value"; planned `secret_reveal_leak.rs`, vitest; EVD-cs-24-1. (Button presence on keys flagged binary in the list: conflict C2.)
B9. Given a value above 64 KiB, when the user presses `Reveal`, then the row shows "too large, N bytes" (length only; the command returns no value). → AC 24-0.1 (`TooLarge`); planned `secret_reveal_leak.rs`.
B10. Given a revealed key, when the panel unmounts, the user opens another object or target, the object panel is refreshed, the connection goes stale or disconnects, the pod section is collapsed, the tab changes, or 30 000 ms pass after that reveal, then the value is masked again, no value remains in the DOM, and Copy is disabled. `useSecretReveal` keeps a generation per key; every mask event bumps it, and a reveal response that resolves under an older generation is dropped and never rendered (the row stays masked). → AC 24-2.1 (fake timers; stale-response test); spec scenarios "Timeout", "Stale reveal response"; planned vitest `configData`.
B11. Given a revealed Secret key, when the user presses `Copy`, then the revealed value goes to the clipboard and a `Copied` / `Copy failed` status is announced; given a masked key, then Copy is disabled with a reason shown as hint text (`aria-describedby`). ConfigMap values have an always-enabled per-value Copy (see B30). → AC 24-2.1 ("Copy disabled until revealed"); planned vitest.
B12. Given any Secret view, then there is no reveal-all control and no setting or keybinding that unmasks. → AC 24-2.1; `ui-shell.md` §9.4; planned vitest.
B13. Given a reveal that fails (missing key/object, forbidden, invalid, throttled, transport), then only that row shows a static message; other rows stay masked and usable. → AC 24-0 (static errors), 24-2 (non-fatal); planned `secret_reveal_leak.rs`, vitest. Wording closed in §6.

**Pod detail**

B14. Given a pod panel opened with the "Config & env" section collapsed, then no ConfigMap or Secret is read (0 calls). → AC 24-2.2; spec scenario "Lazy resolution"; planned vitest.
B15. Given the section is expanded, then `resource_pod_config_refs` is called once; collapsing re-masks every revealed value (see B29) and re-expanding reuses the cached masked refs for the panel lifetime; `Refresh` re-fetches and re-masks. → `design.md` Behaviour details; planned vitest.
B16. Given a `configMapKeyRef` env, then the resolved value is shown, with a "truncated" badge when `RefValue::Value.truncated` is true (B32). → AC 24-1.3, 24-2.2; spec scenario "Env from ConfigMap"; planned `config_data*.rs`, vitest; EVD-cs-24-2.
B17. Given a `secretKeyRef` env, then it is masked with byte size and the same per-key Reveal / re-mask / Copy behaviour as B7–B11 (through `secret_reveal`, target `ResourceRef{group:"", version:"v1", resource:"secrets", namespace: <pod namespace>, name: EnvRef.object}`). → AC 24-1.3 (`Masked`), 24-2.2; planned `config_data*.rs`, vitest; EVD-cs-24-2.
B18. Given `envFrom` or ConfigMap/Secret volumes, then each shows kind, object name, prefix (envFrom) / volume name, `optional`, the key list, and an "Open in inspector" link using `view.showResource {gvr, select}` on the same cluster pin. → AC 24-1.3, 24-2.2; planned `config_data*.rs`, vitest; EVD-cs-24-2.
B19. Given a referenced object that returns 403 or 404 (row level, DTO variants), then that row shows "No permission to read <kind>" or "Not found" (an `optional` ref that is not found shows "optional, not found") and all other rows render. → AC 24-1.3 (variants inside the DTO, not `Err`), 24-2.3; spec scenario "Forbidden"; planned `config_data*.rs`, `wire_config_data.rs`, vitest; EVD-cs-24-1.
B20. Given more than the caps (128 env, 64 envFrom, 64 volumes, 16 distinct objects), then excess is dropped and a "truncated" notice is shown; each distinct object is fetched at most once. → AC 24-1.3; planned `config_data*.rs`.
B21. Given the whole read command fails (auth, disconnected, notFound, invalid, k8s), then only the section body shows the error with `Retry`; the rest of the pod inspector keeps working. → AC 24-2.3; `ui-shell.md` §7; planned vitest.

**Backend / security**

B22. Given a `ResourceRef` that is not group `""`/`v1`/`secrets`/namespaced, or a key not matching `[-._a-zA-Z0-9]{1,253}`, or invalid ConfigMap/Secret/pod names, then the request is rejected as `invalid` and 0 requests reach the cluster. → AC 24-0.4, 24-1.4; planned `secret_reveal_leak.rs`, `wire_config_data.rs`.
B23. Given every `secret_reveal` call (success, binary, too large, not found, forbidden, invalid, repeat), then exactly one value-free audit record `{ts, window, cluster, namespace, name, key, outcome}` is written. → AC 24-0.3; planned `secret_reveal_leak.rs`; EVD-cs-24-4.
B24. Given the marker value `K8X-LEAK-MARKER-xyz`, then it never appears in tracing output, audit record, `IpcError`, `Debug`/`Display` of any DTO, or the serialized Secret list DTO. → AC 24-0.2, 24-1.2; planned `secret_reveal_leak.rs`, `config_data*.rs`; EVD-cs-24-4.
B25. Given an agent/MCP caller, then `secret.reveal` is refused as agent-forbidden, is absent from the MCP tool list and from the "what the user is looking at" snapshot, and `clusterId` is window-bound. → AC 24-0.4; spec scenario "Agent attempt"; planned `registry.secretReveal.test.ts`.
B26. Given more than 30 `secret_reveal` calls from one window in a minute, then further calls get a distinct throttled error (`IpcError::K8s{code:429, reason:"RevealThrottled"}`), shown as "Too many reveals — wait a minute and try again"; the throttled attempt is audited too. → OQ-24-11 (accepted); spec scenario "Reveal throttle"; planned `secret_reveal_leak.rs` (tune at 24-0 review).
B27. Given Kiri k3s fixture Secrets with marker values, then: ConfigMap values shown, Secret list masked with sizes, one reveal returns the fixture marker and writes an audit record, pod env resolves, a restricted-RBAC user gets the 403 text. → AC 24-3; planned e2e file; EVD-cs-24-3.
B28. Given revealed values and the user presses the object-panel `Refresh`, or the connection becomes stale or disconnected (§4.2), then every revealed value is masked immediately. → Opus ruling 3 (U3 accepted); AC 24-2.1; spec scenario "Refresh, stale or disconnect"; planned vitest `configData.useSecretReveal.remask*`.
B29. Given revealed values in the pod section and the user collapses "Config & env", then it counts as unmount for reveal state: all values re-mask and no value remains in the DOM; cached masked refs may be reused on re-expand. → Opus ruling 4; spec scenario "Section collapse"; planned vitest `configData.InspectorPodConfig.lazy`.
B30. Given a ConfigMap value, then a per-value `Copy` button copies it and announces `Copied` / `Copy failed`. ConfigMap values are not secret, so no reveal gate applies. → Opus ruling 15 (C4 closed); spec scenario "ConfigMap value copy"; planned vitest `configData.ConfigMapSection.copy`.
B31. Given the object panel's own ConfigMap/Secret read returns k8s 403 or 404 (`IpcError::K8s{code}`), then the data section shows "No permission to read <Kind>" or "<Kind> not found" and the rest of the panel renders; `kind:"notFound"` (cluster not connected) is NOT used for this. → `design.md` "Error mapping"; spec scenario "Panel-level forbidden or not found"; planned `wire_config_data.rs`, vitest `configData.errors.*`.
B32. Given a truncated ConfigMap env value in a pod row, then the row shows the cut value with a "truncated" badge (icon + text). → `ConfigEntry.truncated` / `RefValue::Value.truncated`; planned vitest `configData.InspectorPodConfig.env`.

## 4. Flows

Reveal (main):
1. User opens Secret object panel -> `resource_secret_keys` -> keys render masked with sizes.
2. User presses `Reveal` on key K -> row `revealing` -> `secret_reveal(clusterId, ref, K)` -> backend GETs the Secret, decodes only K, audits, returns `SecretReveal`.
3. `text` -> row `revealed` (value, `Hide`, `Copy`); timer 30 000 ms starts for that key.
4. Timer fires, user presses `Hide`, panel unmounts, target changes, Refresh, stale/disconnect, section collapse or tab change -> row back to `masked`, value dropped from hook state, and the key's generation is bumped so a response still in flight is discarded.

Alternatives: `binary`/`tooLarge` -> static label, no timer needed; error -> row `error` with static text and a retry by pressing `Reveal` again (counts toward audit/throttle); Reveal cannot be pressed again while `revealed` (the button is `Hide`); cluster disconnect mid-reveal -> row `error`, other rows unaffected (§7 `disconnected`).

Pod detail: expand "Config & env" -> one `resource_pod_config_refs` -> rows; `Refresh` -> re-fetch + re-mask all; collapse -> re-mask all (no value in DOM), re-expand -> cached masked refs; "Open in inspector" -> navigates (route change re-masks, B10).

Cancel/retry/reconnect: no long-running operations; no Ctrl+C semantics. Retry is a button press.

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| loading (object panel) | `resource_configmap_data` / `resource_secret_keys` in flight | skeleton in the data section (as CS-21 `object-body-loading`) | — |
| loading (pod section) | first expand | skeleton rows in the section | — |
| empty ConfigMap | 0 `data`, 0 `binaryData` | "No data keys in this ConfigMap." | — |
| empty Secret | 0 keys | "No data keys in this Secret." | — |
| empty pod refs | no env/envFrom/volume refs to ConfigMap/Secret | "This pod references no ConfigMaps or Secrets." | — |
| ok | data returned | key/value rows; masked rows | — |
| truncated | `truncated` true (value, list or refs) | "truncated" badge/notice | — |
| revealing | Reveal pressed | "Revealing…" text, button `aria-disabled` | — |
| revealed / binary / tooLarge | `SecretReveal` variant | value + Hide + Copy / "binary, N bytes" / "too large, N bytes" | — |
| row error: forbidden | 403 on one ref | "No permission to read <kind>" | in DTO (`Forbidden`), not `Err` |
| row error: not found | 404 object/key | "Not found" (`optional` ref: "optional, not found") | in DTO (`NotFound`) |
| panel error: forbidden / not found | k8s 403 / 404 reading the object itself | "No permission to read <Kind>" / "<Kind> not found" | `IpcError::K8s{code:403|404}` |
| reveal error: throttled | 31st reveal in a minute | "Too many reveals — wait a minute and try again" | `IpcError::K8s{code:429, reason:"RevealThrottled"}` |
| section error | `Err(IpcError)` from read command | per `ui-shell.md` §7 (`error:auth|config|k8s|notFound|invalid`, `disconnected`); Retry | `IpcError.kind` |
| stale / disconnected | §4.2 connection state | existing data kept dimmed with stale label (§7); revealed values are masked immediately; in-flight reveal responses are dropped | — |

## 6. Errors & messages

Exact UI strings (English). Server messages are never echoed (`design.md` threat model; `spec.md` "Non-fatal read errors").

| Case | String | Source |
|---|---|---|
| forbidden | `No permission to read <kind>` (`<kind>` = `ConfigMap` or `Secret`) | `tasks.md` OQ-24-4, `spec.md` |
| not found | `Not found` | OQ-24-4 |
| binary | `binary, N bytes` | `design.md`/`proposal.md` |
| too large | `too large, N bytes` | closed (ruling 6) |
| truncated value | `truncated` badge | `proposal.md` |
| reveal throttled | `Too many reveals — wait a minute and try again` (proposed copy) | ruling 6 |
| reveal failure invalid or transport | `Could not reveal this key.` | ruling 6 |
| panel-level 403 / 404 | `No permission to read <Kind>` / `<Kind> not found` | ruling 5 |
| optional ref not found | `optional, not found` | ruling 16 (C7) |
| section-level errors | `ui-shell.md` §7 templates keyed by `IpcError.kind` | §7 |

No error text contains a Secret/ConfigMap value, request body, or untrusted cluster message. The key name and object name may appear because they are not secret and are rendered as text.

## 7. Security & privacy notes

- Only `secret_reveal` returns a Secret value, one key per call; the list/ref DTOs have no value field (`SecretKeyInfo`, `RefValue::Masked`).
- Server-side base64 decode; non-UTF-8 -> `Binary{byteLen}`; > `SECRET_REVEAL_MAX_BYTES` (64 KiB) -> `TooLarge{byteLen}`.
- Audit record is value-free and hash-free; key NAME is recorded. Sink per OQ-24-8.
- ConfigMap values are untrusted text: sanitize + 64 KiB / 256 entries / 4 MiB caps; shown as-is, not key-name redacted (OQ-24-2). They may contain misplaced secrets; no extra warning is specified.
- Reveal state lives only in hook state; never in route, history, persisted store, command args, mock fixtures, `console`. Mock fixtures use obviously fake markers.
- UI renders all values as text only: no HTML, no auto-links.
- Agent/MCP: forbidden; no `clusterId` argument from agents (DECISIONS #34).
- Clipboard is not auto-cleared (OQ-24-10, deferred).

## 8. Out of scope

Reveal-all; editing Secret/ConfigMap values (YAML editor still rejects Secret, CS-09); any value to MCP/LLM; projected/CSI/downwardAPI volumes; Secret `stringData`; export/download; persisted reveal state; clipboard auto-clear; changes to `resource_object_view`, `resource_manifest_view`, `resource_describe_pod*`, `PodSpec` (FROZEN); `ipc-contract` edits beyond §6.3; a keybinding for reveal.

## 9. Spec conflicts / open questions

- **C1 No committed acceptance tests.** `tasks.md` defers red tests to slice kickoff, so "every acceptance test maps to a B-item" cannot be checked now. B-items map to `tasks.md` acceptance bullets (AC 24-n.m) and planned test files. Reviewer decides whether to approve on that basis; kickoff must add the real test names to this table.
- **C2 Reveal on binary keys (mockup follows the spec scenario).** `SecretKeyInfo.binary` is known in the list, yet `spec.md` scenario "Binary value" says the label appears after pressing Reveal. Unresolved: show Reveal (audited, label after press — as the spec scenario, assumed here) or show the label directly with no button. Mockup follows the spec scenario.
- **C3 (CLOSED, Opus 2026-11-17) Reveal error wording/kinds.** `design.md` says "static errors" and (OQ-24-11) "static `invalid`-style" for throttling, but fixes no `IpcError.kind` per reveal failure and no text for invalid/throttled/transport. Only `No permission to read Secret` and `Not found` are frozen. `too large, N bytes` is the designer's proposal.
- **C4 (CLOSED, approved) Copy for ConfigMap values.** Not specified (Copy is defined only for revealed Secret values). Text is selectable; a per-value Copy button is proposed in `ui-ux.md` but needs approval (`ui-quality-checklist.md` item 1).
- **C5 Pod section placement and file name.** `tasks.md` says the kickoff names the component file; `ui-shell.md` §23 says position in the inspector is ui-ux's call. `ui-ux.md` proposes `InspectorPodConfig.tsx` after "Pod spec"; unconfirmed.
- **C6 (ACCEPTED as assumed) 30 s timer scope.** `design.md`: "30 000 ms after each reveal". Per-key timer assumed. The same Secret revealed in two places (Secret panel and pod row) holds independent state, assumed.
- **C7 (ACCEPTED as assumed) `optional` with NotFound.** `EnvFromRef`/`VolumeRef` carry `optional`; `EnvRef` does not. How a missing object with `optional:true` is shown is unspecified; `ui-ux.md` shows "Not found" plus an `optional` chip.
- **C8 Evidence ID format.** Template says `EVD-<change-id>-N`; `design.md` uses `EVD-cs-24-N`. The design form is used.
