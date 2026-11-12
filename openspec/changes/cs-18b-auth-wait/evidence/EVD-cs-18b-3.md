# EVD-cs-18b-3 — automated checks (real output, 2026-11-12T06:15Z, worktree cs-18b)

## cargo fmt --check
FMT-OK

## cargo clippy --workspace --all-targets --locked -- -D warnings
    Checking webview2-com v0.39.1
    Checking tauri-specta v2.0.0-rc.26
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1m 49s

## cargo nextest run --workspace --locked (PASS lines omitted)
────────────
 Nextest run ID 64813bf7-ad78-47ce-943f-bed5dfb83234 with nextest profile: default
    Starting 174 tests across 30 binaries
        LEAK [   0.749s] (165/174) k8x-kube::auth_wait hanging_plugin_times_out_with_actionable_auth_error
────────────
     Summary [   3.370s] 174 tests run: 174 passed (1 leaky), 0 skipped

## cargo deny check
advisories ok, bans ok, licenses ok, sources ok

## bindings no-drift
bindings written to C:\Users\tutat\workspace\k8x-wt\cs-18b\crates\k8x-app\../../ui/src/lib/bindings.ts
NODRIFT

## ui: tsc / eslint / vitest
TSC-OK
ESLINT-OK
[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m21 passed[39m[22m[90m (22)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m200 passed[39m[22m[90m (202)[39m
[2m   Start at [22m 13:20:52
[2m   Duration [22m 10.49s[2m (transform 1.32s, setup 17.85s, collect 3.76s, tests 8.12s, environment 54.98s, prepare 7.14s)[22m


## guard (BASE_REF=f4b2c29)
zone-guard: branch=ai/cc/cs-18b-auth-wait base=f4b2c29 changed=30 zoneA=1 zoneB=12
  [A] crates/k8x-kube/src/auth/mod.rs
test-integrity: OK

Note: nextest flags 1 LEAK (hanging_plugin_times_out...): the abandoned fake plugin process (ping) outlives the test by design (cancel = stop waiting, no child handle).

# Literal just recipes (after final commit fix)
## just check
      │   │   │   └── tauri-macros v2.7.4
      │   │   │       └── tauri v2.12.5 (*)
      │   │   ├── tauri-macros v2.7.4 (*)
      │   │   ├── tauri-runtime v2.12.2
      │   │   │   ├── tauri v2.12.5 (*)
      │   │   │   └── tauri-runtime-wry v2.12.3
      │   │   │       └── tauri v2.12.5 (*)
      │   │   └── tauri-runtime-wry v2.12.3 (*)
      │   └── tauri-winres v0.3.7 (*)
      ├── toml_edit v0.25.19+spec-1.1.0
      │   └── proc-macro-crate v3.5.0
      │       └── num_enum_derive v0.7.6
      │           └── num_enum v0.7.6
      │               └── ndk v0.9.0
      │                   ├── softbuffer v0.4.8
      │                   │   └── tauri-runtime-wry v2.12.3 (*)
      │                   ├── tao v0.37.2
      │                   │   └── tauri-runtime-wry v2.12.3 (*)
      │                   └── wry v0.57.1
      │                       └── tauri-runtime-wry v2.12.3 (*)
      └── toml_parser v1.1.5+spec-1.1.0
          ├── toml v1.2.1+spec-1.1.0 (*)
          └── toml_edit v0.25.19+spec-1.1.0 (*)

advisories ok, bans ok, licenses ok, sources ok
## git diff --exit-code ui/src/lib/bindings.ts
NODRIFT
## just ui-check
 [32m✓[39m src/lib/api.version.test.ts [2m([22m[2m2 tests[22m[2m)[22m[32m 5[2mms[22m[39m
 [32m✓[39m src/lib/shell/authWait.test.ts [2m([22m[2m3 tests[22m[2m)[22m[32m 3[2mms[22m[39m

[2m Test Files [22m [1m[32m22 passed[39m[22m[90m (22)[39m
[2m      Tests [22m [1m[32m202 passed[39m[22m[90m (202)[39m
[2m   Start at [22m 13:27:06
[2m   Duration [22m 13.01s[2m (transform 1.68s, setup 22.00s, collect 4.71s, tests 8.95s, environment 67.87s, prepare 10.46s)[22m

## BASE_REF=f4b2c29 just guard
bash scripts/ci/zone-guard.sh f4b2c29
zone-guard: branch=ai/cc/cs-18b-auth-wait base=f4b2c29 changed=30 zoneA=1 zoneB=12
bash scripts/ci/test-integrity.sh f4b2c29
test-integrity: OK

Note: 'just check' output above is tail-trimmed (cargo-deny dependency tree); all steps exited 0 (set -e); nextest summary is in the first section.

## Flake found and fixed during evidence run
The first `vitest run` above (section "ui: tsc / eslint / vitest") shows 2 failures in `App.authwait.test.tsx`: under CPU load `renderReady()` returned from `findByTestId("context-picker")` before the context list had rendered (the picker existed with no options), so `pick()` did nothing. Fix (App.tsx only, tests untouched): render the picker once the context list has settled. After the fix: `tsc` + `eslint` clean and `vitest run` 202/202 in 6 consecutive full runs.
