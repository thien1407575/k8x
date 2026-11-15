# cs-12-mutations — Feature description

- Surfaces: UI (Tauri desktop app). No CLI (design D12). No MCP/ACP/agent path (D8, A1).
- Depends on: CS-09 (`ResourceRef`, ticket pattern, capped PATCH sender), CS-11 (SSAR preflight pattern), CS-08a (`rowKeys`: `Delete`/`Backspace` never act), CS-16a (command registry).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces, §3–§4), `tasks.md`; tests:
  `crates/k8x-kube/tests/mutation.rs` (26), `ui/src/lib/mutation/mutation.test.ts` (9),
  `ui/src/components/mutation/MutationDialog.test.tsx` (11), `ui/src/components/mutation/ResourceActions.test.tsx` (4),
  `ui/src/App.mutation.test.tsx` (2), `ui/src/lib/commands/registry.test.ts` + `registry.goto.test.ts` (4 new/evolved).

## 1. Goal

From the k8x window the user can **delete** an object (and **force delete** a pod), **scale** a workload and **restart** a workload on the cluster
that window is connected to, after seeing exactly what will be sent (server-side dry-run) and confirming it in a
dialog. Buttons for actions the user's RBAC denies are disabled with the exact missing verb/resource, instead of failing
later or being hidden.

## 2. Users & entry points

- Who: cluster operator / developer using the desktop window. **Not** an AI agent: `resource.delete|scale|restart`
  are `mutating: true`, `agentAllowed: false` (design D8).
- Entry points (design D7, §4.4, §4.5):
  - `ResourceActions` buttons `Delete…` / `Scale…` / `Restart…` in the **pod Inspector header** (pods: `Delete…` only) and in the **generic `ResourceTable` toolbar** for the selected row.
  - Command ids `resource.delete` "Delete Resource…", `resource.scale` "Scale Workload…", `resource.restart` "Restart Workload…" (args `{gvr, namespace, name}`), dispatched by the buttons with `source: "menu"`. **No keybinding**; not in the palette (commands with required args are not listed).
  - IPC (frozen, design §3.2): `resource_mutation_access`, `resource_mutation_prepare`, `resource_mutation_execute`.

## 3. Behaviour

Support matrix (design D3–D5, `supports`): delete = any **namespaced** object; scale = `apps/v1` deployments/statefulsets/replicasets;
restart = `apps/v1` deployments/statefulsets/daemonsets. Cluster-scoped targets: no action at all.

### Backend (Zone B, 12-1)

B1. Given any target, when `supports`/`actionsFor` is asked, then delete needs a namespace, scale/restart need the exact `apps/v1` GVRs, `extensions/v1beta1` and `apps/v1beta2` lookalikes get delete only, cluster-scoped gets nothing. → test: `supports_matrix`, `actionsFor mirrors the backend supports matrix`
B2. Given a prepare request with a blank/oversized `clusterId`, an invalid `target`, a missing namespace, an unsupported action, `replicas > 1000` or a `clusterId` different from the owner's, when prepare/access runs, then it is refused naming the field and **zero requests** are sent. → test: `prepare_validation_refuses_before_any_request`
B3. Given a pod, when access is checked, then exactly one SelfSubjectAccessReview (`delete pods`, ns, name) is sent; scale/restart are `notApplicable` with no request. → test: `access_pod_sends_one_exact_ssar`
B4. Given a deployment/statefulset, when access is checked, then three reviews are sent: `delete <res>`, `patch <res>` subresource `scale`, `patch <res>`. → test: `access_deployment_reviews_delete_scale_subresource_and_patch`
B5. Given an access review that fails (non-2xx, timeout, undecodable, > 64 KiB, missing `allowed`), then that action is `unknown` — never an error — and the UI keeps the button enabled with an "unverified" note; `allowed:false` is `denied`. → tests: `access_review_failures_are_unknown_never_errors`, `ResourceActions › unknown or failed checks fail open with a note`
B6. Given a denied action, then its button is disabled and the reason `Not allowed: RBAC denies <delete <res> | patch <res>/scale | patch <res>> in namespace <ns>` is visible next to it (never hidden). → tests: `ResourceActions › a denied action is disabled with its visible static reason`, `access reasons name the exact verb, resource and namespace`, `App — mutations › a denied delete is disabled with its reason; no keyboard path reaches a mutation`
B7. Given a delete request, when prepare runs, then one capped GET (narrow decode) is followed by one server dry-run `DELETE` whose `DeleteOptions` carry `propagationPolicy:"Background"` and `preconditions.uid` from the GET, then a confirm ticket is issued. → test: `prepare_delete_pod_reads_then_dry_runs_with_uid_precondition`
B8. Given an object that already has a `deletionTimestamp`, then the plan has `terminating: true` (UI line "Already being deleted"). → tests: `prepare_marks_a_terminating_object`, `blast radius lines, in order, only when they apply`
B9. Given a valid ticket, when `execute` is called with only `{clusterId, confirmId}`, then the reviewed request is sent once **without** the dry-run flag and the ticket is consumed. → test: `execute_delete_sends_the_reviewed_request_once_without_dry_run`
B10. Given a Secret target, then delete works but the GET never reads `data` values. → test: `secret_delete_never_reads_values`
B11. Given scale to N (0..1000), then a merge-patch `{"spec":{"replicas":N}}` is sent to the `/scale` subresource (dry-run first with `dryRun=All`); `currentReplicas` comes from the GET; N = 0 is allowed. → tests: `scale_merge_patches_the_scale_subresource`, `scale_to_zero_is_allowed_and_reads_current_replicas`
B12. Given a restart, then a strategic-merge patch sets only `spec.template.metadata.annotations["kubectl.kubernetes.io/restartedAt"]` to a UTC RFC 3339 timestamp taken once at prepare and replayed byte-for-byte on execute. → test: `restart_strategic_merge_patches_the_template_annotation`
B13. Given a paused Deployment, when restart is prepared, then it is refused (message contains "paused") after the GET with no dry-run. → test: `restart_refuses_a_paused_deployment_after_the_get`
B14. Given a ticket, then it only works for the window + cluster + connection (and epochs) that prepared it; refusals send nothing and keep the ticket; unknown/foreign/expired ids give one static message containing "confirm". → test: `confirm_is_bound_to_window_cluster_and_connection`
B15. Given tickets, then TTL is 120 s, at most 4 per window and 16 per process (oldest evicted), and they are dropped on window close/reload and cluster disconnect/reconnect. → test: `confirm_expiry_caps_and_cleanup`
B16. Given a dry-run that fails (403/404/409/422/other, timeout, over-cap), then the error is static/token-only (server `message` never echoed) and **no ticket** is issued. → test: `dry_run_errors_are_static_and_issue_no_ticket`
B17. Given an execute that hits 409 (uid precondition, object recreated), then the error is `Conflict` with `OBJECT_CHANGED_HINT`, static, and the ticket is consumed. → test: `execute_conflict_is_static_and_consumes_the_ticket`
B18. Given oversized or slow responses (GET > 4 MiB, bodies > caps, SSAR > 64 KiB, stalled server), then the request is bounded and fails with a static error. → test: `oversized_and_slow_responses_are_bounded`
B19. Given the frozen constants and wire shapes, then they equal design §3.1 (e.g. `{"type":"scale","replicas":3}`, `access` values `allowed|denied|unknown|notApplicable`). → test: `frozen_constants_and_wire_shapes`
B20. Given a kind cluster, then scale, restart and delete (+ uid precondition 409) work end to end. → tests: `e2e_kind_mutation_scale_deployment`, `e2e_kind_mutation_restart_deployment`, `e2e_kind_mutation_delete_pod_and_uid_precondition` (evidence EVD-cs-12-1)

### UI adapter and registry (Zone C, 12-2)

B21. Given a `gvr` key, then `targetFromGvr` parses `v/r` and `g/v/r` and returns `null` for any other shape; `requiredPhrase` = `delete` for delete (`null` when the skip option is off), `force delete` for force delete (always, whatever the option), `null` for scale (incl. 0) and restart; `supportsForceDelete` = namespaced `v1/pods` only; summaries are `Delete <Kind> <name> in namespace <ns> on context <ctx>`, `Scale … on context <ctx> from <cur> to <n> replicas`, `Restart …`; done text `Deleted` / `Scaled` / `Restart requested`. `Force delete <Kind> <name> in namespace <ns> on context <ctx>`; done text `Deleted` also for force. → tests: `targetFromGvr parses core and grouped keys; rejects malformed ones`, `typed phrases: the literal words, delete skippable, force never`, `force delete is offered for namespaced core v1 pods only`, `summary and done texts`
B22. Given mock mode (no Tauri), then access is `allowed` per `actionsFor` else `notApplicable`, prepare/execute reject `{kind:"invalid", message:"Changing cluster objects needs the k8x desktop app."}` and no IPC is made; given Tauri mode, then the three adapters send exactly the frozen arguments and rethrow `IpcError` verbatim. → tests: `mock mode › access is allowed per actionsFor; …`, `tauri mode › sends exactly the frozen arguments, …`
B23. Given the registry, then `resource.delete|scale|restart` are the last 3 of 26 ids, category `Resource`, `mutating`, agent-forbidden, closed args, no CLI form, no key; an agent dispatch is refused. → tests: `registry.test.ts › the only mutating commands are …`, `› resource.delete / scale / restart: …`, `› only switchContext and toggleTerminal are closed to agents …`, `registry.goto.test.ts › adds no command and keeps switchContext the only agent-forbidden one`

### Dialog (Zone C, 12-2)

B24. Given Delete…, when the dialog opens, then it prepares once and shows context, namespace and kind/name as text plus the blast-radius lines. → test: `MutationDialog — delete › prepares once and shows context, namespace and kind/name as text plus the blast radius`
B25. Given the delete dialog (default `typedDeleteConfirm = true`), then the field labelled `Type delete to confirm` is shown and Confirm stays disabled until exactly `delete` (case-sensitive, untrimmed — not the object name) is typed; Confirm executes exactly once (double click ignored) and then shows `Deleted`. → test: `› Confirm needs the exact word delete, executes once, then shows Deleted`
B26. Given Cancel or Escape, then the dialog closes and nothing is executed. → test: `› Cancel and Escape close without executing`
B27. Given a prepare error, then an alert with the error text and no Confirm is shown; given an execute error, then the alert is shown, Confirm is gone/disabled and `Review again` runs a new prepare. → test: `› a prepare error is an alert with no Confirm; an execute error offers Review again`
B28. Given Scale…, then the dialog first asks for replicas, Review is enabled only for an integer 0..1000 and prepare happens only on Review, then it shows current → target; scale needs no typed phrase at any N (including 0): Confirm after the dry-run only. → tests: `scale and restart › scale: replicas → Review → …`, `› scale: out-of-range or non-integer counts never prepare; 0 is Confirm only`
B29. Given Restart…, then it prepares on open, confirms without a typed name, then shows `Restart requested`. → test: `› restart: prepares on open, confirm without typed name, then Restart requested` (no typed field)
B30. Given `ResourceActions` on a pod or workload, then buttons per `actionsFor` are disabled while the single access check is pending, enabled on `allowed`, a click reports the action; a cluster-scoped target renders nothing and sends no check. → tests: `ResourceActions › a pod gets only Delete…, enabled once access is allowed; click reports the action`, `› cluster-scoped targets render nothing and send no check`

### App wiring

B31. Given a pod Inspector, when Delete… is clicked, then one dialog opens for the window's connected cluster/context and the object is deleted only after `delete` is typed (App passes `typedDeleteConfirm = true` until CS-07). → test: `App — mutations › inspector Delete… opens the confirm for the window's cluster; executes only after typing delete`
B32. Given any selected row, then no keyboard path (`Delete`, `Backspace`, `Ctrl+D`, `Ctrl+K`, `Shift+D`) opens a dialog or mutates. → tests: `App — mutations › … no keyboard path reaches a mutation`, merged guard `App.inspector.test.tsx › no destructive or chord key does anything on a selected row` (unchanged)
B33. Given the generic `ResourceTable` with a selected row, then its toolbar shows the actions that `actionsFor` allows (a daemonset row has no `Scale…`); `Scale…` opens the dialog with the row's GVR and the window's cluster/context; the three handlers return `unavailable` and open nothing when no cluster is connected or the tab is pinned to another cluster. → **no acceptance test** (not pinned): implementer tests required by `tasks.md` DoD (a)(b)(c); manual evidence EVD-cs-12-3 (deferred pre-demo, DECISIONS #32)
B34. (manual) Given a denied/unknown access, a real delete/scale/restart and a terminating pod, then the GUI behaves per `ui-ux.md` §4. → manual: EVD-cs-12-3 (deferred pre-demo, DECISIONS #32)

### Ruling 2026-11-15 — option and force delete (DECISIONS #40)

B35. Given `typedDeleteConfirm = false`, then plain delete shows no phrase field and Confirm is enabled once the plan is ready; scale and restart are unchanged (Confirm only). → test: `MutationDialog — typed confirmation option and force delete › typedDeleteConfirm=false: …`
B36. Given a pod delete dialog, then a checkbox `Force delete (grace period 0)` is offered (not for any other target or kind); checking it runs a new prepare as `forceDelete` (dry-run first, new confirm id), shows `Force delete Pod …` + the grace-period blast line, and Confirm needs exactly `force delete`; unchecking returns to a normal delete review (new prepare) and the word `delete`. Confirm executes the current plan's ticket. → tests: `› pods offer Force delete: re-prepares as forceDelete and needs the phrase force delete`, `› unchecking Force delete goes back to a normal delete review and the word delete`
B37. Given `typedDeleteConfirm = false`, then force delete STILL needs exactly `force delete`; deployments/configmaps show no force option. → test: `› force delete always needs its phrase, even with the skip option on; other targets have no force option`
B38. Given a force-delete prepare on a pod, then one capped GET and one dry-run `DELETE` are sent with `gracePeriodSeconds: 0`, `propagationPolicy:"Background"`, `preconditions.uid` and `dryRun:["All"]`; wire `{"type":"forceDelete"}`; a non-pod force is refused (`IpcValidation` naming `action`) with zero requests. → tests: `prepare_force_delete_dry_runs_grace_zero_with_uid_precondition`, `force_delete_wire_kind_and_pods_only_matrix`, `force_delete_of_a_non_pod_is_refused_before_any_request`
B39. Given a normal-delete ticket and a force ticket in the same session, then each executes exactly what it was prepared as: the normal one never sends `gracePeriodSeconds`, the force one sends `0`; `MutationDone.action` reports which. → test: `the_force_flag_is_bound_to_the_ticket`

## 4. Flows

Main flow (delete / restart / scale > 0):
1. Select object (Inspector or table row) → `ResourceActions` checks access once (`resource_mutation_access`).
2. Click `Delete…`/`Scale…`/`Restart…` → registry dispatch (`source: "menu"`) → App opens one `MutationDialog`.
3. Delete/restart: dialog calls `resource_mutation_prepare` on open. Scale: user enters replicas, presses Review → prepare.
4. Plan shown (summary, blast radius, expiry). Delete: user types `delete` (skipped when `typedDeleteConfirm` is off). Pod only: user may tick `Force delete (grace period 0)` → new prepare → user types `force delete` (always). Scale and restart: Confirm only. Confirm → `resource_mutation_execute({clusterId, confirmId})`.
5. `status` shows `Deleted` / `Scaled` / `Restart requested`; `onDone`; user closes the dialog.

Alternative flows:
- Cancel / Escape at any time: no execute; an unused ticket expires (TTL 120 s) or is dropped by cleanup.
- Prepare fails (403/404/422/paused/timeout…): alert, no Confirm (B27).
- Execute fails or ticket expired/revoked: alert, Confirm gone, `Review again` → new prepare (B27).
- Window reloads / cluster disconnects or reconnects while the dialog is open: tickets are dropped (B15); Confirm then fails with "unknown or expired confirmation — review again".
- No cluster connected or tab stale: handler returns `unavailable`, nothing opens (B33).

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| access pending | `resource_mutation_access` in flight | buttons disabled | — |
| allowed | `allowed` | button enabled | — |
| denied | `denied` | button disabled + `Not allowed: RBAC denies …` text | — |
| unverified | `unknown` / access call rejected | button enabled + `resource-actions-unverified` note | — |
| not applicable | `notApplicable` / cluster-scoped | button not rendered (nothing for cluster-scoped) | — |
| preparing | prepare in flight | dialog with loading skeleton (ui-ux §4) | — |
| ready | plan returned | summary + blast radius + (typed name) + Confirm | — |
| executing | execute in flight | Confirm disabled, single request | — |
| done | execute ok | `mutation-status` text | — |
| error | any rejection | `mutation-error` alert (`errorText`) | `IpcError` kinds §6 |

## 6. Errors & messages

Rendered with the existing `errorText(IpcError)` (`ui/src/components/inspector/InspectorView.tsx:128`); the dialog test pins the
form `"<reason> — <hint>"` (e.g. `Forbidden — check RBAC: delete pods`). Source strings (design §3.1 Errors, §3.2):

| Condition | Kind / content |
|---|---|
| 403 | `k8s` Forbidden, hint names verb, resource, namespace |
| 404 | `k8s` NotFound, hint names resource and namespace (`map_kube_error`, `error.rs`; no verb) |
| 409 | `k8s` Conflict, hint = "the object changed since it was reviewed (updated, or deleted and recreated) — review again" |
| 422 | `k8s` "Invalid", static hint |
| timeout | `k8s` Unknown, "timeout" |
| GET over cap | `response too large`, no dry-run |
| paused Deployment | `IpcValidation` containing "paused" |
| unknown/foreign/expired ticket | `IpcValidation` containing "confirm" ("unknown or expired confirmation — review again") |
| connection replaced | `Invalid("cluster connection changed — review again")` |
| no connection | `NotFound` |
| mock mode | `invalid`: "Changing cluster objects needs the k8x desktop app." |

Server `message` text, bodies, URLs and tokens are never echoed (B16).

## 7. Security & privacy notes

- Untrusted: object names, kinds, owner references and error text from the cluster; IPC arguments from the webview. Rendered as text only; validated by `ResourceRef::validate` before any request (design T1).
- Execute carries no target/action/params — only the ticket (T3). Tickets are single-use, bound to window + cluster + connection + epochs, TTL 120 s, 4/window, 16/process.
- Delete uses a `uid` precondition; scale/restart have none (residual R2). RBAC display is fail-open and not the control (D2, R3).
- Limits: GET 4 MiB, response bodies 4 MiB (2xx drained) / 64 KiB (errors), SSAR 64 KiB, 15 s per request, 10 s per access check, replicas ≤ 1000.
- Never logged: bodies, URLs, tokens, object content. Secret values are never read. No agent/MCP/ACP path (R5).
- No new dependencies, no new setting.

## 8. Out of scope

Bulk/multi-select delete (design D9, Q2); force delete of non-pod kinds; cluster-scoped objects; persisted audit (D10, Q3); read-only profile enforcement (D11, waits for CS-07); CLI `k8x delete|scale|rollout restart` (D12); HPA detection (R4); any keybinding; palette entries for these commands; a "production-like context" extra confirm; agent/MCP exposure; Zone A code.

## 9. Spec conflicts / open questions

- **Q1, Q2 — RESOLVED 2026-11-15 (maintainer, DECISIONS #40).** Typed text is the word `delete` (not the name), skippable by option `typedDeleteConfirm` (default true; CS-07 setting `confirm.typedDelete`); scale (incl. 0) and restart: Confirm only; pod force delete (grace 0) in scope, always typing `force delete`; no prod-context special case; bulk delete out of scope.
- Resolved by spec-owner defaults (no longer open): **Q2** (bulk delete out of P1; force delete resolved above); **Q3** no persistent audit until `k8x-store` (in-memory registry audit + tracing only); **Q4** ticket TTL 120 s, 4/window, 16/process, replicas 0..1000. `design.md` §8 now records Q1/Q2 as resolved; Q3/Q4 stay as accepted defaults.
- `design.md` §4.5 says "modal `MutationDialog`"; the review round asks for inline/non-portal rendering unless clipped. `ui-ux.md` §2 follows the review round (see its §9).
- B33 and B34 have no acceptance test (only implementer tests / deferred video).
