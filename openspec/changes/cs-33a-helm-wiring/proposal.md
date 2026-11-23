# cs-33a-helm-wiring — Zone A: wire `k8x-helm` into `k8x-app`

Parent: `cs-33-helm-topology` (design.md §1.6, design-review.md G1). Zone A (`crates/k8x-app/Cargo.toml`). Opus writes, `security-reviewer` on Fable 5.2 approves (DECISIONS #41); G2 before slice 33-2b.

## Change (exact)

- `crates/k8x-app/Cargo.toml`: add `k8x-helm = { path = "../k8x-helm" }` (existing workspace member, `publish = false`).
- `Cargo.lock`: the matching `"k8x-helm"` line in the `k8x-app` dependency list. No new package, no version change.

Nothing else: no capability, permission, `tauri.conf.json`, feature flag, or source change. The dependency is unused until slice 33-2b adds `crates/k8x-app/src/helm.rs` (Zone B).

## Verification

- `git diff --stat` = 2 files (Cargo.toml +2, Cargo.lock +1).
- `cargo metadata --locked --offline` succeeds (lockfile consistent).
- `cargo tree -p k8x-app -e normal --offline` gains only workspace crate `k8x-helm` (already depending on `k8x-core` only).
