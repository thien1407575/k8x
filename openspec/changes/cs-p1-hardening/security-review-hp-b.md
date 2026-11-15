# cs-p1-hardening hp-b — Zone B security review (Opus)

Diff `14c61f6..4fe9998`. zoneA=0, zoneB=5. k8x-kube mutation/manifest_yaml/overflow 50/50; app_settings_pin 2/2;
clippy clean; ui logs vitest 84/84. **Reviewer ran the kind e2e (K8X_E2E=1, fixture cluster k8x-test): 4/4 passed,
including `e2e_kind_mutation_scale_and_restart_uid_precondition` (first green run of the ruling-3 test).**

**Verdict: APPROVE.** No Critical/High/Medium.

- B1 uid from the prepare GET via `json!`, built once, dry-run/execute byte-identical; mapping unchanged.
- B2 `from_env` resolves the lazy cell; owned guard in the blocking closure; validation before lock/I/O.
- B3 not weakened (subject cap 512 asserted per call; deadline covered by the unchanged test); deterministic.
- B4 single `parse_manifest_text` call site; iterative walk after the size/node/depth budgets; static message.

## Low
- LOW-1 the broadcast moved outside the lock ⇒ windows could apply snapshots out of write order (could leave
  `typedDelete=false` cached while the file says true). **Fixed by the spec owner (3995dfd)**: the closure returns
  the guard, dropped after `finish_write`.
- LOW-2 doc comments said restart ⇒ 409 only. **Fixed (3995dfd).**
- LOW-3 the e2e status-code check is a ruled loosening (409 or 422 for both); refusal + untouched-object
  assertions unchanged. integrity-ack must say exactly this.

## Integrity-ack
Planner body assertions in mutation.rs: tightening. manifest_yaml.rs fixture 1e21 → 1e15: neutral. FitCase alias:
type only. e2e 409/422: ruled loosening (above).

## Info
B3 asserts run while the `RegExp.prototype.test` spy is active (fragile if vitest uses `.test`); hex/octal beyond
u64 parse as strings (type change, not a lossy number).
