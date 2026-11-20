# cs-22-workload-ops — UI/UX

Companion to `feature.md`. Mockup: `mockup/index.html` (open in a browser; "Scenario" selector bottom-right switches loading / RBAC denied / dry-run failure / ticket expiry / drain timeout / drain 403; theme button; Nodes → node-a → Drain… walks every phase). Frozen interfaces: `design.md` (§3 Rust DTOs, §4.1 TS helpers and exact sentences). Foundations reused: CS-12 `MutationDialog` / `ResourceActions` (shell, skeleton, alert, footer, button classes), design tokens from `ui/src/index.css` (`bg`, `panel`, `panel2`, `border`, `fg`, `muted`, `faint`, `accent`, `ok`, `warn`, `err`, `info`; `text-xs` body in dialogs, `mono` for names), `docs/vi/design/ui-shell.md` (§7 states, §9 untrusted text, §10 a11y), DECISIONS #34 (no context in commands), #36 (SVG icons only), #40 (confirm style; superseded for CS-22 by the 2026-11-16 ruling: Confirm only).

Copy convention: text in `monospace` below is exact UI text unless marked `{…}` (value) or *(backend)* (static message produced by the backend / `errorText`, not invented here).

## 1. Placement

```
+---------------------------------------------------------------------------------------+
| Deployments  3 items          [ Rollout… ]                          (toolbar, selected)|
+----------------------------------------------------------+----------------------------+
| Name        Namespace  Ready  Up-to-date  Age            | ROLLOUT PANEL 430px        |
| shop-api *  shop       3/3    3           21d  <-sel     | (docked beside the table,  |
| shop-web    shop       2/2    2           21d            |  inside the ResourceTable  |
| ledger      shop       1/1    1           40d            |  area; see Q2)             |
+----------------------------------------------------------+----------------------------+
```

Nodes toolbar: `[ Cordon… ] [ Drain… ]` or `[ Uncordon… ] [ Drain… ]`. Buttons are the same neutral style as CS-12 `ResourceActions`; order = Cordon/Uncordon, Drain. Dialogs are centered modals (`MutationDialog` shell): Undo/Cordon/Uncordon `w-[30rem]`, Drain `w-[40rem]`, `max-h-[85vh]` scroll, backdrop click does NOT close.

## 2. Rollout panel

```
+--------------------------------------------------------------+
| ROLLOUT  shop-api                                        [x] |  header: kind label (faint, uppercase) + name (mono) + close
+--------------------------------------------------------------+
| STATUS                                                       |
| ( Rolled out )                                               |  badge: tone ok|progress|warn|muted (text + colour)
|                                                              |
| HISTORY                                                      |
| Not allowed: RBAC denies patch deployments in namespace shop |  only when undo is denied
| Rev  Created           Images                Cause     Action|
| #4   2026-11-16 09:12  …/shop/api:1.8.2      bump api… Current     <- current marker, no button
| #3   2026-11-12 14:03  …/shop/api:1.8.1      —         [Undo to]
| #2   2026-11-02 08:47  …/shop/api:1.8.0      enable…   [Undo to]
|                        …/mesh/envoy:1.31                            <- images one per line (max 16 per revision)
| #1   2026-10-26 10:20  …/shop/api:1.7.9      —         [Undo to]
| Newest first, up to 50 revisions. Updates every 2 s while   |
| this panel is open.                                          |
+--------------------------------------------------------------+
```

Row order of the panel: header → STATUS (badge, then paused note if any) → HISTORY (denied reason, table, footnote). Table columns exactly: **Rev** (`#<n>`, mono) · **Created** · **Images** (mono, one per line) · **Change cause** (`—` when absent, truncated by the backend at 256 chars) · **Action**.

| Element | Text / rule |
|---|---|
| Badge | `rolloutBadge`: `Rolled out` · `Rolling out: {message}` · `Stalled: {message}` · `Paused` · `Not tracked (OnDelete)` |
| Paused note (Deployment only) | `Deployment is paused. Resume it outside k8x before undoing (pause and resume are not part of k8x yet).` Undo to buttons disabled, `aria-label="Undo to revision {n} (Deployment is paused)"` |
| Denied | reason line `opsAccessReason("undo", …)`; buttons disabled, `aria-describedby` the reason |
| Undo to button | `aria-label="Undo to revision {n}"`; absent on the current row |
| Truncated | extra line `Showing the newest 50 revisions.` |
| History loading | 3 skeleton rows, `aria-busy="true"` on the region; status badge shown as soon as its own request returns |
| History error | `role="alert"`: `Could not load the revision history.` + `Retry` button *(message from IpcError kind: timeout, forbidden, too large — backend static text)* |
| Status error (poll) | keep last badge, append `(update failed, retrying)` in `faint`; no alert (transient) |
| Empty history | `No revisions found.` |
| Not supported / mock | panel is not reachable (no toolbar button); mock mode shows the toolbar button disabled with `Workload operations need the k8x desktop app.` |

Polling pauses while `document.hidden`. History refreshes after a successful undo (the old revision disappears, a new current revision appears).

## 3. Undo confirm dialog

```
+-------------------------------------------------------------+
| Undo Rollout                                                |  h2
| Undo Deployment shop-api in namespace shop on context       |  summary (undoSummary), font-medium, aria-describedby
| staging-eu to revision 3 (registry.example.com/shop/api:1.8.1)
|  • The pod template is replaced with the one from revision 3;
|    a new rollout starts and pods are replaced one by one    |  blast list
|  • Replica count and other settings are not changed         |
|  • An autoscaler or GitOps tool may change it back          |
| Checked with a server dry-run. Review expires {n} s after   |
| preparing.                                                  |
|                                           [Cancel] [ Undo ] |
+-------------------------------------------------------------+
```

Phases: `preparing` (skeleton, Confirm `Preparing…` disabled) → `ready` (Confirm `Undo`) → `executing` (Confirm `Undoing…`, Cancel disabled) → `done` (`Rollout of {name} to revision {n} started.`, only Close) | `error` (alert + Close + `Review again`). Order of fields: heading, summary, blast list, dry-run line, footer. No typed field, no checkbox. Same phase machine and testids as CS-12 `MutationDialog` (extend its shell; do not fork).

Error texts *(backend)*: revision missing / not owned / same as current, paused, template too large, API rejections. Dry-run failure heading text in the alert: the static message; below it nothing else.

## 4. Cordon / uncordon dialogs

```
+-------------------------------------------------------------+
| Cordon Node                         (Uncordon Node)         |
| Cordon node node-a.example.com on context staging-eu        |  cordonSummary
|  • New pods will not be scheduled on this node              |  uncordon: • The node accepts new pods again
|  • Pods already running on it are not affected              |
| Checked with a server dry-run. Review expires {n} s after   |
| preparing.                                                  |
|                                      [Cancel] [ Cordon ]    |  Confirm: Cordon / Uncordon; busy: Cordoning… / Uncordoning…
+-------------------------------------------------------------+
```

Done text: `Node {name} is cordoned.` / `Node {name} is schedulable again.` Phases and errors as §3. The node is a cluster-scoped target: the summary has no namespace.

## 5. Drain dialog

### 5.1 Layout rules

Fixed block order in every phase (blocks absent when not applicable): **heading → context block → summary sentence → cordon note → options → blocker alert + hints → pod groups → PDB summary → freshness note → footer**.

Context block (always the 2nd element once a plan exists; plain text, mono):

```
Context  staging-eu
Cluster  staging-eu.example.com
Node     node-a.example.com
```

(`Cluster` is the connection's display name/server host already available to the window; no new IPC.)

### 5.2 Phase 1 — options + preparing (opens here; prepare runs with defaults at once)

```
+---------------------------------------------------------------------------+
| Drain Node                                                                |
| Drain node node-a.example.com on context staging-eu                       |
| +- OPTIONS (ALL OFF BY DEFAULT) --------------------------------------+   |
| | Time budget (seconds, 1–1800)  [ 300 ]                                |   |
| |   Stops retrying and ends the drain after this long. The node stays   |   |
| |   cordoned.                                                           |   |
| | [ ] Force                                                             |   |
| |   Also evicts pods that no controller manages. They are deleted and   |   |
| |   will not be recreated.                                              |   |
| | [ ] Delete emptyDir data                                              |   |
| |   Also evicts pods that use emptyDir volumes. Data in those volumes   |   |
| |   is lost.                                                            |   |
| +-----------------------------------------------------------------------+   |
| ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ skeleton                                    |
|                                                  [Cancel] [ Preparing… ]  |
+---------------------------------------------------------------------------+
```

Option rules: checkboxes default **off**; each has a visible `<label>` and its risk sentence linked by `aria-describedby`; Time budget is `type="text" inputMode="numeric"`-style numeric field, valid 1..=1800, invalid ⇒ inline `Enter a whole number from 1 to 1800.` (`role="status"`) and no prepare. Changing any option (checkbox change, budget on blur/Enter) starts a **new prepare** (new drain id); Confirm is disabled and the preview is replaced by the skeleton until it returns. Old tickets are simply abandoned (they expire; Q4).

### 5.3 Phase 2 — preview (nothing blocked)

```
+-----------------------------------------------------------------------------+
| Drain Node                                                                  |
| Context  staging-eu / Cluster  staging-eu.example.com / Node  node-a.example.com
| Drain node node-a.example.com on context staging-eu: 4 to evict, 3 skipped, 0 blocked
| [note] The node will be cordoned first. It stays cordoned after the drain,  |
|        whatever the outcome.        (or: This node is already cordoned.)    |
| OPTIONS …  (as 5.2, editable)                                               |
| +- WILL BE EVICTED (4) ------------------------------------------------+   |
| | shop/shop-api-7d9c4-x1                                         evict   |   |
| |   will be evicted (a PodDisruptionBudget blocks it right now; k8x retries)|  <- warn colour
| | shop/shop-web-5f6b8-k2                                         evict   |   |
| |   will be evicted                                                      |   |
| | batch/report-cache-0                                           evict   |   |
| | tools/debug-shell                                              evict   |   |
| +- SKIPPED (3) ---------------------------------------------------------+   |
| | kube-system/kube-proxy-q8z2d                                   skip    |   |
| |   skipped (DaemonSet pod)                                              |   |
| | kube-system/etcd-node-a                                        skip    |   |
| |   skipped (static pod)                                                 |   |
| | shop/shop-old-9c8d7-zz                                         skip    |   |
| |   skipped (already terminating)                                        |   |
| +------------------------------------------------------------------------+   |
| PodDisruptionBudgets: 1 of 4 pods are blocked by a budget right now; k8x    |
| retries with backoff until the time budget ends.                            |
| Checked with a server dry-run. Review expires {n} s after preparing. The pod|
| list is fixed at review time; pods that arrive later are not touched.       |
|                                                    [Cancel] [ Drain ]       |
+-----------------------------------------------------------------------------+
```

Group order: **Blocked** (if any) → **Will be evicted** → **Skipped**. Within a group, listing order from the plan (the order `execute` evicts in). Per-pod line = `drainPodLine(pod)` minus its `ns/name — ` prefix, shown under the mono `ns/name`; the right cell is one of `evict` / `skip` / `blocked` (text, not colour only). PDB summary: `PodDisruptionBudgets: {n} of {evictCount} pods are blocked by a budget right now; k8x retries with backoff until the time budget ends.` or `PodDisruptionBudgets: no budget blocks an eviction right now.` If any `pdb == unknown`, append ` {m} pod(s) could not be checked.` Counts line: `Drain node {node} on context {ctx}: {evict} to evict, {skip} skipped, {blocked} blocked`.

Pod names/namespaces are cluster text: text nodes, wrapped with `overflow-wrap:anywhere`; 200-pod maximum keeps the list inside the dialog scroll (no virtualization).

### 5.4 Phase 2b — blocked

Same as 5.3 plus, between the options and the groups:

```
| [alert role=alert] ⚠ 2 pod(s) block this drain. Drain is unavailable until they are unblocked.
|  • batch/report-cache-0 uses emptyDir — enable "Delete emptyDir data" to evict it (its data is lost)
|  • tools/debug-shell is not managed by a controller — enable "Force" to evict it (it will not be recreated)
| +- BLOCKED (2) ---------------------------------------------------------+
| | batch/report-cache-0                                          blocked  |
| |   blocked (uses emptyDir; needs Delete emptyDir data)                  |
```

`Drain` is disabled (`aria-describedby` = the counts sentence). The hints are `drainBlockerHints` verbatim. Ticking `Force` re-prepares; remaining blockers stay listed; when `blocked == 0`, the alert disappears and `Drain` enables. Focus stays on the checkbox that was toggled through the re-render.

### 5.5 Phase 3 — progress

```
+-----------------------------------------------------------------------------+
| Drain Node                                                                  |
| (context block)                                                             |
| Draining node node-a.example.com: 1 of 4 pods done        <- aria-live text |
| Time budget 300 s · elapsed 12 s                                            |
| +- EVICTIONS (4) -------------------------------------------------------+  |
| | shop/shop-api-7d9c4-x1   Blocked by a PodDisruptionBudget — retry 2     |  |
| | shop/shop-web-5f6b8-k2   Pending                                        |  |
| | batch/report-cache-0     Pending                                        |  |
| | tools/debug-shell        Pending                                        |  |
| +- SKIPPED (3) ---------------------------------------------------------+  |
| | …                                                         skipped       |  |
|                                            [ Cancel drain ] [ Draining… ]   |
+-----------------------------------------------------------------------------+
```

Heading line states: `Cordoning node {node}…` (before `Cordoned`) → `Draining node {node}: {done} of {total} pods done` → `Cancelling… the current request finishes, then the drain stops.` Options are replaced by the context block and are not shown while running. Per-pod status text: `Pending` · `Evicting…` (first pod without result after `Cordoned`) · `Blocked by a PodDisruptionBudget — retry {attempt}` (from `PodRetrying`) · `Evicted` · `Already gone` · `Skipped: pod was replaced` · `Failed` · `Not attempted`. Each status is text first; colour (ok/warn/err/faint) only reinforces.

`Cancel drain` calls `node_drain_cancel`; no confirmation step (cancel is the safe direction). It becomes `Cancelling…` and disabled until `Finished` arrives. The Confirm slot shows a disabled `Draining…`.

### 5.6 Phase 4 — summary

```
+-----------------------------------------------------------------------------+
| Drain Node                                                                  |
| (context block)                                                             |
| Drain cancelled: 1 evicted, 3 not evicted. Node stays cordoned.  <- drainSummaryText, focused, role=status
| [note warn] You cancelled. No further pods were evicted. The node is still  |
|             cordoned; uncordon it if you do not plan to continue.           |
| +- RESULTS (4) ---------------------------------------------------------+  |
| | shop/shop-api-7d9c4-x1   Blocked by a PodDisruptionBudget · 3 attempts  |  |
| | shop/shop-web-5f6b8-k2   Not attempted                                  |  |
| | …                                                                       |  |
|                          [Review again] [ Uncordon… ] [ Close ]             |
+-----------------------------------------------------------------------------+
```

Sentence = `drainSummaryText(summary)` exactly. Extra note by state:

| State | Extra note (warn) |
|---|---|
| completed | none (sentence in ok colour); no Review again |
| incomplete | `Some pods were not evicted. They keep running on the node.` |
| cancelled | `You cancelled. No further pods were evicted. The node is still cordoned; uncordon it if you do not plan to continue.` |
| timedOut | `The time budget ended while a PodDisruptionBudget was still blocking. Pods not evicted keep running on the node.` |
| aborted, cordoned | `The cluster refused an eviction (permission), so nothing more was sent.` |
| aborted, not cordoned | none (sentence already says nothing was evicted) |

Result labels: Evicted · Already gone · `Skipped: pod was replaced` · `Blocked by a PodDisruptionBudget` · Failed · Not attempted; ` · {n} attempts` when attempts > 1. `Uncordon…` closes this dialog and opens the §4 uncordon dialog for the same node (existing IPC). `Review again` runs a new prepare from the options screen (a drain run can never be repeated from the old ticket).

### 5.7 Error phase (prepare/execute failed before or without a summary)

`role="alert"` block with the backend's static error, buttons `Close` and `Review again`. Fixed extra sentence when the failure happened after Confirm and no `Finished` was received: `The drain may have started. Check the node before trying again.` (Q7).

### 5.8 Copy table for every message

| Situation | Text |
|---|---|
| Heading | `Drain Node` |
| Intro (before plan) | `Drain node {node} on context {ctx}` |
| Cordon note | `The node will be cordoned first. It stays cordoned after the drain, whatever the outcome.` / `This node is already cordoned.` |
| Time budget label | `Time budget (seconds, 1–1800)` |
| Time budget hint | `Stops retrying and ends the drain after this long. The node stays cordoned.` |
| Force | label `Force`; hint `Also evicts pods that no controller manages. They are deleted and will not be recreated.` |
| emptyDir | label `Delete emptyDir data`; hint `Also evicts pods that use emptyDir volumes. Data in those volumes is lost.` |
| Options legend | `Options (all off by default)` |
| Blocked alert | `{n} pod(s) block this drain. Drain is unavailable until they are unblocked.` |
| Freshness | `Checked with a server dry-run. Review expires {expiresInSecs} s after preparing. The pod list is fixed at review time; pods that arrive later are not touched.` |
| Confirm | `Drain` · preparing `Preparing…` · running `Draining…` |
| Cancel (before run) | `Cancel` ; during run `Cancel drain` → `Cancelling…` |
| Ticket expired / unknown | `This review expired or is no longer valid. Review it again to confirm.` + `Review again` |
| Too many pods | *(backend "too many")* + `This node has more than 200 pods. Use kubectl drain for it.` |
| Already running | *(backend "already running")* |
| Keyboard hint on Esc while running | `A drain is running. Use Cancel drain to stop it; Esc does not close this window.` |
| Mock mode | `Workload operations need the k8x desktop app.` |

## 6. Keyboard and accessibility

- All four dialogs: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` = h2, focus trapped, focus returns to the opener (the toolbar button, or the row when the button no longer exists, e.g. Cordon → Uncordon swap). Backdrop click does nothing.
- **Initial focus**: the Cancel button of every confirm and preview state (the safe default, as CS-12). Skeleton phases: focus Cancel.
- **Tab order (Drain, preview)**: Time budget → Force → Delete emptyDir data → Cancel → Drain (disabled controls are skipped). DOM order = visual order.
- **Esc**: undo/cordon/uncordon/drain-preview/drain-summary/error ⇒ closes (a prepared-but-unconfirmed ticket is left to expire). **During a running drain Esc does nothing** except announce and reveal the hint `A drain is running. Use Cancel drain to stop it; Esc does not close this window.` Enter on `Cancel drain` cancels. Closing the window cancels the drain (backend).
- **Live regions**: one visually hidden `role="status" aria-live="polite" aria-atomic` region per dialog. Announcements: `Preview ready. {n} pods will be evicted. Confirm is available.` / `Preview ready. {n} pods are blocked; enable the matching option.` · `Drain started. Cordoning the node.` · `Node cordoned.` · `Evicted {name}.` (one per pod) · `Pod {name} is blocked by a PodDisruptionBudget. Retry {n}.` · `Cancelling the drain.` · final `drainSummaryText`. Pod rows themselves are not live (avoids double announcement); the elapsed clock is not live.
- Errors: `role="alert"`, focus moved to the alert (as CS-12). The blocked alert is `role="alert"` but focus stays on the toggled checkbox.
- `aria-busy="true"` on the dialog while preparing/executing a one-request action.
- Status is never colour-only: every state has a text label; the PDB warning line has the words "PodDisruptionBudget".
- Reduced motion: skeleton shimmer off under `prefers-reduced-motion`.
- Dark and light themes via the existing CSS variables; contrast follows the existing tokens (no new colours).
- No keyboard shortcut opens any CS-22 dialog (D12 / merged guard test).

## 7. Spec conflicts / open questions

Nothing below adds an IPC command or field; each item lists the recommended answer.

| # | Conflict / question | Recommended answer |
|---|---|---|
| Q1 | `resource.rolloutUndo` (args `TARGET_ARGS`) carries no revision, but undo needs one. | Palette/command opens the rollout panel for the selected workload (same as the toolbar **Rollout…** button); the revision is always chosen from a history row. Toolbar button is labelled `Rollout…` although `opsActionsFor` returns `"undo"` (gate on `undo` access only for the Undo-to buttons, not the panel). |
| Q2 | Where does the rollout panel live before CS-21 owns the app right zone? | A local docked panel inside the `ResourceTable` region (right of the table, 430 px, closes with its X / Esc when focused). In 22-6 the same component becomes an Inspector section. 22-4 must not touch the app's right zone. |
| Q3 | `blocked_count` vs PDB: design says the ticket exists only when `blocked_count == 0`, and `drainPodLine` renders a PDB-blocked pod as "will be evicted … k8x retries". Does a PDB `Blocked` dry-run count in `blocked_count`? | No: `blocked_count` counts only `BlockedUnmanaged` / `BlockedEmptyDir`; a PDB 429 is a retry, not a blocker (otherwise the PDB retry row could never be reached). 22-3 should pin this in a test; the UI relies on `drainId != null`, not on its own count. |
| Q4 | `DrainSession::revoke` exists but no IPC exposes it; each option toggle and each closed preview leaves a ticket. | Accept: UI uses only the newest ticket, per-window cap (2) evicts the oldest, TTL 300 s clears the rest. Add a revoke IPC only in a follow-up. |
| Q5 | Events carry no timestamps or remaining budget. | Show a client-side `elapsed` clock only (label says "elapsed"); never claim a remaining time or a next-retry time. |
| Q6 | `PodRetrying` gives `attempt` only; the backoff delay (1 s … 16 s) is not in the event. | Row text is `retry {attempt}` without a delay. (The mockup prints `next in N s`, which is a deviation; see report.) |
| Q7 | `node_drain_execute` can fail with an `IpcError` and no `Finished` (window/channel dropped, ticket refused, backend error mid-run). Is the node cordoned? | Unknown to the UI. Show the error plus `The drain may have started. Check the node before trying again.` and offer `Review again` / `Close`. |
| Q8 | "Evicting…" has no event (only `Started`, `Cordoned`, `PodRetrying`, `PodDone`, `Finished`). | Infer: the first evictable pod without a result after `Cordoned` is `Evicting…`; the rest `Pending`. |
| Q9 | `PdbPreview::Unknown` has no pinned line in `drainPodLine`. | Per-pod line unchanged ("will be evicted"); the PDB summary appends `{m} pod(s) could not be checked.` |
| Q10 | Time budget editing triggers a new prepare; does `timeoutSecs` need a new ticket? It is part of `options`, which execute takes from the ticket. | Yes, new prepare on commit (blur/Enter); simplest and consistent with the checkboxes. |
| Q11 | Uncordon after a drain from the summary dialog. | Reuse the existing cordon/uncordon prepare/execute flow (new dialog, Confirm only). No new command. |
| Q12 | "Row actions" in the task brief; CS-12 has toolbar + inspector header only. | Toolbar acting on the selected row (no per-row buttons, no context menu). Revisit when CS-21 lands. |
| Q13 | Cluster display name for the context block: only `Context` is formally pinned (DECISIONS #34). | Show the cluster entry already known to the window (display name / server host). If not available in the connection state, show `Context` + `Node` only and drop the `Cluster` row. |
| Q14 | Rollout history for a StatefulSet/DaemonSet shows ControllerRevision data; `change-cause` is usually empty there. | Same table; `—` in Change cause. No special column. |
