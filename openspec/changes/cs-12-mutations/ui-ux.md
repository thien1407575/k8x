# cs-12-mutations — UI/UX

Sources: `design.md` §4 (frozen ids/strings), D6/D7/D8, `feature.md` (B-items), `docs/vi/design/ui-shell.md` §177/§208/§279 (D5 dialog, D6 disabled+reason, no direct key), §7 (state matrix), §9 (untrusted content),
`docs/agent/ui-quality-checklist.md` `[doc]` items. No IPC command or field outside `design.md` §3.2 (`resource_mutation_access|prepare|execute`, `MutationAccess`, `MutationPlan`, `MutationDone`).
Q1 (typed-name scope) is **pending the maintainer** — this document shows the `design.md` proposal (typed name for delete and scale-to-0; plain Confirm for scale > 0 and restart). Icons: inline SVG components only (`aria-hidden`, always with a text label; mockups write `(ic)`).

## 1. Placement

- **Pod Inspector header** (`InspectorView`, existing header row with Shell / copy-name / refresh): an additive actions slot renders `ResourceActions` for `v1/pods` → `Delete…` only (design §4.5).
- **Generic `ResourceTable` toolbar** (`resource-view` header row: title, scope, freshness, wide, refresh): `ResourceActions` for the **selected row** → `Delete…` (any namespaced kind), `Scale…` (deployments/statefulsets/replicasets), `Restart…` (deployments/statefulsets/daemonsets). Nothing is rendered when no row is selected or the kind is cluster-scoped.
- Click → registry dispatch `resource.delete|scale|restart` (`source: "menu"`) → App opens **one** `MutationDialog`.
- **No keybinding, not in the palette** (design D7/D8; `Delete`/`Backspace` on a row stay inert). Command ids: `resource.delete` "Delete Resource…", `resource.scale` "Scale Workload…", `resource.restart` "Restart Workload…".

## 2. Mockup

Dialog rendering: **inline, non-portal** — a layer inside the app root over the main zone (like CS-09 `ConfirmPanel`), `role="dialog"`, with a dim backdrop; switch to a portal only if an ancestor `overflow` clips it (open question 1). Modal is justified by ui-shell D5 (destructive dialog with typed name).

### 2.1 ResourceActions in the Inspector header (pod, allowed)
```
┌ InspectorView  id=inspector-view ─────────────────────────────────────────┐
│ pod/api-7d9f · ns shop    [(ic) Shell] [Copy name] [Refresh]              │
│                           ResourceActions  id=resource-actions            │
│                           [(ic) Delete…]   resource-action-delete         │
└───────────────────────────────────────────────────────────────────────────┘
```

### 2.2 ResourceActions in the ResourceTable toolbar (deployment row selected)
```
┌ resource-view ────────────────────────────────────────────────────────────┐
│ deployments · ns shop · 12 rows · updated 2s ago   [Wide] [Refresh]       │
│ ResourceActions (selected: deploy/web):                                   │
│  [(ic) Delete…] [(ic) Scale…] [(ic) Restart…]                             │
├───────────────────────────────────────────────────────────────────────────┤
│  NAME        READY   UP-TO-DATE   AGE                                     │
│ ▶web         3/3     3            4d      ← selected row                  │
│  api         2/2     2            9d                                      │
└───────────────────────────────────────────────────────────────────────────┘
```
A daemonset row shows `Delete…` and `Restart…` only. A row of a cluster-scoped kind shows nothing.

### 2.3 ResourceActions states
```
pending   [ Delete… ]disabled [ Scale… ]disabled [ Restart… ]disabled
          Checking permissions…                                  (role=status)

denied    [ Delete… ]disabled  [ Scale… ]  [ Restart… ]
          resource-action-delete-reason:
          Not allowed: RBAC denies delete deployments in namespace shop

unverified [ Delete… ] [ Scale… ] [ Restart… ]
          resource-actions-unverified: Permissions could not be checked — the server decides.
```

### 2.4 MutationDialog — Delete (D5), ready, typed name required
```
┌──────────────────────── backdrop (dim) ───────────────────────────────────┐
│ ┌ MutationDialog  id=mutation-dialog  role=dialog  aria-modal ──────────┐  │
│ │ Delete Pod                                                            │  │
│ │ mutation-summary (text):                                              │  │
│ │  Delete Pod web-0 in namespace shop on context kind-prod              │  │
│ │ mutation-blast  (one item per line, text):                            │  │
│ │  • Managed by StatefulSet web — it may be recreated                   │  │
│ │ Checked with a server dry-run. Review expires 120 s after preparing.  │  │
│ │                                                                       │  │
│ │ Type the name to confirm:  web-0          (mono, selectable)          │  │
│ │ [ mutation-confirm-name: ________________ ]                           │  │
│ │                                                                       │  │
│ │          [ Cancel ] mutation-cancel     [(ic) Delete ] mutation-confirm│  │
│ │                                          disabled until the name matches│ │
│ └───────────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────┘
```
Confirm label = the action ("Delete", "Scale", "Restart"), destructive tone (`--color-err`) for Delete and Scale to 0; accent (primary) for scale > 0 and Restart.

### 2.5 Delete — preparing (skeleton), typed name mismatch, executing, done
```
preparing   Delete Pod web-0                      (aria-busy)
            ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░   ← summary line skeleton
            ░░░░░░░░░░░░░░░░░░                ← blast lines skeleton
            Type the name to confirm:  web-0   [ ______ ] (disabled)
            [ Cancel ]                          [ Delete ] disabled: Preparing…

mismatch    [ mutation-confirm-name: web-O ]
            Name does not match.                   [ Delete ] disabled   (role=status)

executing   [ Cancel ]                              [ Deleting… ] disabled
done        mutation-status (role=status):  Deleted
            [ Close ]
```
Terminating variant (plan `terminating: true`): first blast line `Already being deleted`.

### 2.6 MutationDialog — Scale, step 1 (replicas input, nothing prepared yet)
```
│ Scale Workload                                                         │
│ Scale Deployment web in namespace shop on context kind-prod            │
│ Replicas (0–1000):  [ mutation-replicas: __ ]                          │
│ (invalid: "Enter a whole number from 0 to 1000.")                      │
│                    [ Cancel ]            [ Review ] mutation-review    │
│                                          disabled unless integer 0..1000│
```

### 2.7 Scale, step 2 — N > 0 (plain Confirm) and N = 0 (typed name)
```
N > 0   mutation-summary: Scale Deployment web in namespace shop on context
                          kind-prod from 3 to 5 replicas
        (no blast line)  Checked with a server dry-run. Review expires 120 s after preparing.
                    [ Cancel ]                       [ Scale ] mutation-confirm

N = 0   mutation-summary: Scale Deployment web … from 3 to 0 replicas
        mutation-blast:   • Scaling to 0 stops every pod
        Type the name to confirm: web   [ mutation-confirm-name: ______ ]
                    [ Cancel ]            [ Scale to 0 ] disabled until match
```
Current unknown (`currentReplicas` null): `… to 5 replicas`.

### 2.8 MutationDialog — Restart (plain Confirm; Q1 pending)
```
│ Restart Workload                                                       │
│ Restart Deployment web in namespace shop on context kind-prod          │
│ • Pods are replaced one by one according to the rollout strategy       │
│ Checked with a server dry-run. Review expires 120 s after preparing.   │
│                    [ Cancel ]                       [ Restart ] confirm │
│ done:  Restart requested                                [ Close ]      │
```

### 2.9 Errors
```
prepare error (mutation-error, role=alert) — no Confirm, no typed-name field
  Forbidden — check RBAC: delete pods
                    [ Close ]                              [ Review again ]

execute error — Confirm removed, typed-name cleared
  Conflict — the object changed since it was reviewed (updated, or deleted
  and recreated) — review again
                    [ Close ]       [ Review again ] mutation-retry
```
Mock mode (browser): `Changing cluster objects needs the k8x desktop app.` (alert, no Confirm).

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ResourceActions` (`ui/src/components/mutation/ResourceActions.tsx`) | `{clusterId, target, checkAccess?, onAction}`; default `mutationAccess` (`resource_mutation_access`) | one access check per target; buttons `resource-action-<kind>`, reason `resource-action-<kind>-reason`, note `resource-actions-unverified` (design §4.4) |
| `MutationDialog` (`.../MutationDialog.tsx`) | `{clusterId, contextName, target, kind, prepare?, execute?, onClose, onDone?}`; defaults `prepareMutation` / `executeMutation` | state machine + ids of design §4.3 |
| `mutation.ts` (`ui/src/lib/mutation/mutation.ts`) | design §4.1 | pure helpers + IPC adapters (no UI) |
| Inspector actions slot (`InspectorView.tsx`) | additive optional prop (e.g. `actions?: ReactNode`) | renders `ResourceActions` in the header row |
| Table actions slot (`ResourceTable.tsx`) | additive optional prop (selected-row actions) | renders `ResourceActions` for the selected row in the header row |
| Action icons (`ui/src/components/mutation/*`, optional) | none | inline SVG JSX, `aria-hidden`; text label always present |
| App wiring (`App.tsx`) | registry handlers | one dialog, `clusterId`/`contextName` of the window, stale-tab refusal |

New button style: only the destructive tone on Confirm for Delete / Scale to 0, reusing the existing `--color-err` token (no new token, no `index.css` change). All other buttons reuse the existing shell button styles.

## 4. States

- **loading (access):** buttons disabled + `Checking permissions…` (`role=status`); shown immediately.
- **loading (prepare):** skeleton shaped like summary + blast lines (§2.5), no centered spinner; Confirm disabled with text `Preparing…`.
- **empty:** `ResourceActions` renders nothing for a target with no actions (cluster-scoped) or when no row is selected. No dialog empty state.
- **populated:** summary + blast lines + expiry sentence + (typed-name field) + Confirm (§2.4–2.8). Name/namespace/context shown in full, wrapping (`overflow-wrap: anywhere`), mono for names; never truncated in the dialog (the user must read and type the exact name).
- **denied:** disabled button + visible reason text (§2.3), never hidden (D6).
- **unverified:** enabled + note (§2.3).
- **error per `IpcError` kind** (rendered by `errorText`; pinned form `<reason> — <hint>`):

| Kind / cause | Text (source) | Action |
|---|---|---|
| `k8s` 403 | `Forbidden — <hint naming verb, resource, namespace>` | Close, Review again |
| `k8s` 404 | `NotFound — <hint>` | Close, Review again |
| `k8s` 409 (execute) | `Conflict — the object changed since it was reviewed …` | Review again |
| `k8s` 422 | `Invalid — <static hint>` | Close |
| timeout | `Unknown — timeout` | Review again |
| `invalid` paused | message containing "paused" | Close |
| `invalid` ticket | `unknown or expired confirmation — review again` | Review again |
| `invalid` connection changed | `cluster connection changed — review again` | Review again |
| `notFound` no connection | `errorText` of the error | Close |
| mock mode | `Changing cluster objects needs the k8x desktop app.` | Close |

- **disconnected / context switched / stale tab:** handler returns `unavailable`; **no dialog opens**. If the cluster disconnects while the dialog is open, tickets are dropped by the backend and Confirm fails with the "unknown or expired confirmation" row above.
- **denied after dialog opened:** the dry-run hits the API server, so the 403 appears as a prepare error (§2.9) — no Confirm is ever offered.
- **long data:** names ≤ 253 chars wrap; blast lines ≤ 3; no list virtualization needed. The `ResourceTable` itself is unchanged.

## 5. Interaction

- **Mouse:** click action button → dialog. Backdrop click does **not** close (avoid accidental dismissal during typing). Double-click on Confirm executes once (pinned).
- **Keyboard (all reachable):** action buttons are ordinary tab stops in the header/toolbar; `Enter`/`Space` activates. No shortcut for the commands themselves (D7). In the dialog `Escape` = Cancel (pinned); `Enter` in `mutation-confirm-name` does **not** submit (Confirm must be pressed) — open question 4.
- **Focus order in dialog:** [typed-name or replicas field] → Cancel → Review/Confirm (→ Review again). Tab/Shift+Tab are trapped inside the dialog.
- **Initial focus:** while preparing, the dialog container (`tabIndex=-1`, `aria-busy`); when the plan is ready: the typed-name field if required, otherwise **Cancel** (never the primary Confirm); scale step 1: the replicas field; error: the alert region, then Review again.
- **Focus return:** on close, focus returns to the button that opened the dialog; if it no longer exists (object deleted, row gone), focus goes to the Inspector/table container.
- **After delete:** the dialog shows `Deleted`; the Inspector tab is not closed by this change — it keeps showing the live pod (terminating) per existing Inspector behaviour (open question 3).
- **Selection:** unchanged; `ResourceActions` follows the table's single selected row. Context menu: none added.
- **Hover / focus-visible / active / disabled** for every control: reuse the shell button states; focus-visible ring on all; disabled controls always have visible adjacent reason text (denied reason, `Checking permissions…`, `Preparing…`, `Name does not match.`, replicas hint).
- **Motion:** none required; state changes are instant. If the implementer adds a fade it is 150–250 ms and the state change stays visible under `prefers-reduced-motion`.

## 6. Accessibility

- Dialog: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` = title, `aria-describedby` = `mutation-summary`; Escape closes.
- `mutation-status` and `Checking permissions…`: `role="status"`; `mutation-error`: `role="alert"`.
- Typed-name field: visible `<label>` containing the expected name; `aria-invalid` while it does not match.
- Disabled reason is visible text associated via `aria-describedby` (not tooltip-only).
- No colour-only meaning: destructive Confirm also carries the label "Delete"/"Scale to 0"; blast lines are text bullets; denied = text reason.
- Contrast: reuse tokens in both themes; `--color-err` on the destructive button must meet 4.5:1 for its label (check in EVD, light + dark).

## 7. Untrusted content rendering

Plan fields (`kind`, `namespace`, `name`, `controller.kind/name`) and error `hint`/`reason` come from the cluster/backend and render as React text nodes only (no HTML, no `dangerouslySetInnerHTML`, no SVG from strings). They are selectable and copyable (no `user-select: none` outside chrome). Secret values are never shown (backend never reads them). The summary strings are produced by `planSummary`/`blastRadius`, not interpolated into markup. No request bodies, URLs or tokens appear anywhere in the dialog.

## 8. Test & evidence mapping

| State / element | Test | Evidence |
|---|---|---|
| ResourceActions allowed / denied / unverified / cluster-scoped | `ResourceActions.test.tsx` (4) | EVD-cs-12-3 |
| Delete dialog: summary, blast, typed name, Confirm once, Deleted, Cancel/Escape | `MutationDialog.test.tsx` (delete: 3) | EVD-cs-12-3 |
| Prepare error / execute error + Review again | `MutationDialog.test.tsx` (1) | EVD-cs-12-3 |
| Scale step 1/2, 0 typed name; restart | `MutationDialog.test.tsx` (scale and restart: 3) | EVD-cs-12-3 |
| Pod Inspector Delete…, denied reason, no keys | `App.mutation.test.tsx` (2), `App.inspector.test.tsx` guard | EVD-cs-12-3 |
| ResourceTable toolbar actions, stale/disconnected refusal | implementer tests (tasks.md DoD a–c); **no acceptance test** | EVD-cs-12-3 |
| Preparing skeleton, typed-name mismatch text, expiry sentence, focus order/return | **no acceptance test** | EVD-cs-12-3 (screenshot per state, light + dark; video ≤ 90 s, deferred pre-demo, DECISIONS #32) |

## 9. Out of scope / open questions

Out of scope: keybindings and palette entries, bulk/force delete, cluster-scoped targets, persisted audit, read-only-profile state (CS-07), HPA warning, expiry countdown, toasts, CLI.

Checklist `[doc]` self-check — deviations and open points:

1. **Item 4 (modal last resort, portal).** Modal is kept because ui-shell D5 mandates a destructive dialog with typed name; rendered **inline/non-portal** per the review round. If an `overflow` ancestor clips it, the implementer may switch to a portal and must say so in the PR. Focus target is named (§5).
2. **Q1 — PENDING (maintainer).** Typed name only for delete and scale-to-0 (this document, `design.md` D6) vs. all three (ui-shell §177/§279). If rejected: §2.7 (N > 0) and §2.8 show the typed-name field, `requiresTypedName` returns true for all.
3. After a successful delete the Inspector is neither closed nor given a special state here; confirm the existing Inspector behaviour for a vanished pod (design §4.5 leaves it to ui-ux; not verified against `InspectorView` code).
4. `Enter` in the typed-name field does not submit — a choice not pinned by tests; confirm.
5. Pasting into the typed-name field is allowed (the name is selectable/copyable by checklist item 9); the typed check is friction against misclicks, not against deliberate copy. Confirm.
6. `Escape`/Close while `executing` hides the outcome (the request is not cancelled; design pins only "Escape ⇒ onClose"). Proposal: Escape and Cancel stay enabled; the table/Inspector live data show the result.
7. Extra copy not pinned by `design.md` (`Checking permissions…`, `Preparing…`, `Name does not match.`, `Enter a whole number from 0 to 1000.`, `Permissions could not be checked — the server decides.`, the expiry sentence, `Review again`/`Close` labels) is proposed here; `Review again` is pinned by test (`mutation-retry`).
8. `errorText` (`InspectorView.tsx:128`) is assumed to render the kinds in §4 as `<reason> — <hint>`; only the 403/409 forms are pinned by tests. Kinds `invalid`/`notFound` rendering must be checked by the implementer.
9. Checklist items 1 (no truncation in the dialog, wrap instead), 2, 3, 5, 6, 7, 8, 9, 10, 11 are satisfied as written in §2–§7; items `[code/EVD]` are checked in review/screenshots.
