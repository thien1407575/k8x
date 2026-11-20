# cs-22-workload-ops — Feature description

- Surfaces: **UI** (Tauri desktop app; browser demo shows fixture/mock mode where these actions are disabled with `WORKLOAD_NEEDS_DESKTOP`). Backend IPC is listed in `design.md` §D13; this document invents none.
- Companion docs: `ui-ux.md` (wireframes, copy, a11y, open questions), `mockup/index.html` (clickable; scenario selector bottom-right), `proposal.md` ("Đã chốt" 2026-11-16), `design.md` (frozen interfaces), `specs/workload-ops/spec.md`.
- Language: maintainer-facing proposal is Vietnamese; this file and `ui-ux.md` are English (`docs/agent/` convention).

## 1. Goal

Today an operator leaves k8x for a terminal to run `kubectl rollout status|history|undo` and `kubectl cordon|uncordon|drain`. There the window and cluster context is lost, nobody shows which pods a drain will evict, whether a PodDisruptionBudget (PDB) blocks it, or lets the operator cancel it.

After CS-22 the operator can, inside the window bound to one cluster/context:

1. See a **rollout status badge** and **revision history** of a Deployment, StatefulSet or DaemonSet.
2. **Undo** to a chosen revision.
3. **Cordon / uncordon** a node.
4. **Drain** a node: review exactly which pods are evicted, skipped or blocked, then run it with live progress and a Cancel button.

## 2. Confirmation rule (ruling 2026-11-16)

Every CS-22 action is **Confirm-only after a server dry-run**: undo, cordon, uncordon **and drain** (also with `Force` / `Delete emptyDir data` on). There is **no typed phrase** for any of them. The risk is shown as plain text instead: context, cluster and node/object as text, the pod preview, and one risk sentence per option.

CS-12 rules are untouched: Delete types `delete`; Force delete (pod) types `force delete`.

## 3. Entry points

| Entry | Applies to | Slice |
|---|---|---|
| `ResourceTable` toolbar, acts on the selected row | Deployments / StatefulSets / DaemonSets: **Rollout…**; Nodes: **Cordon…** or **Uncordon…** (by the node's state), and **Drain…** | 22-4 (cordon/uncordon/rollout), 22-5 (drain) |
| Command palette | `resource.rolloutUndo`, `resource.cordon`, `resource.uncordon`, `resource.drain` (design D12). They act on the selected row; with no valid selection they are disabled. All `mutating`, `agentAllowed: false`, **no keyboard shortcut**. | 22-4 / 22-5 |
| ObjectInspector header | same actions, additive slot | **22-6 only, after CS-21 merges** |

There is no per-row hover button and no context menu; "row action" means the toolbar acts on the selected row (same model as CS-12 `ResourceActions`). Delete, Backspace, Ctrl+D, Shift+D on a selected row stay inert.

Toolbar visibility follows `opsActionsFor(target, unschedulable?)`: other kinds show nothing. A node whose state is unknown shows Cordon…, Uncordon… and Drain….

## 4. Behaviour per action

### 4.1 Rollout status badge and history panel (read-only, no ticket)

- **Rollout…** opens the rollout panel for the selected workload. It works even when RBAC denies undo (reading needs no ticket).
- **Status badge** (from `rolloutBadge`): `Rolled out` (ok) · `Rolling out: <message>` (progress) · `Stalled: <message>` (warn) · `Paused` (warn) · `Not tracked (OnDelete)` (muted). Messages are the static texts in design §3.1; cluster text never appears.
- While the panel is open the status refreshes every 2 s (`workload_rollout_status`); history loads once on open and again after a successful undo.
- **History table**, newest first, up to 50 rows: revision, created, images, change-cause, and either a `Current` marker or an **Undo to** button. `truncated` adds the line "Showing the newest 50 revisions."
- Switching the selected row retargets the panel; closing it stops polling.

### 4.2 Undo to revision

- **Undo to** on a non-current row opens the Undo dialog: Confirm only, label `Undo`.
- Flow: prepare (GET, history lookup, server dry-run) → review → Confirm → execute. The review shows the `undoSummary` sentence and what happens.
- Refusals shown as the backend's static error: revision not found/not owned/equal to the current template (the Undo button is not offered for the current row), Deployment paused (the panel also explains this and disables the buttons).
- After success the panel shows the new status and refreshed history. The undone revision becomes the new current revision with a new number (Kubernetes behaviour); the UI does not predict the number.

### 4.3 Cordon and uncordon

- Toolbar button on a node. Dialog: Confirm only. Cordon label `Cordon`, uncordon `Uncordon`.
- Idempotent: cordoning a cordoned node still prepares and succeeds. The toolbar normally hides that case.
- Cordon does not move running pods; the dialog says so.
- The Nodes table updates through the normal refresh after success (status gains `SchedulingDisabled`).

### 4.4 Drain

One dialog, five phases (full wireframes in `ui-ux.md`):

1. **Options + preparing.** Options are Time budget (seconds, 1–1800, default 300), `Force` and `Delete emptyDir data` (both **off**), each with a one-line risk explanation. Prepare starts immediately with defaults (lists pods on the node, classifies them, dry-runs the cordon and one eviction per evictable pod to see PDB effects).
2. **Preview.** Context, cluster and node as plain text, then pods grouped: **Blocked**, **Will be evicted**, **Skipped** (DaemonSet, static, terminating), a PDB summary, and a note that the pod list is fixed at review time. Confirm label `Drain`.
3. **Blocked.** If any pod is blocked by `Force`/emptyDir classification, a plain alert plus one hint per pod; **Drain stays disabled** (the backend issues no ticket then). Turning on the matching option runs a **new prepare**; if nothing is blocked any more Drain becomes available.
4. **Progress.** After Confirm: cordon, then sequential evictions in the reviewed order. Per pod: Pending / Evicting / Blocked by a PodDisruptionBudget — retry n / Evicted / Already gone / Skipped: pod was replaced / Failed / Not attempted. A time-budget clock and **Cancel drain** are visible. A PDB 429 is retried with backoff until the budget ends.
5. **Summary.** `drainSummaryText` sentence plus a per-pod result list. In every outcome the node **stays cordoned** and the summary says so. Buttons: Review again (not after full success), Uncordon…, Close.

Facts the dialog never hides: a PDB-blocked pod is still "will be evicted" (k8x retries); `Force` pods are deleted and not recreated; emptyDir data is lost; the drain never uncordons, never force-deletes, never touches pods that appeared after review, does not wait for pods to terminate (reports Evicted when the API accepts).

## 5. States

| State | Where | Behaviour |
|---|---|---|
| Loading | rollout panel, any dialog preparing, table | Content-shaped skeleton, `aria-busy`; no spinner |
| RBAC denied | toolbar / Undo-to buttons | Control disabled, reason text next to it from `opsAccessReason` (`Not allowed: RBAC denies …`). Fail-open: if the check itself fails, the control stays enabled and the server decides |
| Not supported | toolbar | Kind not in `opsActionsFor` ⇒ no controls. Mock mode ⇒ controls disabled, `Workload operations need the k8x desktop app.` |
| Dry-run failed | any dialog | `role="alert"` with the backend's static message and **Review again**; nothing was changed |
| Ticket expired / invalid | any dialog | Same alert style: "This review expired or is no longer valid. Review it again to confirm." plus **Review again** (new prepare) |
| Cancelled | drain progress | Button becomes "Cancelling…"; current request finishes; summary `Drain cancelled: …`; node stays cordoned |
| Timeout | drain progress | Summary `Drain timed out: …`; a PDB kept blocking; node stays cordoned |
| Partial failure | drain summary | State `Incomplete`: results list shows which pods were Blocked / Failed / Skipped (changed) |
| Aborted | drain summary | Cordon failed ⇒ `Drain aborted: the node could not be cordoned. Nothing was evicted.`; eviction 403 ⇒ aborted note "The cluster refused an eviction (permission)…" |
| Too many pods | drain preview | Backend refusal ("too many") shown as the error; text suggests `kubectl drain` for nodes with more than 200 pods |
| Already running | drain execute | Backend refusal "already running" shown as the error |
| Window closed / cluster closed | drain | Backend cancels the drain; the dialog is gone with the window |

## 6. Security and trust constraints (UI side)

- Every cluster-derived string (pod and namespace names, images, change-cause) renders as a text node, never as HTML or a link.
- The dialog always shows context, cluster and node/object as text (UXR-1, cluster-confusion control). No control switches cluster or context (DECISIONS #34).
- Option toggles and Confirm never carry a target: execute sends only `{clusterId, drainId}` / `{clusterId, confirmId}`.
- No agent path: all four commands are `agentAllowed: false`.

## 7. Out of scope

CLI (`k8x rollout …`); bulk cordon/drain; `rollout status -w` watch (polling only); `rollout pause|resume` (a paused Deployment is only explained); waiting for pods to terminate; persisted audit; read-only profile; `kubectl drain --grace-period/--pod-selector/--chunk-size`; `--ignore-daemonsets` as an option (DaemonSet pods are always skipped); scale of ReplicationController or CRD `/scale`; a "drain then uncordon" macro; revoke-on-close IPC for unused drain tickets (they expire).

## 8. Acceptance in plain language

- From Deployments a user opens Rollout…, sees the badge and 4 revisions, undoes to #3 with Confirm only, and sees the new rollout progress.
- A denied user sees disabled buttons with the RBAC reason and can still read the rollout.
- From Nodes a user cordons and uncordons with Confirm only.
- Drain with default options on a node that has an unmanaged pod and an emptyDir pod shows both as blocked with hints and Drain disabled; enabling each option re-checks and unblocks; Drain then runs; a PDB 429 shows a retry row; Cancel stops further evictions and the dialog says the node stays cordoned.
- No dialog contains a typed-phrase field.
