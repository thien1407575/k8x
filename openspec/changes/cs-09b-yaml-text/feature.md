# cs-09b-yaml-text — Feature description

- Surfaces: UI (existing manifest editor; backend wire change, one UI label)
- Depends on: cs-09-yaml-apply (merged; `ResourceRef`, `ManifestView`, dry-run/apply tickets)
- Source of truth: `proposal.md`, `design.md` (frozen §1–§2), `specs/manifest-edit/spec.md`, DECISIONS #39.
  Tests: `crates/k8x-kube/tests/manifest_yaml.rs`, `crates/k8x-kube/tests/manifest_yaml_alloc.rs`,
  `ui/src/components/yaml/ManifestEditor.format.test.tsx`

Spec-owner defaults from `design.md` §6 are accepted: Q1 `strict_booleans: true`; Q2 comments dropped on
Review/Apply; Q3 keys `<<` / `=` documented as an edge case; `max_nodes` 500 000; `exceeds_depth` is the depth authority.

## 1. Goal

The manifest editor shows and accepts YAML (like `kubectl get -o yaml`) instead of JSON. Edited YAML is parsed within
strict limits; what is sent to the API server is still a JSON SSA body re-serialized from the parsed value.

## 2. Users & entry points

- Who: cluster operator (editor user). AI agents cannot reach it (`resource.editYaml` is `agentAllowed:false`,
  `ipc-contract.md` §29.1).
- Entry points: existing IPC `resource_manifest_view`, `resource_manifest_dry_run`, `resource_manifest_apply`
  (`ipc-contract.md` §29). No new command, field or flag. UI: the existing manifest tab; no new button or keybinding.

## 3. Behaviour

B1. Given a ConfigMap or Pod, when the user opens its manifest, then the text is YAML (`format: "yaml"`) without
    managed fields, same normalization as before.   → test: `view_renders_a_configmap_as_yaml`, `view_renders_a_pod_as_yaml`
B2. Given a Secret, when opened, then values stay masked, `editable:false`, text is YAML.   → test: `secret_masking_still_applies_in_yaml`
B3. Given a key or value containing bidi/invisible/control chars (or U+2028/9), when rendered, then that string is
    double-quoted and each such char is a visible `\uXXXX`/`\UXXXXXXXX` escape; none appears raw, including in keys
    and multi-line strings.   → test: `render_escapes_bidi_and_invisible_chars_in_every_position`
B4. Given any rendered object, when the shown text is parsed, then it equals the rendered object (tricky scalars:
    `on`, `0644`, `1_000`, `.inf`, dates, `""`, leading/trailing space, multi-line).   → test: `render_then_parse_is_the_identity_for_tricky_scalars`
B5. Given an edited YAML text, when the user reviews then applies, then dry-run `Ready.format` and `Applied.format`
    are `yaml`, and the dry-run and apply PATCH bodies are the identical compact JSON.   → test: `yaml_dry_run_then_apply_happy_path`
B6. Given text with an anchor or alias (incl. an alias bomb), when parsed, then it is rejected at the first anchor with
    "anchors and aliases are not supported (line L, column C)" using bounded memory and time.   → test: `anchors_and_aliases_are_rejected_without_expansion`, `alias_bomb_costs_bounded_memory`
B7. Given text that is not exactly one YAML document, or whose top level is not a mapping (empty, comment-only,
    `null`, scalar), when parsed, then it is rejected ("exactly one YAML document is allowed …" / "the top level
    must be a single YAML mapping").   → test: `exactly_one_mapping_document`
B8. Given a merge key (`<<`), a custom tag (`!foo`) or a duplicate key, when parsed, then it is rejected with a
    static message; a `!!binary` value is rejected or kept as its literal text, never decoded; `!!str` and quoted
    look-alikes are plain data.   → test: `constructs_that_change_meaning_are_rejected`
B9. Given unquoted scalars, when parsed, then `on`/`yes` stay strings (`strict_booleans`), `0644` is 420, `0x1F` is
    31, `~` is null, quoted `"007"` stays a string, CRLF is a normal line ending.   → test: `scalar_resolution_follows_the_pinned_rules`
B10. Given block YAML nested 64 levels, when parsed, then accepted; 65 is rejected ("nesting is deeper than 64
    levels …").   → test: `depth_limit_applies_to_block_yaml`
B11. Given a huge flat document (> 500 000 nodes) within 1 MiB, when parsed, then rejected ("the document has too
    many elements …").   → test: `node_budget_rejects_huge_flat_documents`
B12. Given text over 1 MiB, when parsed, then rejected with the existing MiB message before the parser sees a byte.   → test: `size_cap_is_checked_before_parsing`
B13. Given any malformed YAML, when parsed, then the error is static, contains `line` and `column`, never echoes
    input (syntax, tag, anchor, duplicate-key cases) and never says "JSON".   → test: `parse_errors_are_static_with_line_and_column_only`
B14. Given view failures (e.g. unreachable, forbidden), when YAML mode is on, then errors stay static and unchanged.   → test: `view_failures_stay_static_in_yaml_mode`
B15. Given a kind cluster and `K8X_E2E=1`, when a ConfigMap is viewed, edited as YAML, dry-run and applied, then the
    change lands.   → test: `e2e_kind_manifest_yaml_text_edit_apply`; evidence EVD-cs-09b-3
B16. Given the editor is loading, when the toolbar renders, then its format label says `YAML`, never `JSON`.   → test: `says YAML while the object is loading`
B17. Given the object loaded, when the toolbar renders, then the label is the backend `format` upper-cased.   → test: `shows the format the backend reports once loaded`
B18. Given the user typed `#` comments in the YAML, when they press Review changes, then the comments are dropped
    (diff and apply act on values) and the editor shows a visible hint saying so near Review.   → test: none;
    manual, GUI video deferred (pre-demo, DECISIONS #32); see §9 C1
B19. Given a ConfigMap key literally named `<<` or `=`, when rendered and re-parsed, behaviour is not guaranteed
    (edge case, `design.md` §6 Q3; as values they must round-trip, covered by B4).   → test: none (keys excluded from
    the round-trip test by design); documented only

Coverage: all 19 acceptance tests (17 Rust incl. 1 alloc + 2 UI) map to B1–B17 above; B18–B19 are untested by design.

## 4. Flows

Main: open tab → `resource_manifest_view` (YAML text) → edit → Review changes → `resource_manifest_dry_run`
(parse YAML → compact JSON body → server dry-run) → `ready` with diff → Apply → confirm → `resource_manifest_apply`
(ticket body re-sent). Alternative: parse rejection at Review → inline error, nothing sent to the API server, user
edits and retries. Unchanged from `cs-09-yaml-apply`: tickets, conflict (409), invalid (422), forbidden (403),
window reload/disconnect revoking tickets.

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| loading | tab opened | skeleton; toolbar label `YAML` | — |
| ok | view returned | YAML text, label from `view.format` | — |
| read-only | masked / > 1 MiB | existing read-only note, YAML text | — |
| error: invalid input | parser rejection (§6) | inline error with static reason | `IpcValidation` |
| error: others | unreachable / forbidden / conflict / invalid | unchanged from CS-09 | unchanged |

## 6. Errors & messages

All parse errors are `K8xError::IpcValidation`, prefix `invalid manifest document: `; exact messages are the table in
`design.md` §2.1 (frozen). Position is `line L, column C` from `Error::location()` only. Never use
`serde_saphyr::Error` Display/Debug/render (they embed a source snippet).

## 7. Security & privacy notes

Untrusted: edited text, cluster strings. Controls (design §3 Y1–Y6): size check before parsing, anchors/aliases off,
500 k nodes, depth ≤ 64, double-quoted visible-escape rule, same Secret masking, static errors, no document text in
logs. Residuals R4 (up to 500 k-node `Value`), R6 (comments not preserved), R7 (`on`/`yes` strings and `0644` octal
differ from kubectl in places, fail-safe via server validation).

## 8. Out of scope

Monaco / `monaco-yaml` / CS-13 (after P1); comment-preserving round trip; mock-mode change (stays pretty JSON,
`format: "json"`); new dependency or Zone A change; any signature/wire-shape change.

## 9. Spec conflicts / open questions

- C1: the review asks for a visible comment-drop hint near Review (B18), but `tasks.md` allows in Zone C only the
  `"JSON"` fallback label in `ManifestEditor.tsx` and `design.md` §6 Q2 calls the editor note a "Zone C follow-up";
  no test covers it. Resolve: either amend `tasks.md` (+ a test) to build the hint in this change, or ship it as a
  follow-up. Not chosen here.
- C2: no evidence ID is assigned to B18/B19 or the GUI video in `design.md` §5.
