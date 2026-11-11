# cs-05-ipc-ui-pods — Design review (Claude, 2026-11-11)

Reviewed: `feature.md` + `ui-ux.md` (commit `973afe0`), against `design.md` (frozen), the 19 committed acceptance tests (`74a4363`), `docs/vi/design/ui-shell.md` v1.0 and `ipc-contract.md` v1.0.
Reviewer: Claude (architect), per DECISIONS #28.

## Assessment

- Every committed test maps to a B-item (feature §3.1); every B-item without a test maps to EVD-cs-05-1/2/3. No contradiction with frozen interfaces or tests.
- Frozen scope respected: columns `Status · Name · Ready · Restarts · Node · IP · Age`; no CPU/MEM, actions, filter, ns switcher, tabs — each deferred to the correct change (CS-06/16/17/18).
- UXR-1 (pinned `(clusterId, namespace)`), UXR-3 (keyboard-operable picker; fuzzy → CS-16), UXR-10 (default namespace only), UXR-17 (no account, first-run → picker), UXR-20 (plain `Connecting` only; `auth-wait` → CS-06) handled within frozen scope as required by ui-shell.
- Error wording catalog (feature §6) and state mockups (ui-ux §4) are concrete and cite ui-shell §7/§9 instead of redefining.

## Decisions on open questions

- **Q1 / OQ-1 (EVD-1 shows an empty table on fresh kind):** use option **(b)**: before recording, seed sample pods into ns `default` of the fixture cluster only (`./.tmp/kubeconfig`), e.g. one healthy pod and one crash-looping pod (`busybox` with `sh -c "exit 1"`), so the video shows a populated table, a status chip and the `err` row. Also apply **(c)**: update the EVD-cs-05-1 wording in `design.md` from "kube-system" to "namespace `default` with seeded pods". Never touch `~/.kube`.
- **OQ-2 (density toggle):** confirmed — compact only in CS-05; toggle lands in CS-06 (toolbar, non-persistent) and is persisted in CS-07.
- **OQ-3 (dark-only evidence):** accepted — light theme does not exist until CS-07.

## Notes for the implementer

- The worktree already contains uncommitted WIP produced **before** this approval. Reconcile it with `feature.md`/`ui-ux.md`: exact error wording (feature §6), banner states (B16), `mock data` statusbar chip (B26), Refresh + 30 s auto-poll paused on error (B25), skeleton (B24), `role="status"`/`role="alert"` semantics (ui-ux §6). Anything in the WIP outside this scope must be removed, not kept.
- Do not modify the committed acceptance tests.

VERDICT: APPROVED
Reviewed-Commit: 973afe0332985b5a30a81425e03ec08a47c1aba7

## Post-implementation security review (Claude + security-reviewer, 2026-11-12)

Initial verdict BLOCK; fixed on this branch:

- **M1 (namespace path injection)** — `k8x_kube::resources::validate_namespace` (RFC 1123 label, ≤63) enforced in `list_pod_rows` (covers CLI `-n` and kubeconfig default ns) and at the IPC boundary. Tests: `crates/k8x-kube/tests/validate_names.rs` ([red] `31cd9eb`).
- **M2 (state lock held across network await, no timeout)** — `AppState` stores `Arc<ClusterConnection>`; `resource_list_pods` clones the handle, releases the lock, and bounds the call with a 30 s timeout (`IpcError::K8s` `reason: timeout` + hint). `tokio` feature `time` enabled in `k8x-app` (already in the unified build; no new crate).
- **L3 (mock flag)** — `isMockMode()` only honours `VITE_K8X_MOCK` = `1`/`true`.

Accepted as-is (owner decision):
- **L4** — `k8x-core` dev-deps on `k8x-app`/`k8x-kube` are required by the acceptance-test location in design.md (tauri#14580); no external crate added.
- Verifier notes: `#[specta(type = Option<i32>)]` on `PodRow.age_secs` (wire unchanged, pinned by `pod_row_wire_shape_is_camel_case`) and the `cluster_list(AppHandle)` deviation recorded in design.md are approved.

Follow-ups (tracked, not blocking):
- **L1** — kube transport/auth error `Display` (incl. exec-plugin stdout via `AuthExecRun`, YAML parse excerpts) reaches the UI through `IpcError`; map to static messages in `k8x-kube/src/error.rs` + test with a stdout marker. Schedule before CS-10.
- CS-04 `logs` already validates pod (DNS-1123 subdomain) and namespace/container (label) in `validate_log_request`; when integrating, consider sharing one validator.
