# CS-07 slice 07-1 — Zone B security review

Reviewer: security-reviewer (Opus). Diff `97e7030..0e2c2ef` (`crates/k8x-app/src/settings.rs`,
`crates/k8x-app/src/state.rs`). zone-guard: zoneA=0, zoneB=2. No dependency changes. Clippy `-D warnings` clean.

**Verdict: APPROVE.** No Critical/High/Medium findings.

## Checked OK
- Typed input only: `SettingsPatch` (`deny_unknown_fields`, enum/bool fields), `Vec<SettingKey>` (closed enum).
  Empty patch rejected before I/O and before the lock.
- B29: reset key list capped at `SettingKey::ALL.len() * 4` before normalization and the lock.
- B28: no-directory path returns read-only defaults with `NoDirectory`; writes return the exact frozen error.
- B27: `write_lock` (tokio Mutex) held across load-modify-write in `spawn_blocking`; `ConfigChanged` emitted to all
  windows on success; emit failure logged with key names only, command still `Ok`.
- Errors: static strings or the approved `ConfigError` → `IpcError` mapping; `JoinError` mapped to a static message.
- Logging: key names, outcome and static op only — no values or file content.
- N2 (Zone A review): `AppState::default()` does no I/O; `settings_dir` resolved once inside `spawn_blocking`.
- Capabilities unchanged; no agent/MCP path references the settings commands (`agentAllowed:false` intent).
- No `unwrap`/`expect`/`panic!`/`unsafe`.

## Low / informational (non-blocking)
- L1: `SettingsState::from_env(env)` with no usable directory falls back to the process env on first command.
  Latent (no production caller). Follow-up: make `from_env` set the lazy cell resolved.
- L2: design §3.2 described eager construction. Synced by the spec owner to the lazy resolve-once behaviour.
- L3: if a command future were dropped mid-await, the blocking write could outlive the lock guard. Not reachable
  today (Tauri does not cancel command futures); atomic write limits damage. Optional: owned guard in the closure.

## Spec-owner ruling — G1
B27–B29 have no automated test because `k8x-app` has no test targets (tauri#14580). Ruling: accepted on this
code review (each behaviour verified by reading, above) plus EVD-cs-07-settings-1; the wire shape stays pinned by
`crates/k8x-core/tests/wire_settings.rs`. Revisit if command logic moves into a testable crate.
