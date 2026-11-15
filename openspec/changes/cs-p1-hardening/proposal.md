# cs-p1-hardening — P1 follow-up sweep

> Source: security-review follow-ups left open when CS-06b-2c-3, CS-07, CS-09b, CS-10b, CS-12, CS-14, CS-15 merged.
> Base `ai/cc/p1-integration` (856df55). Branch `ai/cc/cs-p1-hardening` (planner); implementers branch from it:
> `ai/oc/cs-p1-hardening-b` (slice hp-b) and `ai/oc/cs-p1-hardening-c` (slice hp-c).

## Why

Nine small, independent review findings were parked as "follow-up". None is exploitable today, but each is cheap
and several (B1) close a real TOCTOU window. One sweep, two slices, no new behaviour surface beyond what each
review already asked for.

## Items

| ID | Zone | Slice | Source | Verdict after verification against the code |
|---|---|---|---|---|
| B1 | B | hp-b | CS-12 security-review-zone-b L2 | OPEN: `mutation_body` (crates/k8x-kube/src/mutation.rs) builds scale/restart bodies without `metadata.uid` |
| B2 | B | hp-b | CS-07 07-1 security-review-zone-b L1 + L3 | OPEN: `from_env` leaves `lazy_store` unset; `config_set`/`config_reset` hold a borrowed `write_lock.lock()` guard |
| B3 | B* | hp-b | flaky `ui/src/lib/logs/search.hardening.test.ts` ("worst-case two-quantifier patterns", wall-clock < 1 s) | OPEN. *The path is Zone C by `zones.toml`; it rides in hp-b because it needs `integrity-ack` and the Opus review |
| B4 | B | hp-b | cs-09b security-review-zone-b I4 | OPEN: decimal integers beyond i64/u64 become lossy f64 in `parse_manifest_text` |
| C1 | C | hp-c | CS-10b security-review-zone-c LOW-2 | OPEN: no App-level test for the `s` key (`grep 'press("s"' ui/src/*.test.tsx` is empty) |
| C2 | C | hp-c | CS-12 security-review-zone-c (optional) | OPEN: App.tsx renders `MutationDialog` on `mutationFlow !== null` only; the cluster-mismatch close is an effect (one-render gap) |
| C3 | C | hp-c | typed-filter control-char message | OPEN: `CONTROL_CHARS_MESSAGE` says "route contains ..." for a TYPED filter |
| C4 | C | hp-c | cs-06b-2c-3 security-review info items | OPEN: `getSuggestionSources` maps labels over ALL entries before the 5000-row scan cap; `parseColumns` builds `widths` as `{}` |
| A1 | A | dropped | CS-14 packaging (webview install mode) | ALREADY PINNED: `no_updater_and_no_signing_config` in `crates/k8x-core/tests/packaging.rs` asserts `bundle.windows.webviewInstallMode` is absent or `downloadBootstrapper`; `tauri.conf.json` has no such key. No conf change, no new test, no Zone A slice |

## Out of scope

Any other review finding; CS-12 L3 (per-window prepare semaphore); new settings; new IPC commands; bindings changes
(none of the items change a wire shape).
