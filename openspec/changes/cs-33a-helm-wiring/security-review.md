# cs-33a-helm-wiring — Zone A security review

VERDICT: APPROVED
Reviewed-Commit: c5ac4aa
Reviewer: security-reviewer agent (Fable 5.2), DECISIONS #41; author Opus.

Verified: diff = Cargo.toml +2, Cargo.lock +1, proposal.md; no capability/permission/tauri.conf/build.rs/source change; `k8x-helm` publish=false, depends on `k8x-core` only, no build.rs, no unsafe, currently no public items; lockfile adds no package (`cargo metadata --locked --offline` OK). Dependency edge is inert until slice 33-2b.

Findings
- LOW (accepted, not fixed to keep approval bound to c5ac4aa): Cargo.toml comment says "spawn-based helm runner crate" while the crate is still a skeleton. This approval covers the dependency edge only, not the runner.

Carry-forward to 33-2a/2b (`crates/k8x-helm/*` and `crates/k8x-app/src/*` are Zone B -> security-reviewer required before merge): helm binary resolution (absolute path, no PATH/cwd hijack), argv array with `--` / no leading `-` (A6), env scrub + context pin (A5, #34), timeouts + output caps (A4, A7), no logging of values/secrets, masking (A1/A2), Rust-enforced approval gates (A8).
