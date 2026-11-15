# cs-p1-hardening — Feature description

- Surfaces: UI + backend (Tauri commands; no CLI). No new IPC command, field, flag or setting.
- Depends on: CS-06b-2c-3, CS-07, CS-09b, CS-10b, CS-12, CS-14, CS-15 (all merged; base `ai/cc/p1-integration`).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), `tasks.md`, `specs/p1-hardening/spec.md`.
  Tests: `crates/k8x-kube/tests/mutation.rs`, `crates/k8x-kube/tests/manifest_yaml_overflow.rs`,
  `crates/k8x-core/tests/app_settings_pin.rs`, `ui/src/lib/filter/parse.control.test.ts`,
  `ui/src/lib/filter/route.control.test.ts` (read-only, planner-owned); to be written by the implementer:
  `ui/src/App.shellkey.test.tsx`, `ui/src/App.mutation.guard.test.tsx`, the rewritten `it` in
  `ui/src/lib/logs/search.hardening.test.ts`.

## 1. Goal
Close nine small review follow-ups in one sweep. After this change a reviewed scale/restart can no longer be applied to a
recreated object, oversized YAML integers are refused instead of silently altered, a typed filter's error names the
filter, and a few test/robustness gaps are closed. A1 is dropped (already pinned by
`crates/k8x-core/tests/packaging.rs::no_updater_and_no_signing_config`, `proposal.md`).

## 2. Users & entry points
- Who: cluster operator using the app (B1, B4, C3); maintainers/CI (B2, B3, C1, C2, C4).
- Entry points (all existing): Scale/Restart review → confirm dialog (B1, C2); manifest editor dry-run/apply (B4);
  settings commands `config_set` / `config_reset` (B2); FilterBar input (C3); pod list `s` key (C1);
  log search (B3). Nothing new is added.

## 3. Behaviour
B1. Given a scale or restart has been prepared for object O (uid U from the prepare GET), when execute (or its dry-run)
    patches, then the body carries `metadata.uid = U`: scale `{"metadata":{"uid":U},"spec":{"replicas":N}}` (merge patch on
    `/scale`), restart `{"metadata":{"uid":U},"spec":{"template":{"metadata":{"annotations":{RESTARTED_AT:stamp}}}}}`
    (strategic merge). If O was deleted and recreated (different uid) the API server answers 409 and the existing
    object-changed hint is shown; the recreated object is untouched. Dry-run and execute bodies stay byte-identical.
    → tests: `mutation::scale_merge_patches_the_scale_subresource`,
    `mutation::scale_to_zero_is_allowed_and_reads_current_replicas`,
    `mutation::restart_strategic_merge_patches_the_template_annotation`; kind-only
    `mutation::e2e_kind_mutation_scale_and_restart_uid_precondition` (EVD-cs-p1-hardening-2).
B2. Given `SettingsState::from_env`, when the settings dir cannot be resolved, then `lazy_store` is set to that final
    `None` (never re-resolved from the process env on the first command); and given a settings write, when the command
    future is dropped, then the write lock stays held until the blocking write finishes (owned guard moved into
    `spawn_blocking`).
    → tests: `app_settings_pin::from_env_marks_the_lazy_cell_resolved`,
    `app_settings_pin::write_guard_is_owned_and_moved_into_the_blocking_closure` (source pins only);
    behaviour: `just check` + Opus diff review (`k8x-app` has no test target, design D-B2) — EVD-cs-p1-hardening-1.
B3. Given `search.hardening.test.ts` "worst-case two-quantifier patterns on 16 KiB lines finish quickly", when run under
    CPU load, then it is deterministic: every regex subject is `<= MAX_REGEX_SUBJECT` (512) and both lines were tested;
    with `now = () => 0`, `timedOut === false` and the set is `{ lines: [], capped: false }`; only a `< 20_000` ms hang
    guard remains. The `< 1_000` ms assertion is removed. Spy restored in `finally`.
    → test: that `it` itself (the deliverable); verified by 3 runs incl. one under load (tasks.md) — EVD-cs-p1-hardening-1.
B4. Given user-typed manifest YAML, when `parse_manifest_text` finds an integer outside `i64::MIN ..= u64::MAX`, then it
    fails with `invalid manifest document: not valid YAML: number out of range (line L, column C)` — no input echo, no
    `null`. Integers inside the range are preserved exactly; ordinary floats (`1.5`, `1e3`) are unaffected. The check runs
    only in `parse_manifest_text`, never in `render_manifest` or for live objects.
    → tests: `manifest_yaml_overflow::integers_beyond_i64_u64_are_rejected_with_a_static_message`; guards
    `manifest_yaml_overflow::integers_that_fit_are_preserved_exactly`, `manifest_yaml_overflow::ordinary_floats_still_parse`.
C1. Given a selected pod row, when `s` is pressed, then `podContainers(clusterId, namespace, pod)` is called once and a
    pod with exactly one main container opens an exec tab (bottom zone) running `/bin/sh`; a pod with only init
    containers (`defaultContainer: null`) shows the R5 notice and creates no exec tab (test only; no production edit).
    → test: `ui/src/App.shellkey.test.tsx` (new).
C2. Given a mutation dialog is open, when the cluster is disconnected or switched, then `MutationDialog` is absent in
    the same committed render (`mutationFlow !== null && pinned?.id === mutationFlow.clusterId`). No visible change.
    → test: `ui/src/App.mutation.guard.test.tsx` (new; may be a regression guard if RTL cannot see the one-render gap).
C3. Given a typed/pasted filter containing control or bidi characters, when applied, then FilterBar shows
    `filter contains control or bidirectional characters`; deep-link routes keep
    `route contains control or bidirectional characters` (independent literal). The offending character is not echoed.
    → tests: `parse.control.test.ts` > "typed filters say `filter`, the route codec keeps `route` (C3)" and the rest of that
    file; `route.control.test.ts` (stays green).
C4. (1) `getSuggestionSources` maps labels over at most `MAX_LABEL_SCAN_ROWS` entries; (2) `parseColumns` builds `widths`
    with `Object.create(null)`. Behaviour unchanged.
    → tests: `ui/src/lib/views.test.ts` (`__proto__`/`constructor` case), `ui/src/lib/filter/autocomplete.test.ts` (cap).

## 4. Flows
- B1: prepare (GET → uid stored in ticket bytes) → dry-run → user confirms within the 120 s ticket window → execute
  patches with uid. Alt: object recreated → prepare-time or execute-time 409 → static object-changed hint; execute consumes
  the ticket (existing behaviour). Residual: recreation between GET and dry-run gives a prepare-time 409.
- B4: editor text → `parse_manifest_text` → error shown inline in the existing dry-run error path, no request sent.
- C3: paste → `parseFilter` → `filter-error` (role="alert") line.
- Others have no user flow.

## 5. States & data
| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| B1 uid mismatch | recreated object | existing object-changed hint (`OBJECT_CHANGED_HINT`) | existing Conflict mapping, unchanged |
| B4 overflow | integer beyond 64 bits | message in §6 | existing `IpcValidation` |
| C3 control chars | typed filter | message in §6 | none (client-side parse error) |
| all else | — | no change | — |

## 6. Errors & messages
- B4: `invalid manifest document: not valid YAML: number out of range (line L, column C)`. Position is unknown after
  parsing, so the implementer may report line/column 0 provided the phrase `number out of range` is kept (design D-B4).
- C3: `filter contains control or bidirectional characters` (typed); `route contains control or bidirectional characters`
  (route codec).
- B1: no new text; no uid/body in any message.

## 7. Security & privacy notes
- B1: uid is untrusted cluster text, placed via `json!` (no concatenation); closes delete+recreate inside the ticket window.
- B4: fail closed; single linear walk after existing node/depth budgets; no unbounded recursion; no input echo.
- B2: no new input; no new logging (key names only).
- No new dependency, `unsafe`, `unwrap`/`expect`/`panic!`; no new log fields; `bindings.ts` unchanged.

## 8. Out of scope
A1; CS-12 L3 (per-window prepare semaphore); any other review finding; new settings; new IPC commands; bindings/wire
changes; preserving oversized integers (needs `arbitrary_precision`, forbidden); production edits for C1 beyond what D-C2
and D-C4 list.

## 9. Spec conflicts / open questions
1. **B4 documented false positive (accepted by design D-B4):** an explicit float literal that is integral and
   `>= 2^63` (`1e20`, `1.0e20`) is also rejected, because it is indistinguishable from an oversized integer after
   parsing. Workaround for users: write such values as strings or within range. Not a conflict; recorded as required by design.
2. `specs/p1-hardening/spec.md` scenario shows `(line L, column C)`, design allows `0`/`0`; tests assert only the phrase.
   Not blocking; flagged so the reviewer confirms line/column 0 is acceptable.
3. C1(b): design assumes current code already produces the R5 notice (`PodExecPicker.tsx` contains the text). If the `s`
   key path does not, the implementer reports it and the planner replans (design D-C1).
4. B2 and B3 have no behavioural acceptance test (source pins / the rewritten test itself); covered by EVD-cs-p1-hardening-1
   and review, per design D-B2/D-B3.
