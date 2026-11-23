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
- `ui/src/lib/configData/useSecretReveal.ts`, `ui/src/lib/configData/types.ts` (kickoff stubs -> implement; extra new files only under `ui/src/lib/configData/`, excluding `*.test.*` and `configData.fixtures.ts`)
- `ui/src/components/inspector/object/ConfigMapSection.tsx`, `ui/src/components/inspector/object/SecretSection.tsx` (kickoff stubs -> implement; additive, the CS-21 chip sections stay)
- `ui/src/components/inspector/InspectorPodConfig.tsx` (the pod-detail "Config & env" component; kickoff stub -> implement)
- `ui/src/components/inspector/object/ObjectBody.tsx` (mount the sections gated by `configData`; only the ConfigMap/Secret cases) and `ui/src/components/inspector/InspectorView.tsx` (mount `InspectorPodConfig` after `inspector-podspec`, pass `refreshToken` bumped by `inspector-refresh`, `stale`, `onShowResource`)
- `ui/src/components/inspector/ObjectInspector.tsx` ONLY IF needed to pass the `configData` bundle / `stale` / `refreshToken` into `ObjectBody`; if an existing test breaks, stop and escalate (OQ-24-22)
- `ui/src/lib/api.ts` (stubs -> real wrappers + `isMockMode()` branches only), `ui/src/lib/mock/*.ts` (fake marker data only)
- READ-ONLY (kickoff red tests and fixtures): `ui/src/lib/configData/useSecretReveal.test.tsx`, `ui/src/lib/configData/configData.fixtures.ts`, `ui/src/lib/api.configData.test.ts`, `ui/src/components/inspector/object/SecretSection.test.tsx`, `ConfigMapSection.test.tsx`, `ObjectBody.configData.test.tsx`, `ui/src/components/inspector/InspectorPodConfig.test.tsx`, `InspectorView.podConfig.test.tsx`; plus all existing tests
- Check: `pnpm -C ui exec tsc --noEmit`, `pnpm -C ui vitest run configData SecretSection ConfigMapSection InspectorPodConfig podConfig`, `just ui-check`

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
- [x] No new unsafe / dependencies
- [ ] PR from template: AI disclosure + Zone + checklist + Evidence
- [ ] Evidence IDs match the plan
- [ ] `docs/agent/03-security.md` rule added (this commit); `ipc-contract.md` §6.3 updated
- [ ] New command ID `secret.reveal` registered (no default keybinding) and, for IPC, listed in ipc-contract

## Slice status

| Slice | Status |
|---|---|
| 24-0 | code done (command + k8x-kube helper + tests); Fable re-review #2 CHANGES fixed (M-3 R-24-0-j, L-8, NIT); awaiting Fable re-review #3 + green Linux CI (L-10); `secret.reveal` registry descriptor blocked (see notes) |
| 24-1 | code done; acceptance tests green (27 kube + 7 wire + 9 F1); BLOCKED at `just check`: clippy `-D warnings` dead_code in frozen test support (planner fix needed, see notes); awaiting blocking review |
| 24-2 | code done (6436816); 100/104 acceptance tests green, full ui suite 1894/1898 (tsc+eslint green); BLOCKED on 4 frozen tests: setup() helpers return the ORIGINAL spy while the override goes to the component, so the call-count assertions can never pass (planner fix needed, see "24-2 implementation notes"); `BASE_REF=3f40e76 just guard` OK |
| 24-3 | code done (red 043da99, green this commit); Kiri e2e 12/12 `it config_data` + 3/3 `it secret_reveal`; `just check` 1077/1077; `BASE_REF=00fd8c6 just guard` OK; EVD-3 committed; manual GUI evidence deferred (pre-demo, DECISIONS #32) |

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

## 24-0 implementation notes (Opus, 2026-11-17)

Done in this slice (pure parts, green):
- [x] Red tests `crates/k8x-core/tests/secret_reveal_leak.rs` (marker absent from DTO `Debug`, audit text, `IpcError`; binary/tooLarge; Secret-only target + key rule, no echo; outcome tokens; 30/min/window throttle; source guard on `tracing` fields in `secret_reveal.rs`).
- [x] `crates/k8x-core/src/redact.rs` (additive): `SECRET_REVEAL_MAX_BYTES` (64 KiB), `SECRET_REVEAL_THROTTLE_{LIMIT,WINDOW}` (30 / 60 s), `MAX_SECRET_KEY_LEN`, `is_valid_secret_key`, `RevealOutcome` (+ `Failed` for transport/auth/other, additive to the design list), `SecretAuditRecord` (adds `window` and `byte_len`; escaped + 253-char-bounded text fields; `Display` = one audit line), `RevealThrottle` (pure sliding window, injected `Instant`, prunes every expired bucket on each call).
- [x] `crates/k8x-app/src/secret_reveal.rs` (new): `SecretValue` (redacting `Debug`, `#[serde(transparent)]`, no `Display`/`Clone`), `SecretReveal` DTO, `classify_secret_bytes`, `validate_reveal_target`, process-wide limiter (`LazyLock<Mutex<RevealLimiter>>` — pure `RevealLimiter`/`SlotDecision` in `k8x_core::redact` since M-2; a poisoned lock is recovered with `PoisonError::into_inner`, L-5), `throttled_error` (`K8s{429,"RevealThrottled"}`), `audit_secret_reveal`.
- [x] `crates/k8x-app/src/lib.rs`: `pub mod secret_reveal;` only.

Decisions recorded:
- **Audit sink (OQ-24-8):** `tracing` target `k8x::audit`. `k8x-store` is not a dependency of k8x-app, so no store audit is wired. k8x-core has no `tracing` dependency, so `redact.rs` holds the pure record/formatter and the emitting call `audit_secret_reveal` lives in `crates/k8x-app/src/secret_reveal.rs` (deviation from the design signature location). Fields: window, cluster, namespace, name, key, outcome, byte_len; no value, no hash.
- **Base64 (OQ-24-9):** no base64 crate. The GET body is decoded with `k8s_openapi::ByteString` (`data: BTreeMap<String, ByteString>` in a narrow private wire struct without `Debug`), which yields decoded bytes; k8x-app and k8x-kube already depend on k8s-openapi. No new dependency.
- **Throttle reset:** no close-hook reset — `lifecycle.rs`/`state.rs` are outside the 24-0 files. A dead label's bucket expires within 60 s and is pruned on the next call from any window. `RevealThrottle::forget` exists for a later hook.
- **Text values** are returned unsanitized (exact bytes for Copy); the UI renders them as text only.

### 24-0 scope blocker — RESOLVED by architect rulings R-24-0-a..d

Rulings (architect, 2026-11-17 — each **provisional, maintainer ratifies per CS**):
- **R-24-0-a (provisional, maintainer ratifies per CS) — allowed files extended:** new `crates/k8x-kube/src/secret_reveal.rs`; the `pub mod secret_reveal;` line in `crates/k8x-kube/src/lib.rs`; new `crates/k8x-kube/tests/secret_reveal.rs` (may reuse `tests/support`); `crates/k8x-core/tests/window_f1_guard.rs` (additive `RESOLVED` entry + count in the comment); `ui/src/lib/bindings.ts` (generated); `ui/src/lib/commands/registry.ts` + `registry.secretReveal.test.ts`. `read_secret_key`: one `fetch_capped` GET, 10 s timeout, errors via `map_kube_error` (never `Status.message`), decode only `data[key]` via `ByteString`, `Ok(None)` for a missing key (⇒ not found), parse into a minimal private struct holding only `data: Option<BTreeMap<String, ByteString>>` without `Debug`, other entries dropped early.
- **R-24-0-b (provisional, maintainer ratifies per CS):** GET body cap 2 MiB (`SECRET_REVEAL_RESPONSE_MAX_BYTES`); the 64 KiB per-key `tooLarge` cap stays.
- **R-24-0-c (provisional, maintainer ratifies per CS):** throttle BEFORE validation — every attempt counts, including invalid ones; exactly one audit record per attempt; once a window is throttled, at most one `throttled` audit line per window per period carrying a count of suppressed ones (fallback "audit every throttled call" allowed if stated).
- **R-24-0-d (provisional, maintainer ratifies per CS):** the throttle does not reset when a window closes (buckets expire after 60 s and are pruned); a close-hook reset is a follow-up for CS-H2.

Done after the rulings:
- [x] `crates/k8x-kube/src/secret_reveal.rs`: `read_secret_key(conn, ns, name, key, timeout) -> Result<Option<SecretBytes>, K8xError>`; `SECRET_REVEAL_RESPONSE_MAX_BYTES` (2 MiB), `SECRET_REVEAL_TIMEOUT` (10 s); validation first (0 requests); over-cap ⇒ static `response too large`; unreadable body / bad base64 ⇒ static `invalid response`; hang ⇒ `timeout`. The value is returned in `SecretBytes` (redacting `Debug`, no `Display`/`Clone`) rather than a bare `Vec<u8>`.
- [x] `crates/k8x-kube/tests/secret_reveal.rs` (fake API, 9 tests): text, binary, > 64 KiB still read whole, missing key / missing `data` ⇒ `None`, 403/404 static without the server message, unreadable body + bad base64 never echoed, 2 MiB cap (≈1 MiB passes, over cap refused), invalid names/key ⇒ 0 requests, hanging server times out. Marker never in error `Debug`/`Display` or `SecretBytes` `Debug`.
- [x] `#[tauri::command] secret_reveal(window, state, cluster_id, target, key)` in `crates/k8x-app/src/secret_reveal.rs` — separate args as in design.md / OQ-24-6 (not a request struct), matching the other resource commands. Order: throttle → validation (clusterId, Secret-only target, key rule) → `window::resolve_cluster` (only the resolved id after) → connection lookup (never auto-connect) → `read_secret_key` → `classify_secret_bytes` → `window_is_bound` re-check (value dropped if the window was rebound) → one audit record.
- [x] R-24-0-c choice: the **gate** (not the fallback). `ThrottleAuditGate` (pure, `redact.rs`) emits one `throttled` audit line per window per 60 s with `suppressed = N` (refusals since the previous throttled line). The count is never dropped: if the window is allowed again, the pending count rides on that attempt's own audit record (`suppressed = N`, still one record per attempt); if the window goes silent (e.g. closed), the entry is pruned after 2 periods and one summary line (window label + `suppressed`, no target) is written. Pure tests: `throttle_audit_gate_*` in `redact.rs`. Throttle + gate share one process-wide lock (`RevealLimiter`); a poisoned lock is recovered (L-5, supersedes the earlier fail-closed note). Throttled attempts do not extend the sliding window (existing test `throttled_attempts_do_not_extend_the_window`); they are counted by the gate instead.
- [x] Audit field allowlist in `secret_reveal_leak.rs` gained `suppressed` (additive, R-24-0-c count; not a value-bearing field).
- [x] Source guard `command_audits_every_attempt_through_a_single_exit` (additive in `secret_reveal_leak.rs`): the command has one early return (throttled, audited before it), every `?` is inside the one audited `async` block, the final audit precedes `result`, throttle precedes validation. Resolve-before-lookup is pinned by the F1 guard.
- Acceptance line "every call (success, failure or throttled) writes one value-free audit record" is refined by R-24-0-c: throttled calls inside a period are counted (`suppressed`) instead of written one by one.
- [x] Registration in `crates/k8x-app/src/lib.rs`; `"secret_reveal"` in `RESOLVED` of `window_f1_guard.rs` (23 → 24 names) — the F1 guard checks `WebviewWindow` in the signature and `resolve_cluster(` before any lookup in the command body.
- [x] `just gen-types`: `commands.secretReveal(clusterId, target, key)`, `SecretReveal`, `SecretValue` added to `bindings.ts` (content-only diff, LF).

### 24-0 Fable review (VERDICT CHANGES) — rulings R-24-0-f..h

- **R-24-0-f (H-1) — durable audit sink, no new deps:** direct append (not via `tracing`), one value-free JSON line per record into owner-only `audit/secret-reveal.jsonl` in the app data dir; size cap with rotation to `.1`; fail closed (audit append fails ⇒ static `IpcError`, no value; audit the failure if possible). Pure part in k8x-core reusing `SecretAuditRecord`; the `tracing` event may stay as a secondary signal.
  - [x] Pure part: `SecretAuditRecord::json_line(unix_ms, suppressed)` (keys ts, event, window, cluster, namespace, name, key, outcome, byteLen, suppressed; strings via the bounded/escaped `fields()`), `SECRET_AUDIT_MAX_BYTES` (4 MiB), `secret_audit_needs_rotation(current_len, line_len)`; unit tests in `redact.rs`.
  - [x] ~~BLOCKED — decision needed~~ (resolved by R-24-0-i below): file IO in `crates/k8x-app/src/audit_sink.rs` + fail-closed wiring + temp-dir test. The owner-only helpers (`make_dir` 0o700, `open_new` create_new 0o600, `open_read`, `is_link_like`, `other_writable`, `same_file`) are private fns in `crates/k8x-config/src/settings.rs` (Zone A), not reachable from k8x-app; only `settings_dir(&SettingsDirEnv)` is public. Per the ruling no parallel permission implementation was written. Options: expose the helpers from k8x-config (Zone A change) or authorize an implementation in `audit_sink.rs`.
- **R-24-0-i (provisional, maintainer ratifies per CS) — H-1 option (a), allowed files extended:** Zone A additive change in `crates/k8x-config/src/settings.rs` (no existing behaviour changed); new `crates/k8x-config/tests/audit_file.rs`; new `crates/k8x-app/src/audit_sink.rs` + its `pub mod` line in `crates/k8x-app/src/lib.rs`; fail-closed wiring in `crates/k8x-app/src/secret_reveal.rs`.
  - [x] `settings.rs` (additive, reuses the private `make_dir` / `is_link_like` / `other_writable` / `same_file` / `io_err`): `AUDIT_DIR_NAME`; `audit_dir(env)` = Windows `%LOCALAPPDATA%\k8x\audit` (sibling of `config`), elsewhere `<settings_dir>/audit` (inherits every `settings_dir` refusal); `ensure_owner_only_dir(path)` (create 0700 on Unix, then require a real dir, not link-like, not other-writable); `open_owner_only_append(path)` (pre-check existing path, `append+create` 0600 on Unix, `FILE_FLAG_OPEN_REPARSE_POINT` on Windows, re-check handle + path: regular file, not link-like, not other-writable, same file); `append_line_rotating(dir, file_name, line, max_bytes)` (single-line only, rotate a non-empty file past the cap to `.1` replacing the older `.1`, one `write_all` + `sync_data`). Errors are static (`Io{path, what}` / `NotWritable` / `Unsupported`), never the line.
  - [x] k8x-core: `SECRET_AUDIT_FILE_NAME` (`secret-reveal.jsonl`); the earlier `secret_audit_needs_rotation` helper (+ its unit test, both added in eff021c, never on main) was removed — rotation policy now lives only in `append_line_rotating`.
  - [x] `crates/k8x-app/src/audit_sink.rs`: `append_secret_audit(rec, suppressed) -> bool` — `json_line` with unix ms, process-wide `Mutex<()>` (poison recovered) around `audit_dir` + `append_line_rotating(…, SECRET_AUDIT_MAX_BYTES)`; failure ⇒ static field-free `tracing::warn!` on `k8x::audit` (no path, no record).
  - [x] Fail closed: `audit_secret_reveal` returns `true` only when the durable line was written (the `tracing` event stays as a secondary signal); the command does `if !durable { result = result.and(Err(audit_unavailable_error())); }` — a revealed value is dropped and a static `IpcError::Config{path:"audit"}` returned; error results keep their own error. Throttled refusals and prune summaries carry no value, so a failed write changes nothing there.
  - [x] Tests: `crates/k8x-config/tests/audit_file.rs` — audit dir location + refusals, one JSON line per attempt with the marker absent, rotation to `.1` keeping one generation, oversized single line, multi-line refused, dir/file type confusion refused; Unix only: 0700/0600 (also after rotation), other-writable file/dir refused, symlinked dir/file refused with the target untouched (no Windows symlinks/junctions are created). Additive source guard `command_fails_closed_when_the_durable_audit_is_not_written` in `secret_reveal_leak.rs`.
  - Residual (documented on `open_owner_only_append`): on Unix a symlink planted between the pre-check and the open is detected only after the open (no `O_NOFOLLOW` without libc constants); the directory is owner-only.
  - [x] 03-security signature aligned to `secret_reveal(clusterId, ResourceRef, key)` (Tauri-injected `window` not passed over IPC); status sentence = "durable owner-only JSONL file sink".
- **R-24-0-g (L-4):** the throttle stays per window. Aggregate ceiling = 16 windows × 30/min; a process-wide ceiling is a CS-H2 option.
- **R-24-0-h (carry-forward to 24-2):** render Text values as plain text only — no HTML; control and bidi characters shown safely.
- [x] M-1: `docs/agent/03-security.md` CS-24 bullet rewritten (sink rule + status, throttle 30/window/min before validation, Secret-only target, binding = `resolve_cluster` + `window_is_bound` + connection identity, MCP/ACP deny-by-default carry-forward to CS-19/20); same sink wording in `docs/vi/design/ipc-contract.md` §6.3.
- [x] M-2: `RevealLimiter`/`SlotDecision` moved to `k8x_core::redact` (pure `take(label, now) -> (decision, flushed)`); `outcome_of_error` is `pub`; additive tests in `secret_reveal_leak.rs`: `limiter_throttles_audits_once_then_reports_pending_on_next_allow`, `limiter_flushes_an_idle_labels_count_exactly_once`, `outcome_of_error_maps_the_taxonomy`.
- [x] L-2: after the GET the command re-locks `connections` and requires `Arc::ptr_eq(current, &conn) && window_is_bound` (port_forward pattern).
- [x] L-5: poisoned limiter lock recovered with `PoisonError::into_inner`.
- [x] L-6: the audit `cluster` stays empty until `resolve_cluster` succeeds (throttled records and pre-resolve failures carry `cluster: ""`).
- [x] NIT: `validate_reveal_target` maps name/namespace validation errors to a static message (input never quoted).
- Deferred to CS-H2: **L-1** selective decode with `IgnoredAny` + zeroize of the value buffers; **L-3** flush the pending suppressed count on window close and at shutdown (and reword the comment).

### 24-0 Fable re-review #2 (VERDICT CHANGES) — ruling R-24-0-j

- **R-24-0-j (provisional, maintainer ratifies per CS) — M-3 audit line inflation:** placeholder, not a length cap. `SecretAuditRecord::fields()` (pure, `k8x_core::redact`) keeps the renderer-controlled fields verbatim only when they have a revealable shape — namespace: DNS-1123 label charset `[a-z0-9-]`, 1..=63; name: DNS-1123 subdomain charset `[a-z0-9.-]`, 1..=253; key: `is_valid_secret_key` — empty stays empty, anything else is the fixed `AUDIT_INVALID_FIELD` `"<invalid>"`. It applies to every outcome, not only `invalid`/`throttled`: targets that passed validation always have these shapes, so successful records are unchanged and the bound is structural (enforced in core, testable without the command). A name that passes `ResourceRef::validate` but is not DNS-1123 (cannot exist as a Secret) is recorded as `<invalid>`. `window` (app-assigned `main`/`cw-N`) and `cluster` (empty, or the resolved binding id = the user's own context name) keep the escaped 253-char path — not renderer input.
  - [x] Code: `crates/k8x-core/src/redact.rs`; tests (additive) in `crates/k8x-core/tests/secret_reveal_leak.rs`: `hostile_target_fields_cannot_inflate_the_audit_json_line` (invalid + throttled, 2,000 × non-ASCII/ESC/bidi/quote/backslash/newline, and over-long value-shaped fields ⇒ `json_line` ≤ 256 bytes, measured 218 with `u64::MAX` numbers) and `largest_valid_audit_json_line_is_bounded` (namespace 63, name 253, key 253, cluster 253 ASCII, widest numbers ⇒ ≤ 1,020 bytes, measured exactly 1,020; same with a 253 × U+10FFFF context name — the user's own, not renderer-chosen — ⇒ ≤ 3,550 bytes, measured exactly 3,550, 11 bytes per escaped char).
  - [x] Accepted residual (documented in `docs/agent/03-security.md` CS-24 bullet and `docs/vi/design/ipc-contract.md` §6.3): two generations of `SECRET_AUDIT_MAX_BYTES` = 4 MiB. A record written just before a rotation is evicted after 4 MiB of later writes, one at the start of a fresh file after 8 MiB, so the guaranteed retention is 4 MiB of later writes (the review formula's 2 × 4 MiB is the best case). Maximal line = 1,021 bytes with newline; per window 30 allowed + 1 throttled line per minute = 31,651 B/min ⇒ 4,194,304 / 31,651 ≈ 132 min (≈ 2 h 12 min) guaranteed, ≈ 265 min (≈ 4 h 25 min) best case. With the R-24-0-g aggregate of 16 concurrent windows: 506,416 B/min ⇒ ≈ 8.3 min guaranteed, ≈ 16.6 min best case. Worst case (non-ASCII 253-char context name, 3,551 bytes with newline): 110,081 B/min per window ⇒ ≈ 38 min guaranteed, ≈ 76 min best case; 16 windows ⇒ ≈ 2.4 / 4.8 min. The 16 is a concurrency cap only: `cw-N` labels are never reused (`next_number` grows), so each new window gets a fresh throttle bucket (a closed window's bucket lives ≤ 60 s, R-24-0-d); a renderer that opens and closes windows in a loop is bounded only by its window churn rate — part of this accepted residual until the process-wide ceiling lands. Before the fix one invalid line could reach ~8.4 KB. Follow-ups for CS-H2: a process-wide reveal ceiling (already an R-24-0-g option; closes the churn path) and/or a larger or off-host audit.
- [x] **L-8:** `append_line_rotating` refuses a `file_name` that is not exactly one `Component::Normal` equal to the input (`../x`, `a/b`, `x/`, `.`, `..`, empty, absolute/prefixed; `a\b` on Windows) with a static `ConfigError::Unsupported`, before any file system access. Test `file_names_that_are_not_one_plain_component_are_refused` in `crates/k8x-config/tests/audit_file.rs` (nothing created; plain name still appends).
- [x] **NIT:** `audit_secret_reveal` emits the `k8x::audit` tracing line only after a durable write; on failure the sink's static field-free warning is the only signal (no `outcome=revealed` line for a withheld value).
- Integrity-ack: none needed — no existing test was changed; `audit_record_without_length_and_hostile_fields_is_escaped_and_bounded` still passes unmodified (it pins the escaped `cluster` text, which keeps the escape path; its bound/printable checks hold for `<invalid>`).
- Deferred to CS-H2:
  - **L-7:** the Unix "owner-only" check refuses only other-writable (`0o002`); require no group/other bits (`0o077`) or reword "owner-only".
  - **L-9:** a rotation race between two k8x processes (the sink mutex is per process) can lose a generation.
  - **L-11:** Windows audit file-name allowlist (`[A-Za-z0-9._-]`, no leading/trailing dot, no reserved device stems such as `CON`/`NUL`/`COM1`).
  - **L-13:** Windows-specific refusal tests for those names.
### 24-0 Fable re-review #3 — VERDICT APPROVE

- [x] **L-12:** the 256-byte bound is stated for a line whose target fields are malformed (not "invalid/throttled": a throttled line with valid-shaped fields can be larger) in `docs/agent/03-security.md` and `docs/vi/design/ipc-contract.md`.
- L-11, L-13 deferred to CS-H2 (above).
- Merge precondition (NOT deferred): **L-10** — a green Linux CI run (it executes the Unix-only owner-only/symlink tests in `audit_file.rs`, which do not run on Windows) is required before CS-24 merges.

Blocked — needs planner (frozen tests):
- [ ] `secret.reveal` registry descriptor (`agentAllowed:false`). `ui/src/lib/commands/registry.test.ts` asserts every id matches `/^(workbench|view|resource|table)\./`, and `newWindow.test.ts` / `registry.goto.test.ts` / `registry.sidebar.test.ts` pin the command count (29, `newWindow` last). Adding `secret.reveal` breaks those acceptance tests. Options for the planner: rename the id into an allowed domain (e.g. `resource.revealSecretKey`) or update the frozen tests in a planner-owned commit. Not added in 24-0; the IPC command itself has no MCP/agent exposure either way.

## 24-1 kickoff (planner, [red] — Zone B)

Red tests (all fail now: `k8x_kube::config_data` does not exist, so the three new test targets do not compile; the extended F1 guard fails on the missing commands). No stubs were added, same as the 24-0 kickoff.

| File | Pins |
|---|---|
| `crates/k8x-kube/tests/config_data.rs` | `get_configmap_data` / `get_secret_keys` on the fake API: sanitized values, 64 KiB per-value cap + flag, `binaryData` key + size only, no key-name redaction, 256-entry cap, 4 MiB body cap (`reason == "response too large"`), 403/404 -> `K8xError::K8s{Forbidden|NotFound}` static, invalid names -> 0 requests, timeout; Secret: names + decoded sizes + `binary` only, marker and its base64 absent from DTO JSON / `Debug` / errors |
| `crates/k8x-kube/tests/config_data_pod_refs.rs` | `get_pod_config_refs`: configMapKeyRef resolved, every secretKeyRef `Masked`, envFrom / volume key lists, 403/404 as row variants (not `Err`), dedupe (one GET per object), 16-object cap, 128/64/64 caps, untrusted ref names never reach a path, pod 403/404 = `Err`, invalid ns/pod -> 0 requests, budget |
| `crates/k8x-core/tests/wire_config_data.rs` | DTO `specta::Type` + exact serde shape (exhaustive literals: a value field on `SecretKeyInfo` / `RefValue::Masked` does not compile), k8s 403/404 serialize as `kind:"k8s"` never `"notFound"`, source guards for `crates/k8x-app/src/config_data.rs` (3 commands take `WebviewWindow`, `resolve_cluster(` before any lookup, shared `IpcError::from` mapping, no `IpcError::NotFound`, registered in `lib.rs`) and no `tracing`/`println`/`unwrap`/`expect`/`unsafe`/`secret_reveal`/`is_sensitive_key` in either `config_data.rs` |

Path change: the wire test lives at `crates/k8x-core/tests/wire_config_data.rs`, not `crates/k8x-app/tests/wire_config_data.rs` (`k8x-app` has `autotests = false`; every existing `wire_*` test is in `k8x-core/tests`). The "Verification" line `cargo nextest run -p k8x-app wire_config_data` is replaced by `cargo nextest run -p k8x-core wire_config_data`.

Commands (set `CARGO_BUILD_JOBS=2`):
- `cargo nextest run -p k8x-kube config_data` (both kube targets)
- `cargo nextest run -p k8x-core wire_config_data`
- `cargo nextest run -p k8x-core window_f1_guard`
- then `just gen-types`, `just check`, `just guard`

Frozen signatures the tests compile against (`crates/k8x-kube/src/config_data.rs`; DTOs exactly as design.md "24-1", plus `Serialize`, `specta::Type`, `Debug`; enums `#[serde(tag = "type", rename_all = "camelCase")]` with camelCase variant fields; `ConfigKind` camelCase `configMap` / `secret`):

```rust
pub async fn get_configmap_data(conn: &ClusterConnection, ns: &str, name: &str, timeout: Duration) -> Result<ConfigMapData, K8xError>;
pub async fn get_secret_keys(conn: &ClusterConnection, ns: &str, name: &str, timeout: Duration) -> Result<SecretKeys, K8xError>;
pub async fn get_pod_config_refs(conn: &ClusterConnection, ns: &str, pod: &str, timeout: Duration) -> Result<PodConfigRefs, K8xError>;
```
App commands (`crates/k8x-app/src/config_data.rs`): `resource_configmap_data`, `resource_secret_keys` (`window: WebviewWindow, state, cluster_id, namespace, name`), `resource_pod_config_refs` (`..., cluster_id, namespace, pod`) — same prologue as `resource_object_view` (validate -> `resolve_cluster` -> `connected` -> domain call -> `map_err(IpcError::from)`).

Implementer file allowlist (24-1; nothing else):
- `crates/k8x-kube/src/config_data.rs` (new), `crates/k8x-kube/src/lib.rs` (only `pub mod config_data;`)
- `crates/k8x-app/src/config_data.rs` (new), `crates/k8x-app/src/lib.rs` (only `pub mod config_data;` + 3 entries in `collect_commands!`)
- `ui/src/lib/bindings.ts` via `just gen-types` only
- READ-ONLY: every test file above, `window_f1_guard.rs`, `object_view.rs`, `manifest.rs`, `describe.rs`, `pod_spec.rs`, all `secret_reveal*` code. Reuse (do not edit) `fetch_capped`, `map_kube_error`, `sanitize`, `ResourceRef` validators.

Edited pre-existing tests (integrity-ack list): `crates/k8x-core/tests/window_f1_guard.rs` only — additive: `RESOLVED` gains `resource_configmap_data`, `resource_secret_keys`, `resource_pod_config_refs` (24 -> 27 names, comment updated). No assertion weakened; it is red until the commands exist (`f1_command_inventory_is_exact`, `f1_resolved_commands_take_window_and_resolve_before_any_lookup`). Without this edit the guard would turn red the moment the implementer adds the commands, and the implementer may not touch it.

Interface-defining slice: 24-1 fixes the DTOs and command shapes that 24-2 (UI, `bindings.ts`, mocks) builds on. BLOCKING review before 24-2 starts: Opus review of the frozen interface and the OQs below, plus `security-reviewer` on the Secret path (no value leaves `k8x-kube`; static 403/404; ref-name validation). No 24-2 kickoff before both return APPROVE.

### New open questions (24-1, planner proposals, provisional)

- **OQ-24-12 ConfigMap sanitize and line breaks.** `sanitize_display` flattens `\n`/`\t` to a space, which would destroy multi-line values (nginx.conf, YAML) that the UI shows in a wrapped `<pre>` (design.md). The tests pin only that every other control / bidi / zero-width / tag char is neutralized (ESC -> U+FFFD) and allow either behaviour for `\n`/`\t`. Recommended: keep `\n` and `\t`, neutralize everything else with `neutralize_char` (new small helper inside `config_data.rs`; no edit of `sanitize.rs`); cap on chars as `sanitize_capped`.
- **OQ-24-13 Function signature vs design.md.** design.md writes `client: &Client` and no timeout; every existing domain fn takes `&ClusterConnection` + `Duration` (and `fetch_capped` needs the connection client). Tests use `(conn: &ClusterConnection, ns, name, timeout)`. Recommended: adopt this (consistent with `read_secret_key` / `view_object`); `resource_pod_config_refs` passes 15 s as the total budget, per-GET 10 s inside.
- **OQ-24-14 Missing key behind a ref.** A `configMapKeyRef` / `secretKeyRef` whose object exists but lacks the key, and a ref whose name fails validation (never sent), render as `RefValue::NotFound`. Recommended: as tested (the design only names 404 of the object).
- **OQ-24-15 Ordering and rows past the caps.** `entries`, `binary`, `keys` and envFrom/volume key lists are sorted by key ascending (deterministic for the UI and tests). Rows beyond the 16-distinct-object cap stay listed but unresolved: the frozen enums have no "skipped" variant, so they use `NotFound` and `PodConfigRefs.truncated == true`; the test pins `truncated` and exactly 16 resolved envFrom rows, plus 17 GETs in total. Recommended: as tested (document the choice in code); a dedicated `Skipped` variant would need a design change and is not proposed.
- **OQ-24-16 Budget semantics.** The timeout argument is the total budget for `get_pod_config_refs`; on expiry either `Err(K8s timeout)` or already-resolved rows (never a value, never a hang) is accepted. Recommended: `Err` with the static `timeout` error, like other composite reads.
- **OQ-24-17 `secret_type` and `stringData`.** `secretType` is the `type` field verbatim (sanitized, <= 253 chars); `stringData` is never decoded. Recommended: as tested.
- **OQ-24-18 `resource_secret_keys` base64 decode.** Decoded length is computed without retaining decoded bytes where the decoder allows; the invalid base64 case returns the static `invalid response` error (as `read_secret_key`). No new dependency (`k8s_openapi::ByteString` is already used by 24-0).

### 24-1 kickoff rulings (architect, provisional, 2026-11-18 — re-checked at the blocking 24-1 review)
- OQ-24-12 ACCEPT: keep `\n` and `\t` in ConfigMap values via a local helper in `config_data.rs`; every other control / bidi / zero-width / tag character is still neutralized. Security-reviewer confirms the helper at the 24-1 review (the UI must render values as text in a `<pre>`, never as HTML).
- OQ-24-13 ACCEPT: `(conn: &ClusterConnection, ns, name, timeout: Duration)` as tested. `design.md` wording is not edited now (that would void G1); the contract is the tests. Reconcile the doc at G2.
- OQ-24-14 ACCEPT as tested (`RefValue::NotFound`; invalid ref names are never sent).
- OQ-24-15 ACCEPT as tested (sorted by key; rows past the 16-object cap are `NotFound` + `truncated == true`). 24-2 must show the truncated notice so `NotFound` is not read as "object missing".
- OQ-24-16 ACCEPT the recommended option: `Err` with the static `timeout` error.
- OQ-24-17, OQ-24-18 ACCEPT as tested. No new dependency.
- Wire test location `crates/k8x-core/tests/wire_config_data.rs` ACCEPT (`k8x-app` has `autotests = false`).
- Integrity-ack (batched, maintainer): `crates/k8x-core/tests/window_f1_guard.rs` `RESOLVED` 24 -> 27 names (additive).

## 24-1 implementation notes (implementer, 2026-11-18)

Done (allowlist only: `crates/k8x-kube/src/config_data.rs` + `pub mod` line,
`crates/k8x-app/src/config_data.rs` + `pub mod` + 3 `collect_commands!` entries,
`ui/src/lib/bindings.ts` via `just gen-types`):

- [x] `k8x_kube::config_data`: frozen DTOs (`Serialize` + `specta::Type` + `Debug`,
      camelCase, enums tagged `type` with `rename_all_fields = "camelCase"`);
      `get_configmap_data` / `get_secret_keys` / `get_pod_config_refs` with the
      frozen `(conn, ns, name, timeout)` signatures (OQ-24-13).
- [x] OQ-24-12: local `value_char` / `sanitize_value_capped` in `config_data.rs`
      keep `\n`/`\t`, neutralize every other control/bidi/zero-width/tag char via
      the shared `neutralize_char`; char cap 64 KiB with the `sanitize_capped`
      cut shape (prefix + `…`). No edit of `sanitize.rs`.
- [x] OQ-24-14/15: invalid ref names/keys -> `NotFound` rows, never sent, no
      object slot consumed; rows sorted by key; past the 16-object cap rows stay
      listed as `NotFound` + `truncated == true` (documented in code).
- [x] OQ-24-16: `timeout` is the total budget of `get_pod_config_refs`; expiry ->
      static `timeout` error; per-GET bound `min(10 s, budget)`.
- [x] OQ-24-17/18: `secretType` sanitized ≤ 253 chars (`Opaque` when absent);
      `stringData` never decoded (absent from the narrow wire struct); decoded
      bytes reduced to (length, UTF-8 validity) and dropped at once; invalid
      base64 -> static `invalid response` (`k8s_openapi::ByteString`, no new dep).
- [x] Validation errors mapped to a STATIC message (`validate_static`): the
      shared `ResourceRef::validate` echoes an escaped preview, and the red tests
      pin that a marker embedded in an invalid name never appears in the error
      (same shape as the 24-0 NIT ruling). Zero requests either way.
- [x] Object GET failures inside pod refs: 403/401 -> `Forbidden` row, every
      other failure -> `NotFound` row (frozen enums have no transport variant;
      OQ-24-15 precedent; documented in code). The pod GET itself failing is `Err`.
- [x] App commands: `resource_object_view` prologue (validate `clusterId` ->
      `resolve_cluster` -> `connected` -> domain -> `map_err(IpcError::from)`);
      403/404 cross IPC as `kind:"k8s"`; no `IpcError::NotFound` in command bodies.
- [x] Tests green: `cargo nextest run -p k8x-kube -E 'binary(config_data) or
      binary(config_data_pod_refs)'` 27/27; `-p k8x-core -E 'binary(wire_config_data)
      or binary(window_f1_guard)'` 16/16. (The kickoff's plain `config_data`
      filter matches TEST names, not binaries — 0 tests run; use `-E binary(...)`.)
- [x] `just gen-types`: +129 lines, content-only (3 commands + 12 DTO types).
- [x] `BASE_REF=729351b just guard`: zone-guard + test-integrity OK (re-run after
      the implementation commit).

### 24-1 BLOCKER — clippy dead_code in frozen test support (needs planner)

`just check` fails at `cargo clippy --workspace --all-targets -- -D warnings`:

```
error: function `raw_reply` is never used  --> crates/k8x-kube/tests/support/mod.rs:39:8
error: function `e2e` is never used        --> crates/k8x-kube/tests/support/mod.rs:194:8
error: could not compile `k8x-kube` (test "config_data_pod_refs") due to 2 previous errors
```

(`e2e` also unused in the `config_data` binary.) Cause: the two new frozen test
binaries are the only ones in the crate that do not call `support::e2e` /
`support::raw_reply`; every pre-existing binary uses them, so main is clean.
The fix lives in `crates/k8x-kube/tests/support/mod.rs` (e.g. one
`#![allow(dead_code)]` — shared test infrastructure, each binary uses a subset)
or in the frozen tests themselves; BOTH are outside the 24-1 implementer
allowlist ("nothing else", tests READ-ONLY). Not worked around (rule 7).
Everything else in `just check` passes up to that point; acceptance tests are
green. Planner: extend the allowlist or fix the support module, then re-run
`just check`. Evidence: `evidence/EVD-cs-24-config-secret-data-1.txt`.

## 24-2 kickoff (planner, [red] — Zone C)

Red tests (all new, READ-ONLY for the worker): `useSecretReveal.test.tsx` (17), `SecretSection.test.tsx` (35), `ConfigMapSection.test.tsx` (14), `InspectorPodConfig.test.tsx` (25), `ObjectBody.configData.test.tsx` (6), `InspectorView.podConfig.test.tsx` (3), `api.configData.test.ts` (4). Stubs (components return null, hook throws, api wrappers reject `invalid`) keep `tsc` green; tests fail by behaviour. The DOM contract (test ids, texts) is in each test file header. Guard tests that already pass (no `configData` prop renders nothing; mock wrappers without the demo flag reject) must stay green.

### 24-2 kickoff rulings (architect, provisional, 2026-11-18)
- **OQ-24-19 Hook.** `useSecretReveal(target, {clusterId, revealSecret})` -> `{state, reveal(key), mask(key), maskAll()}`; per-key status `masked|revealing|revealed|error`; each reveal has its own 30 000 ms timer; a per-key generation counter, bumped by every mask event (mask, maskAll, target change, unmount), drops older responses. Binary / tooLarge outcomes are never `revealed` and carry no value (row shows a static label).
- **OQ-24-20 Refresh / stale / disconnect (U3/B28).** Sections take `refreshToken?: number` and `stale?: boolean`; a token change or `stale === true` masks at once (and reloads for the object sections; the pod section only re-masks on a token change). Disconnect is expressed as `stale`. Each section also has its own Refresh button (`secret-refresh`, `configmap-refresh`, `pod-config-refresh`). `InspectorView` bumps the pod token on `inspector-refresh`.
- **OQ-24-21 Pod section.** Collapsed by default; first expand fetches once (0 calls before); collapse re-masks but keeps the fetched refs; Refresh refetches. Reveal target is `{group:"",version:"v1",resource:"secrets",namespace:<pod ns>,name:EnvRef.object}` with key `EnvRef.key`. "Open in inspector" calls `onShowResource({gvr:"v1/configmaps"|"v1/secrets", namespace:<pod ns>, select:<object>})` and is absent without the callback. optional+notFound reads "optional, not found". `truncated` shows a notice so NotFound past the 16-object cap is not read as "missing" (OQ-24-15).
- **OQ-24-22 ObjectBody.** The data sections are additive and gated by the optional `configData: ConfigDataLoaders` bundle (+ `stale`, `refreshToken`); the CS-21 chip sections and their tests are untouched; the data section sits before `object-body-json`. Wiring in `ObjectInspector` only if necessary; if existing tests break, escalate.
- **OQ-24-23 InspectorView.** Extra optional props `loadPodConfigRefs`, `revealSecret`, `onShowResource`; defaults call the api wrappers.
- **OQ-24-24 api / mock.** Wrappers delegate to `commands.*` (IpcError rejected as-is). Browser mock without `VITE_K8X_DEMO=1` rejects `{kind:"invalid"}`; with the flag it serves demo data from the `v1/configmaps` / `v1/secrets` demo rows; Secret keys never include values; `secretReveal` returns a fake `K8X-FAKE-MARKER-*` text.
- **OQ-24-25 Copy and errors.** ConfigMap per-value Copy needs no reveal; Secret Copy is `aria-disabled` (not `disabled`) with a described hint until revealed and copies exactly the revealed text; there is no reveal-all control. All error copy is static (403 "No permission to read Secret", 404 "Not found", reason `RevealThrottled` -> "Too many reveals — wait a minute and try again", anything else "Could not reveal this key."); server text is never echoed. Values render as text nodes only (`<pre>` for ConfigMap), never HTML or links (R-24-0-h).

## 24-2 implementation notes (worker, 2026-11-19 — Zone C, commit 6436816)

Done (all inside the 24-2 allowlist; frozen tests/fixtures untouched):
- [x] `useSecretReveal.ts`: epoch + per-key generation guard (mask / maskAll / target
      change / unmount bump; a reveal AFTER a mask event is a new generation and goes
      through; a second press under the same generation is ignored), per-key 30 000 ms
      re-mask timer, binary/tooLarge => static label (status `error` + `outcome` +
      `byteLen`, never a value), static error copy. Mount-time mask bumps are skipped
      (state is empty on mount) so a passive-effect flush landing after the first click
      cannot discard a reveal started before it — a real race observed under parallel
      load; all 17 hook tests + all discard tests stay green.
- [x] `errors.ts` (new under `configData/`): static row/panel/ref copy per OQ-24-25 and
      design-gate rulings 5/6; server text never kept.
- [x] `SecretSection.tsx` / `ConfigMapSection.tsx`: full DOM contract; values as React
      text nodes only (`<pre>` for ConfigMap, multi-line preserved); Secret Copy
      `aria-disabled` + `aria-describedby` hint until revealed; no reveal-all; ONE
      persistent row `secret-status` node (updates in place — required so the frozen
      error tests read the updated notice, and better a11y); section-level polite live
      region (clear-then-set re-announce); retarget renders loading immediately;
      Refresh/refreshToken/stale re-mask per OQ-24-20. Shared `SecretValueRow` exported
      for the pod env rows (no new component files outside the allowlist).
- [x] `InspectorPodConfig.tsx`: lazy first-expand fetch (0 calls before), collapse =
      unmount re-mask, re-expand reuses cached masked refs (no refetch), Refresh
      refetches + re-masks, refreshToken/stale re-mask only; reveal target per ruling 13;
      ONE `pod-open-<kind>-<object>` per distinct (kind,object); "optional, not found";
      truncated notice (OQ-24-15).
- [x] `ObjectBody.tsx` (sections gated by `configData` + kind, before `object-body-json`,
      CS-21 chips untouched), `ObjectInspector.tsx` (module-level `CONFIG_DATA_LOADERS`
      in the ObjectBody branch only — existing tests stay green), `InspectorView.tsx`
      (pod section after `inspector-podspec`, api defaults, `refreshToken=loadTick`).
- [x] `api.ts`: the four stubs -> real wrappers (Tauri `unwrap(commands.*)`, IpcError
      as-is; mock `VITE_K8X_DEMO` exactly "1"/"true" else `{kind:"invalid"}`;
      `secretReveal` mirrors the real Secret-only target validation and maps a missing
      key of a known demo Secret to the same static-hint 404 as `key_not_found()`).
- [x] `mock/demoConfigData.ts` (new): fake deterministic demo data; Secret key lists
      carry names + fake sizes only; values ONLY via `demoSecretReveal`
      (`K8X-FAKE-MARKER-<name>-<key>`); generic fallback for unknown names/pods
      (documented mock convenience — the real commands 404 there).
- [x] Checks: `pnpm -C ui exec tsc --noEmit` green; `pnpm -C ui lint` green;
      targeted vitest 100/104; `just ui-check` full suite 1894/1898 (the only 4 failures
      are the frozen-helper bugs below; zero regressions); `BASE_REF=3f40e76 just guard`
      zone-guard + test-integrity OK (10 files, zoneA=0 zoneB=0). Evidence:
      `evidence/EVD-cs-24-config-secret-data-2.txt`.
- [ ] Manual GUI/web-demo check — not performed in this lane (no browser tooling);
      deferred to 24-3 / first demo (DECISIONS #32). Demo-flag behaviour is covered by
      `api.configData.test.ts`.

### 24-2 BLOCKER — 4 frozen tests assert the WRONG spy instance (needs planner)

`ConfigMapSection.test.tsx:42`, `InspectorPodConfig.test.tsx:77`,
`SecretSection.test.tsx:140` and `:339` override a loader/reveal spy via `setup(over)`
but then assert the call count on the spy that `setup` RETURNS — which is the ORIGINAL
default spy, not the override:

```ts
const loadData = vi.fn(async () => configMapData());        // ORIGINAL
const base = { ..., loadData, copy, ...over };              // component gets the OVERRIDE
return { ...utils, rerender, loadData, copy };              // test gets the ORIGINAL
```

The component can only call `base.loadData` (the override); the original closure-local
spy can never receive a call, so `expect(loadData).toHaveBeenCalledTimes(1)` is
unpassable by ANY implementation. Empirically verified: temporary instrumentation in
`ConfigMapSection`'s load effect printed the override's implementation
(`DEBUG-CM-LOADER () => d.promise`) while the returned-spy assertion reported 0 calls
(instrumentation removed; output captured in EVD-2). In the retry test the override
demonstrably drives the component (the value appears, line 338 passes) while the
original-spy count at line 339 is 0.

The verified-green CS-09 pattern wraps the override INTO the returned spy
(`ManifestEditor.states.test.tsx:52`: `vi.fn(opts.loadManifest ?? default)`). Minimal
planner fix (frozen files are planner-owned): return the effective spies, e.g.
`return { ...utils, rerender, ...base };` in the three setups (or adopt the CS-09
shape). With that one-line fix all 4 tests pass against commit 6436816 — the override
call counts/args are already exercised by neighbouring green tests that assert their
own override spies. Not worked around (00-rules: never modify acceptance tests to
pass). Worker stops here; planner/architect to fix the helpers and re-run
`just ui-check`.

### IA-24-2-a — setup() helpers return the effective spy (Opus, headless tick 2026-11-19)
Planner-owned test fix, not a weakening: the three `setup()` helpers in
`ConfigMapSection.test.tsx`, `SecretSection.test.tsx` and `InspectorPodConfig.test.tsx`
now return `base.<spy>` (override or default) instead of the closure-local default spy.
No assertion changed. Verified: `just ui-check` 1898/1898, `just guard` vs 3f40e76 OK.
Needs maintainer integrity-ack (batched per CS).

## 24-3 implementation notes (implementer, 2026-11-19 — Kiri e2e evidence only)

Done (allowlist only: `crates/k8x-kube/tests/it_config_data.rs` + `evidence/**`
+ these ticks; no production code, no dependency, no frozen test touched):
- [x] [red] 043da99: 5 K8X_E2E-gated e2e tests committed with fixture
      provisioning unimplemented; red run on Kiri: 8 passed / 4 failed
      (the not-found e2e already green against the real cluster).
- [x] [green] fixture provisioning (kubectl, marker-only ConfigMap/Secret/Pod/
      ServiceAccount in throwaway `k8x-e2e-cs24-*` namespaces, deleted after
      each test — same pattern as tests/manifest.rs). Assertions unchanged
      between red and green (diagnostic reason/hint added to one message).
- [x] ConfigMap values shown (multi-line kept, binaryData key+size only);
      Secret keys masked with decoded sizes + binary flag, marker and its
      base64 absent from JSON/Debug; one-key reveal returns the fixture marker
      (`read_secret_key`), missing key -> Ok(None); pod refs resolved
      (configMapKeyRef value, secretKeyRef Masked, envFrom/volume key lists).
- [x] 404 -> static NotFound on all four reads (server message never echoed);
      restricted-RBAC SA (no bindings) -> 403 Forbidden + static RBAC hint on
      all four reads. SA token via `kubectl create token`, memory-only, never
      printed; restricted client built from cluster-derived data only
      (kubernetes endpoints + kube-root-ca.crt), kubeconfig never read/printed.
- [x] `just kubeconfig=<Kiri> it config_data` 12/12 and `it secret_reveal` 3/3
      (exit 0); `just check` exit 0 (1077/1077, clippy -D warnings clean,
      cargo-deny ok, bindings.ts unchanged); `BASE_REF=00fd8c6 just guard`
      exit 0 (zoneA=0, test-integrity OK, no manifest-dependency finding).
- [x] Evidence: `evidence/EVD-cs-24-config-secret-data-3.txt` (EVD-cs-24-3,
      log only; red + green runs, check/guard output, fix notes).
- Audit-record acceptance: the durable sink lives in the k8x-app command layer
  (cannot run from k8x-kube tests — dependency direction + tauri test-exe
  issue); pinned by the 24-0 tests inside the 1077 green (`secret_reveal_leak.rs`,
  `audit_file.rs`). The e2e pins the kube read path the command calls.
- Fixes while greening (documented in EVD-3, no test weakened): kube 5
  `root_cert` wants DER (PEM->DER via the existing ByteString decoder); the
  k3s node endpoint IP is unreachable from the Windows host, so the restricted
  client probes cluster-derived loopback candidates until a 403 probe wins.
- [ ] Manual GUI/web-demo evidence (EVD-cs-24-1/-2) — deferred (pre-demo,
      DECISIONS #32); manual check needed at first demo. No browser tooling
      in this lane.
