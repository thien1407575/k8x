# cs-09-yaml-apply — Feature description

- Surfaces: UI (desktop) + IPC. No CLI in this change (design.md D14).
- Depends on: CS-08 (Inspector, capped GET + secret-safe decode), CS-11 (window-owned tickets, cleanup hooks), CS-13a (GVR from discovery), CS-16a (command registry/keybindings) — all merged.
- Source of truth: `proposal.md`, `design.md` (frozen interfaces §3–§4), `specs/manifest-edit/spec.md`, `tasks.md`.
  Tests: `crates/k8x-kube/tests/manifest.rs` (28), `ui/src/lib/manifest/manifest.test.ts` (7),
  `ui/src/components/yaml/ManifestEditor.test.tsx` (7), `ui/src/lib/commands/{registry,registry.goto,keybindings,cheatsheet}.test.ts`
  (6 new/evolved), `ui/src/App.inspector.test.tsx` (1 evolved). Total 49 (design §5). Every test maps to a B-item (B1–B34).
- Slices: **09-1** backend + IPC (Zone B), **09-2** UI (Zone C). 09-3 (Monaco) is a pending follow-up.

## Decisions applied in this document (spec-owner, review round)

| Q | Decision | Effect here |
|---|---|---|
| Q1 | YAML crate **pending** maintainer approval | 09-1/09-2 behaviour = **JSON text** on the wire (`format: "json"`, pretty, 2-space; JSON is valid YAML 1.2 / `apply-patch+yaml`). YAML text is a pending follow-up; nothing below promises YAML. |
| Q2 | Monaco **pending** (slice 09-3) | 09-2 editor = plain `<textarea>` + TS line diff. Monaco/`diffEditor` is a pending follow-up. |
| Q3 | Accepted | Secrets: view-only, masked, no reveal in P1. |
| Q4 | Accepted | Ticket TTL 10 min, 4/window, 16/process; edit cap 1 MiB; no `resourceVersion` precondition. |
| Q6 | Accepted for P1 | Conflict-first: with `force=false`, "Override field owners…" (double confirm) is the common path; a kubectl-edit-style Update path is a follow-up. |

## 1. Goal

From a selected pod the user can open its manifest in a `YAML · pod/<name>` tab, edit it, see the **server's own dry-run result as a
diff**, and apply exactly that diff after an explicit confirm — without leaving the window/cluster context. Conflicts with other
field managers are listed and can be overridden only through a second, separately confirmed dry-run. Secrets can be viewed
(masked) but never edited or applied.

## 2. Users & entry points

- Who: cluster operator / developer using the desktop app. **Not** AI agents: `resource.editYaml` is `agentAllowed: false`, no MCP/ACP path (design D13, R5).
- Entry points:
  - UI: key `y` on a selected pod row (`tableFocus`), palette command `Edit YAML` (`resource.editYaml`, category `Resource`, `mutating: true`, when `clusterConnected`, `cliEquivalent: null`).
  - Cheat sheet row `Y` / `Edit YAML` (design §4.2).
  - IPC (webview only): `resource_manifest_view(clusterId, target)`, `resource_manifest_dry_run(window, request)`, `resource_manifest_apply(window, request)` (design §3.2).
  - Backend is generic over GVR (`ResourceRef`, D3); the UI wires **pods only** in this change.

## 3. Behaviour (numbered, testable)

Test paths: `K` = `crates/k8x-kube/tests/manifest.rs`, `M` = `manifest.test.ts`, `E` = `ManifestEditor.test.tsx`.
Evidence IDs per design §7: EVD-cs-09-1 (kind e2e log), EVD-cs-09-2 (`just check`/`ui-check`/`guard` logs), EVD-cs-09-3 (GUI video, deferred pre-demo, DECISIONS #32).

**Backend (09-1)**

B1. Given a valid `ResourceRef`, when the manifest is viewed, then exactly one capped GET is sent, `managedFields` and `resourceVersion` are removed, `status`/uid/timestamps are kept, text is rendered with sorted keys, `kind`/`apiVersion` are returned, and `editable = !masked && text ≤ 1 MiB`.
→ `K: view_gets_once_strips_noise_and_renders`; `K: e2e_kind_manifest_configmap_view_dry_run_apply`
B2. Given any `ResourceRef` field with path-injection characters, an unknown JSON field (e.g. `context`), a bad cluster id or an over-long name, when validated, then an `IpcValidation` error naming the field is returned, never echoing control/bidi characters, and **zero** requests are made.
→ `K: resource_ref_paths_and_api_version`, `resource_ref_rejects_path_injection_without_echo`, `invalid_refs_make_zero_requests`
B3. Given a view failure, when mapped, then the error is static (verb/resource/namespace hint for k8s errors; `response too large` for a 4 MiB overrun; `invalid response`; `timeout`) and never carries the server `message`.
→ `K: view_errors_are_static_and_never_echo_the_server_message`, `view_over_cap_is_response_too_large`
B4. Given edited text, when parsed, then oversize (>1 MiB), non-object, multi-document, too-deep (>64) or malformed input is rejected with static errors plus `line L, column C` only; and rendering escapes bidi/invisible/control characters (and U+2028/2029) as `\uXXXX`, losslessly.
→ `K: parse_rejects_bad_documents_with_static_errors`, `render_escapes_invisible_and_bidi_chars_losslessly`
B5. Given a Secret (target `v1/secrets` or document `kind: Secret`), when viewed, then every `data`/`stringData` value and the `last-applied-configuration` annotation are `"<masked>"` (keys kept), `masked: true`, `editable: false`.
→ `K: view_masks_secret_values_and_last_applied`, `K: e2e_kind_manifest_secret_view_is_masked_and_read_only`
B6. Given an edited document, when `prepare_apply_body` runs, then it requires matching `apiVersion`/`kind`/`metadata.name`/namespace, strips server-owned metadata (D6 list) and top-level `status`, and rejects mismatches.
→ `K: prepare_apply_body_strips_server_fields_and_checks_identity`
B7. Given a valid edit, when dry-run is requested, then one live GET and one SSA PATCH are sent (`dryRun=All&fieldManager=k8x&fieldValidation=Strict`, `Content-Type: application/apply-patch+yaml`), `live` and `result` are normalized identically, `changed = live != result`, and a single-use ticket is issued.
→ `K: dry_run_sends_one_ssa_patch_and_issues_a_ticket`; `K: e2e_kind_manifest_configmap_view_dry_run_apply`
B8. Given a dry-run with no effective change, then `Ready{changed:false}` is returned (UI offers no Apply).
→ `K: dry_run_without_effect_reports_unchanged`
B9. Given a target Secret, a Secret document, an identity mismatch, or text over 1 MiB, when dry-run is requested, then it is refused **before any request**.
→ `K: dry_run_refuses_secrets_mismatches_and_oversize_with_zero_requests`
B10. Given a 409 `FieldManagerConflict`, when dry-run runs, then `Conflict{conflicts}` lists ≤ 64 `{field, manager?}` (manager only if printable ASCII ≤ 128 without `"`/`\`), no ticket is issued and the server message is never echoed; a 409 without such causes is a `K8s{Conflict}` error.
→ `K: dry_run_conflict_returns_owners_without_echo`; `K: e2e_kind_manifest_conflict_then_force`
B11. Given `force: true` on a new dry-run, then the PATCH carries `force=true`, the ticket records `force` and the same body, and apply later sends that body with `force=true`.
→ `K: forced_dry_run_ticket_applies_with_force_and_the_same_body`; `K: e2e_kind_manifest_conflict_then_force`
B12. Given a valid ticket, when applied, then exactly the dry-run body is PATCHed (`fieldManager=k8x&fieldValidation=Strict`), the ticket is consumed, and `Applied{text}` returns the normalized server response (`k8x` becomes a field manager).
→ `K: apply_consumes_the_ticket_and_sends_the_dry_run_body`; `K: e2e_kind_manifest_configmap_view_dry_run_apply`
B13. Given an unknown, used, expired, blank/over-long, foreign-window or foreign-cluster ticket, when applied, then the same static error `unknown or expired apply ticket` is returned, nothing is sent, nothing is consumed.
→ `K: apply_refuses_foreign_and_unknown_tickets_without_consuming`
B14. Given a conflict/422 at apply time, then `ApplyOutcome::Conflict`/`Invalid` is returned and the ticket is consumed.
→ `K: apply_conflict_is_an_outcome_and_consumes_the_ticket`
B15. Given more than 4 tickets per window / 16 per process, then the window's oldest, then the process-wide oldest, is evicted; tickets expire after 10 min; closing a window or cluster drops its tickets.
→ `K: tickets_are_capped_evicted_oldest_and_closed_with_window_or_cluster`, `tickets_expire`
B16. Given any request/outcome type, when formatted with `Debug`, then no document text appears; wire shapes and frozen constants match the design.
→ `K: debug_never_prints_document_text`, `wire_shapes`, `frozen_constants`
B33. Given a 422 on dry-run, when mapped, then `Invalid{causes}` is returned as an outcome (not an error): each cause carries only `field` and a `reason` that is a valid token (e.g. `FieldValueInvalid`, `FieldValueRequired`); a missing `field` is allowed, a non-token reason (`not a token!`) is normalized, and neither cause `message` nor the status `message` is ever echoed; no ticket is issued. (Extends B3's static-error rule to the 422 outcome; B14 covers the apply-time 422.)
→ `K: dry_run_422_returns_causes_without_messages`
B34. Given a 403 on the dry-run PATCH, when mapped, then the error is `K8s{Forbidden}` with a static hint naming the verb `patch`, the resource (`configmaps`) and the namespace (`shop`); the server `message` appears in neither reason nor hint; no ticket is stored. (Extends B3 to the dry-run write verb; the view-time hint names the GET verb.)
→ `K: dry_run_403_is_static_and_names_patch`

**TypeScript adapter (09-2)**

B17. Given the adapter, then `viewManifest`/`dryRunManifest`/`applyManifest` send exactly the frozen IPC arguments, rethrow typed `IpcError` verbatim, and expose `podManifestRef`, `MAX_MANIFEST_TEXT_BYTES = 1 MiB`, `textBytes`, `lineDiff`, `conflictText`, `invalidText`.
→ `M: podManifestRef is the core v1 pod reference…`, `M: lineDiff keeps order…`, `M: lineDiff gives up above MAX_DIFF_LINES…`, `M: conflict and invalid texts`, `M: sends exactly the frozen arguments…`, `M: rethrows typed IpcErrors verbatim`
B18. Given mock mode (browser/dev), then view returns a pretty-JSON pod fixture, an unknown pod is a 404 `IpcError`, and dry-run/apply reject with `Editing YAML needs the k8x desktop app.`; no IPC is called.
→ `M: views a fixture pod; unknown pods are a 404; dry-run/apply need the desktop app; no IPC`

**Editor (09-2)**

B19. Given the tab opens, then a loading state shows, then the text appears in an editable textarea; Review is disabled until the text differs from the loaded text.
→ `E: shows loading, then the object in an editable textarea; Review needs an edit`
B20. Given a masked Secret (`editable: false`), then the textarea is read-only, a note mentions "masked", and no Review/Apply exists.
→ `E: a masked Secret is read-only: no Review, a masked note`
B21. Given an edit and "Review changes", then exactly one dry-run of the edited text (`force: false`) is sent and a line diff (`del` before `add`) is shown with an Apply button; any further edit removes the diff and Apply.
→ `E: Review sends one dry-run of the edited text and shows the diff; a new edit drops diff and Apply`
B22. Given a diff, when Apply is pressed, then a confirm dialog naming the object appears; Cancel sends nothing; OK sends only `{clusterId, ticketId}`, then `Applied` is shown and the textarea holds the applied text.
→ `E: Apply needs an explicit confirm and sends only the ticket`
B23. Given a conflict, then owners are listed as `<field> — managed by <manager>`; no Apply is offered; "Override field owners…" opens a confirm; OK sends a forced dry-run; its diff still needs the normal Apply confirm (two explicit confirms).
→ `E: conflicts list the owners; overriding needs a confirm, a forced dry-run and a second confirm`
B24. Given `invalid` causes or an unchanged result, then `<field>: <reason>` items or a "no changes" note are shown, with no Apply.
→ `E: invalid causes and unchanged results are shown and offer no Apply`
B25. Given text over 1 MiB, then Review is disabled and a too-large note shows without any request; given an IPC rejection, then an alert shows `<reason> — <hint>`.
→ `E: over-cap text cannot be reviewed; IPC errors are shown as alerts`

**Command / shell (09-2)**

B26. Given the registry, then `resource.editYaml` is the 23rd id with the D13 descriptor (title `Edit YAML`, `mutating`, agent-forbidden, pod args, no CLI form) and is the only addition to the mutating and agent-forbidden sets.
→ `registry.test.ts: resource.editYaml: Resource, pod args, mutating, agent-forbidden, no CLI form (CS-09)`, `…the only mutating commands…` (evolved), agent-closed set (evolved), `registry.goto.test.ts` (evolved)
B27. Given the keymap, then `y` → `resource.editYaml` (view-handled, `tableFocus`) and the cheat sheet lists `Y` / `Edit YAML` last in the Table section.
→ `keybindings.test.ts` (evolved), `cheatsheet.test.ts` (evolved)
B28. Given a selected pod in the app, when `y` is pressed, then a `YAML · pod/<name>` tab opens (or is focused) in the **main** zone and the "YAML (y) is not available yet" hint is not shown.
→ `App.inspector.test.tsx: y opens a YAML tab for the selected pod in the main zone`

**Not pinned by a test (implementer tests / manual evidence)**

B29. Given a `yaml` tab whose pinned cluster is not the window's connected cluster (or the cluster is disconnected), then the text is read-only with a note and no Review/Apply is offered; pending tickets are dropped by the backend hooks on disconnect/reconnect/window reload. → implementer unit test (design §4.3 "not pinned") + manual: EVD-cs-09-3.
B30. Given a Secret, the UI never offers Review/Apply (B20) and the backend refuses by GVR and kind (B5, B9). → B5/B9/B20 tests + EVD-cs-09-3.
B31. Backend hooks: `stop_window_manifest_tickets` on both window destroy/reload paths, `stop_cluster_manifest_tickets` on both disconnect/reconnect paths. → wiring is not unit-tested in `k8x-app` (no test targets); the store behaviour is B15; wiring is checked in review + EVD-cs-09-2.
B32. Visual states in light and dark theme. → manual: EVD-cs-09-3 (deferred pre-demo).

## 4. Flows

Main flow (edit → review → apply):
1. `y` on a pod row → `resource.editYaml` → `yaml` tab opens (pinned to the window's cluster + pod namespace).
2. `viewManifest` → loading → text shown (editable).
3. User edits; "Review changes" enables when text ≠ loaded text and ≤ 1 MiB.
4. Review → `dryRunManifest({force:false})` → `ready` → diff (live → server result) + Apply.
5. Apply → confirm dialog (names the object) → OK → `applyManifest({clusterId, ticketId})` → `Applied`; textarea = applied text; Review disabled until the next edit.

Alternative flows:
- **Edit after review:** any keystroke drops diff/Apply/status; user must Review again (new ticket).
- **Cancel confirm:** nothing sent; ticket stays valid until TTL (10 min); an expired-ticket error ⇒ user presses Review again.
- **Conflict:** list owners → "Override field owners…" → force confirm → forced dry-run → diff → Apply → second confirm → apply. Cancel at either confirm sends nothing further.
- **Invalid (422):** list causes; user edits and reviews again.
- **No change:** note, no Apply.
- **Error (403/404/timeout/ticket):** alert; text stays; user may retry Review. No automatic retry (T8).
- **Reconnect / cluster switch / window reload:** backend drops tickets; stale-tab lock (B29) prevents Review/Apply on a tab pinned to a different cluster.
- **Close tab with unsent edits:** design/tests are silent — open question Q-A.

## 5. States & data

| State | Trigger | What user sees | IPC error / outcome |
|---|---|---|---|
| loading | tab open | skeleton in textarea shape + `manifest-loading` | — |
| ok (editable) | view success | textarea, Review (disabled until edit) | `ManifestView{editable:true}` |
| read-only (Secret) | `masked` / `!editable` | read-only text, masked note, no Review | `ManifestView{masked:true,editable:false}` |
| read-only (too large to edit) | rendered text > 1 MiB | read-only text + note | `editable:false`, `masked:false` |
| reviewing | Review pressed | Review disabled, "Checking with the server…" | — |
| diff ready | `Ready{changed:true}` | diff + Apply | — |
| no changes | `Ready{changed:false}` | note, no Apply | — |
| conflict | `Conflict` | owner list + Override | no ticket |
| forced diff | forced `Ready` | diff + Apply + forced notice | ticket with `force:true` |
| invalid | `Invalid` | cause list | no ticket |
| applying | confirm OK | dialog buttons disabled | — |
| applied | `Applied` | status "Applied", text = server result | — |
| error: forbidden | `k8s` 403 | alert `Forbidden — <hint naming verb/resource/ns>` | `IpcError k8s` |
| error: not found | `notFound` / 404 | alert (object/cluster gone) | `IpcError` |
| error: invalid input | `invalid` | alert (field named) | `IpcError invalid` |
| error: unreachable / timeout | `k8s Unknown "timeout"` | alert | `IpcError k8s` |
| stale / disconnected | pinned cluster ≠ window cluster | read-only + stale note | no IPC |

## 6. Errors & messages

User-facing text for rejections comes from the existing `errorText(IpcError)` (the test shows `Forbidden — check RBAC: patch configmaps`); this document does not invent per-kind prose. Fixed strings (design/tests):

| Source | Text |
|---|---|
| mock dry-run/apply | `Editing YAML needs the k8x desktop app.` |
| ticket refusal | `unknown or expired apply ticket` (IpcValidation) |
| view too large | `response too large` |
| bad response / timeout | `invalid response` / `timeout` |
| conflict row | `<field> — managed by <manager>` or `<field> — managed by another field manager` |
| invalid row | `<field>: <reason>` or `<reason>` |
| edit cap | `manifest-too-large` note stating the 1 MiB limit |

Wording of notes (read-only, stale, forced warning, diff headers) is decided in `ui-ux.md` §4. Server `message`, cause messages, parser snippets and document text are never placed in errors or logs (design D9–D11, T6).

## 7. Security & privacy notes

- Window-pinned connection only (`state.connections[clusterId]`), never a new client/kubeconfig/kubectl (D2, T1/T2).
- Secrets masked, refused by GVR and kind, never logged or sent to agents (D5, T3). No reveal in P1 (Q3).
- Apply takes only `{clusterId, ticketId}`; `force` exists only on dry-run; ticket is single-use, bound to window/cluster/body/force (D8, T4).
- Caps: 4 MiB / 64 KiB responses, 1 MiB edits, depth 64, 15 s timeout, tickets 4/window · 16/process · 10 min (D11, Q4, T5).
- Display: lossless `\uXXXX` escaping of bidi/invisible chars; UI renders text nodes/textarea only (D12, T7).
- Residuals recorded: R1 (any first-party webview can act on a connected clusterId), R2 (no `resourceVersion` precondition — accepted Q4), R3 (k8x becomes co-owner of sent fields), R4, R5 (agent allowlist before CS-19/20).
- No new setting; no new dependency.

## 8. Out of scope

YAML text (Q1) · Monaco / `diffEditor` / schema validation (Q2, 09-3) · Secret reveal/edit (Q3) · kubectl-edit-style Update path (Q6) · YAML for non-pod kinds in the UI (generic `ResourceTable` keeps its hint) · CLI `-o yaml` / `apply --dry-run` (D14) · Inspector "YAML" button · Reload action · agent/MCP/ACP access · CRD schema-aware editing · blast-radius / typed-name destructive dialog (CS-12).

## 9. Spec conflicts / open questions

- **Q-A** (gap): closing a `yaml` tab or switching away with unsent edits — design/tests are silent. Proposed default: no prompt in 09-2 (edits are lost). Needs reviewer decision.
- **Q-B** (note): after `Applied`, Review compares against the *applied* text (`E` test 1/4; design §4.3). Server-side changes made meanwhile appear only in the next dry-run diff (R2, accepted).
- **Q-C** (design says "ui-ux decides"): stale-tab lock shape — `ui-ux.md` §3 adopts the suggested `locked?: string | null` prop.
- **Q-G** (spec conflict, owner: planner/spec-owner — `specs/manifest-edit/spec.md` is outside this doc round's file scope): scenario "Edit a ConfigMap" (spec.md:24–26) says the user changes `data.mode` and applies. Design D7 (design.md:91–94) and the frozen e2e (design.md:293–294, `K: e2e_kind_manifest_configmap_view_dry_run_apply`) show `mode` is owned by `kubectl-create`, so editing it with `force=false` yields a Conflict, not an apply; the e2e adds the unowned field `data.extra`. Needs the spec scenario reworded to an unowned field (or an explicit override step per "Conflicts and forced apply"). This doc follows the frozen tests; nothing here promises that editing `mode` applies directly.
- **Q-H** (erratum, owner: planner): the frozen stub header `crates/k8x-app/src/manifest.rs:2` cites "design.md §3.3", but design.md defines only §3.1/§3.2. Not changed here (code file, out of scope).
- Apart from Q-G and Q-H, no contradiction found between design.md, tasks.md and the committed tests. Q1/Q2 remain pending maintainer approval and appear only as follow-ups.
