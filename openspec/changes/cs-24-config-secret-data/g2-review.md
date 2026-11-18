# CS-24 G2 whole-change security review (Sonnet)

Scope: `git diff 027f015..HEAD` (53 files). Focus: crates/**, Tauri commands/capabilities/DTOs,
UI rendering of secret values. 24-0 internals (already Fable-reviewed) only checked for later weakening.
Known CS-H2 follow-ups (LOW-1 key sanitize, LOW-2 summed cap, L-1 zeroize, L-3, L-7, L-9, throttle reset) not re-reported.

## Verdict: APPROVE

BLOCKER: none. HIGH: none. MED: 0. LOW: 2. NIT: 2.

## Checked (no finding)

- **No value over IPC without reveal.** `ConfigMapData`/`SecretKeys`/`PodConfigRefs` DTOs carry no Secret value field
  (`crates/k8x-kube/src/config_data.rs:98-153`); wire decode keeps `data` as `ByteString`, reduced to (len, utf8-validity)
  and dropped (`:377-404`, `:693-712`); `stringData` never decoded; wire structs have no `Debug`. Pod env Secret refs are
  always `RefValue::Masked` (`:630-633`). `secret_reveal` is the only value path, per key.
- **Audited, throttled, fail-closed reveal intact** (`crates/k8x-app/src/secret_reveal.rs`): throttle first, static validation,
  `resolve_cluster`, `window_is_bound` + `Arc::ptr_eq` recheck, one value-free audit record, no durable record => value withheld.
  Commits since 24-0 review (b187286, 9039bbc, 250dfa1, 5d13af9) only strengthen it. `audit_sink.rs` logs only a static warning.
- **F1 guard:** `resource_configmap_data`, `resource_secret_keys`, `resource_pod_config_refs`, `secret_reveal` all call
  `window::resolve_cluster` after clusterId validation and use `state.connections[resolved]`, no auto-connect;
  all four registered in `window_f1_guard.rs` RESOLVED list.
- **MEDIUM-1 (c3c0b54) intact:** ref `object`/`key` crossing IPC are `sanitize_capped` (`config_data.rs:644-645,655,666`); raw names
  are used only for lookup after `ResourceRef::validate` / `is_valid_secret_key` (invalid => `NotFound`, zero GET).
  UI reveal target built from the sanitized `EnvRef.object`/`key` is lossless because valid names are ASCII-graphic <=253.
- **Errors/logging:** server `Status.message` never kept (`map_kube_error`, static `invalid_response`); `validate_static`
  does not echo input; no tracing in config_data modules; audit tracing uses escaped/bounded `rec.fields()`.
- **Resource bounds:** 4 MiB capped GET, 10 s per GET, 15 s total, 16 objects, 256 entries, 64 KiB per value, row caps.
  Value display sanitization neutralizes control/bidi/zero-width/tag chars except `\n`,`\t`.
- **Rust hygiene:** no `unwrap`/`expect`/`panic!`/`unsafe` in new prod code; no Cargo.toml/Cargo.lock change (no new deps);
  capabilities `default.json` unchanged (event listen only; commands are not capability-exposed beyond the existing model).
- **UI:** no `dangerouslySetInnerHTML`/`innerHTML`/`eval`/storage/console in new components; revealed value is a React text node
  (`SecretSection.tsx:82-84`), not in attributes/tooltips; session-only state; generation guard drops late responses; 30 s
  per-key re-mask; re-mask on unmount, target switch, refresh, stale; no reveal-all; errors map to static text.
  Mock path gated by `VITE_K8X_DEMO` and returns fake markers only.
- **Tests:** security acceptance tests present (`secret_reveal_leak.rs`, `wire_config_data.rs`, `audit_file.rs`,
  `secret_reveal.rs`, `useSecretReveal.test.tsx`, `SecretSection.test.tsx`).

## Findings

### LOW-A (-> CS-H2 follow-up): revealed text rendered verbatim, bidi/control chars not neutralized
`ui/src/components/inspector/object/SecretSection.tsx:82-84` renders `st.value` exactly as decoded (R: Copy must copy verbatim).
A Secret containing bidi overrides / zero-width chars can visually spoof the displayed value (e.g. make a token look like another
string) though it is not an injection vector (text node). Fix: display via a visualizing escape (show `U+202E` etc. as visible
placeholders or `displayText`-style) while `Copy` still uses the raw string; optionally add a "contains hidden characters" chip.

### LOW-B (-> CS-H2 follow-up): clipboard keeps revealed secret after re-mask
`SecretSection.tsx:260-272` / `lib/clipboard.ts`: Copy writes the secret to the OS clipboard; the 30 s re-mask does not clear it.
Already deferred as OQ-24-10; recorded here so it is tracked with CS-07 settings. Fix: optional clipboard auto-clear
(write empty string after N s if clipboard unchanged) behind a setting.

### NIT-A (-> CS-H2 follow-up): pod-refs resolves up to 16 full Secrets in-process without an audit line
`config_data.rs:586-607`: `get_pod_config_refs`/`get_secret_keys` GET whole Secrets (values in memory briefly, never exposed).
Not a leak; consider a count-only audit/trace of "secret keys listed" for forensics parity with reveal. Memory hygiene is L-1.

### NIT-B (-> CS-H2 follow-up): ConfigMap values with secret-looking keys shown plain
By design (OQ-24-2, no key-name heuristics). Consider a non-blocking UI hint when a key matches `password|token|secret|key`
in a ConfigMap. Informational only.
