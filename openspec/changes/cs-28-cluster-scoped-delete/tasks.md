# CS-28 — Tasks

> Acceptance tests are READ-ONLY for implementers; escalate after 2 CI failures. Interfaces in `design.md` §3/§4 are FROZEN. No `bindings.ts` change, no new dependencies, no new IPC commands.

## Before any code
- [x] Q2/Q3 ruled by the maintainer 2026-11-19; Q1/Q4-Q6 per design §6 recommendations.
- [x] Maintainer approved `mockup.html` 2026-11-19 ("approve mockup"); 28-3 dialog tests may now be written.
- [x] `ui-ux.md` dialog variants approved via the mockup (2026-11-19).

## 28-1a — Zone B, ~30 min (pure functions)
Allowed: `crates/k8x-kube/src/mutation.rs` (`protected_cluster_object`, `ClusterScopeProof::verify`; private helpers in the file only).
Tests: `cargo nextest run -p k8x-kube --test mutation_cluster_scoped protected_list proof_`
- [x] Implemented (ada8b3d): 3/3 slice tests green, CS-12 `--test mutation` 27/27 green, `BASE_REF=3654d02 just guard` OK. `just check` NOT green at this slice for reasons outside 28-1a scope (pre-existing fmt defect in the READ-ONLY acceptance test at base 3654d02 + 28-1b red stubs) — see evidence/EVD-cs-28-cluster-scoped-delete-1.txt.

## 28-1b — Zone B, ~60 min (network path)
Allowed: `crates/k8x-kube/src/mutation.rs` (`mutation_access_cluster_scoped`, `prepare_cluster_scoped`; reuse CS-12 private helpers, do not refactor them).
Tests: `cargo nextest run -p k8x-kube --test mutation_cluster_scoped` (all non-e2e). The existing `--test mutation` MUST stay green.
- [x] Implemented (e2a1cf0): 15/15 slice tests green (9 red stubs now green; e2e SKIP-passes without K8X_E2E=1), CS-12 `--test mutation` 27/27 green, `just check` EXIT 0 (1041/1041), `BASE_REF=3654d02 just guard` OK — see evidence/EVD-cs-28-cluster-scoped-delete-2.txt. `just it` deferred to the e2e slice per dispatch.

## 28-2 — Zone B, ~30 min (app glue)
Allowed: `crates/k8x-app/src/mutation.rs` — in `mutation_access` / `mutation_prepare` / `mutation_execute` branch on `namespace` None: `discovery_for` -> `ClusterScopeProof::verify` -> cluster functions; any failure maps to a static error (fail closed, no request). Namespaced behaviour byte-identical. Testable logic goes in k8x-kube (k8x-app has no test targets).
Check: `just check`; `just gen-types` produces no diff.
- [x] Implemented (93e44ef): access/prepare branch on `namespace` None via private `discovery_for` (object_view pattern) -> `ClusterScopeProof::verify` -> cluster functions; pure Delete-only boundary checks before any lock/network; execute unchanged (shared ticket store). Slice tests 15/15 + CS-12 `--test mutation` 27/27 green (file unmodified), `just check` EXIT 0 (1041/1041), `just gen-types` zero bindings diff (command `///` docs kept verbatim — tauri-specta embeds them), `BASE_REF=3654d02 just guard` OK — see evidence/EVD-cs-28-cluster-scoped-delete-3.txt. `just it` deferred to the e2e slice per dispatch.

## 28-3 — Zone C, ~60 min x2 (UI)
Allowed: `ui/src/lib/mutation/mutation.ts`, `ui/src/components/mutation/ResourceActions.tsx`, `ui/src/components/mutation/MutationDialog.tsx`, the ObjectInspector / ResourceTable wiring files named in the approved `ui-ux.md`, new `*.test.tsx` by the implementer. Dialog tests are added by the planner after Q2 and the ui-ux gate.
Tests: `just ui-check` (red now: `mutation.clusterScoped.test.ts`, `ResourceActions.clusterScoped.test.tsx`).
- [x] Component pass implemented (red d2b9585 → green e1c2d6b): helpers (`clusterActionsFor`, `isProtectedClusterObject`, `clusterImpact`, cluster `accessReason`), `ResourceActions scope="cluster"` (protected = disabled + static reason, no access check), `MutationDialog` variants A/B/C + always-typed `delete` + `Terminating` + Q3 notice (`pinnedNamespace` prop). Dialog tests written by the implementer per Allowed files (mockup gate passed 2026-11-19; design-review conditions): 12 new tests red→green. 28/28 cluster-scoped UI tests green; `just ui-check` EXIT 0 (212 files / 1905 tests); `BASE_REF=3654d02 just guard` OK — see evidence/EVD-cs-28-cluster-scoped-delete-4.txt.
- [x] Wiring pass implemented (red e65227f → green 105e5bf): App.tsx passes `scope="cluster"` in the ObjectInspector header / ResourceTable toolbar for cluster-scoped targets (Delete… only); both surfaces open the ONE MutationDialog through `openMutation` — the registry `resource.delete` handler (the frozen TARGET_ARGS keeps `namespace` required, so the command/palette path stays closed per Q4 and the cluster buttons call the handler directly); `pinnedNamespace` frozen at flow open is passed to the dialog and `onDone` resets the pin to All namespaces via `workbench.switchNamespace` when the deleted Namespace was the pin (Q3). G2 L2: `mutation.ts` wrappers normalize namespace `""` → `null` before IPC. 10 new implementer tests (App.clusterDelete.test.tsx 7 + mutation.normalize.test.tsx 3) red→green; 38/38 cluster-scoped UI tests green; `just ui-check` EXIT 0 (214 files / 1915 tests); `BASE_REF=7a82970 just guard` OK (zoneA=0, test-integrity OK) — see evidence/EVD-cs-28-cluster-scoped-delete-6.txt.

## 28-4 — Zone C, ~30 min (e2e)
Run `e2e_kind_mutation_cluster_scoped_namespace_and_clusterrole` on Kiri k3s: `just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it e2e_kind_mutation_cluster_scoped`. No new files.
- [x] Ran on Kiri (HEAD c3e305f): e2e PASS 1/1 (3.156s; 1040 skipped), `just check` EXIT 0 (1041/1041), `BASE_REF=3654d02 just guard` OK (test-integrity no findings), bindings.ts zero content diff — see evidence/EVD-cs-28-cluster-scoped-delete-5.txt. No code/test files added or modified; kubeconfig never read (existence check only).

## 28-5 — Zone A, Opus (docs)
Allowed: `docs/agent/03-security.md` — one line: cluster-scoped delete requires `ClusterScopeProof` + protected list. Fable 5.2 review.

## Constraints
No unwrap/expect/panic in production paths; no unsafe; no body/token logging; static errors only; CS-12 tests untouched.

## Definition of Done
- [ ] All non-e2e acceptance tests green; `just check`, `just ui-check`, `just guard` green; CS-12 tests unmodified
- [ ] `security-reviewer` APPROVE on 28-1/28-2; Fable review of 28-5
- [ ] e2e green on Kiri; no new deps/unsafe; `bindings.ts` diff empty
- [ ] PR from template with AI disclosure; evidence per design §7 (deferred until first demo)
