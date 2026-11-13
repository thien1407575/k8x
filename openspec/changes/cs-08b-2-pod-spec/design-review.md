# cs-08b-2-pod-spec — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `099e2c0`), against `proposal.md`/`design.md`/`tasks.md`/`specs/inspector/spec.md` and the 80 committed acceptance tests (`1cf5fa3` `[red]`).
Process: written by the qwen designer (OpenCode) and pre-reviewed by the qwen doc reviewer (`doc-pipeline.sh`): spec review PASS; design review round 0 FAIL (1 MAJOR: an invented `r` key effect, fixed), round 1 PASS with 2 MINOR. Final approval by Claude (architect) per DECISIONS #28.
Zone B (Rust `k8x-kube` + `k8x-app` command) — **security-reviewer is mandatory before merge** (tasks.md step 9).

## Assessment

- B1–B28 cover all 80 tests; B28 (command body, `k8x-app` has no test targets) is covered by EVD-cs-08b-2-3 + code review + security-reviewer.
- Secret safety is binding and matches design.md: allow-list `Raw*` decode (secret-bearing fields never declared), names-only volume references, exec `argv[0]` basename only, header names only, path cut at `?`/`#`, CSI `volumeAttributes` never decoded, SA token type + expiry only.
- Bounded read via `fetch_capped` (4 MiB, one 10 s timeout for send + body), caps applied during deserialization (R2 memory bound), static errors that never echo the body.
- No App.tsx change, no new keybinding/command, no capability/Zone A change. Deviations 1–9 and Q1–Q10 defaults accepted; Q6 position (after Containers, before Conditions) accepted.

## Rulings on the remaining qwen MINOR findings

1. feature.md §5 "error: invalid input" row: defensive only. With the default wiring the section never mounts for invalid names (describe validates first). Keep the frame behaviour; it is reachable only with an injected loader.
2. feature.md B13 template `key=value:Effect op=Exists for 300s` is illustrative, not a literal output. The frozen `tolerationText` and the U1 test are authoritative (`Exists` implies no value).

## Notes the implementer MUST follow

1. Implement only against the frozen stub headers (`pod_spec.rs`, `inspect.rs` command, `podSpec.ts`, `InspectorPodSpec.tsx`, `InspectorView.tsx` optional props, `api.ts`). Do not change exported signatures, constants or tests.
2. Never add a field to the `Raw*` structs beyond the ones the stub declares. Never use `Api::get`/`Client::request*` for this read. No `unwrap`/`expect`/`panic!` and no `unsafe` in production code; `unsafe` stays only in the test allocator (DECISIONS #31).
3. `resource_describe_pod`, `describe.rs`, `events.rs`, `discovery.rs`, `App.tsx`, capabilities and Zone A files stay untouched. Regenerate `bindings.ts` only via `just gen-types`; never commit CRLF-only noise.
4. No logging of names, payloads or bodies; UI renders text only.

## Follow-ups (not blocking)

- PR needs the `integrity-ack` label for the test-only counting allocator (10 test-integrity findings, DECISIONS #31, CS-H1c precedent).
- Q9: container state/condition `message` needs a ruling on the frozen `PodDescribe`.

VERDICT: APPROVED
Reviewed-Commit: 099e2c0a6284434365844ab3181f95e9940d29c6
