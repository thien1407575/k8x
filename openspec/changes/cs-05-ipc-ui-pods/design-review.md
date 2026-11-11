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
