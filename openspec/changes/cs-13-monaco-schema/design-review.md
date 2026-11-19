# CS-13 design review (G1, DECISIONS #46)

Reviewer: Opus 5.5 (interactive session 060af4bf), 2026-11-19.

## Scope of this approval

- Approved to run now: 13-1 (converter), 13-2 (fetch), 13-2c (CLI), 13-3 (IPC) and 13-4 (UI lib). None of them adds a dependency or changes UI.
- NOT approved yet: 13-5, 13-6 and 13-7. They wait on two maintainer decisions:
  - Q1: adding the `monaco-editor` and `monaco-yaml` dependencies.
  - Q8: the editor UI mockup (squiggles, hover, completion, schema chip states).
  Queue rows for 13-5..13-7 must not be armed until both are recorded in tasks.md.

## Technical rulings (Opus)

- Q3: schema conversion runs in Rust. Accepted. The cluster document is untrusted, so it is bounded and allowlisted before it reaches the WebView.
- Q5: a schema failure never blocks editing. Accepted. Server dry-run stays authoritative.
- Q6: no cache on the Rust side. Accepted.
- Q7: diffEditor deferred. Accepted.
- Q4: any-kind editor entry (13-7). Accepted in principle, behind `resource.editYaml` (`agentAllowed:false`). It still waits on Q1/Q8 because it depends on 13-6.
- Q2 (CSP, Zone A): 13-5 only verifies the editor in a real WebView build. If a directive is missing, Opus makes a separate minimal Zone A edit and Fable 5.2 reviews it (#41). `unsafe-eval` and `unsafe-inline` scripts are never allowed.
- Frozen interfaces (design.md §3-§4) are accepted as written. Slice order is accepted: 13-1 -> 13-2 -> 13-3 on the rust lane; 13-4 on the ui lane, in parallel.

## Security (design level, Zone B)

- The threat model T1-T9 covers the hostile-CRD surface:
  - Caps on bytes in and out, depth, definitions and properties.
  - Refs are never inlined, and non-local `$ref` becomes `{}`.
  - Keyword allowlist with no `$id` or `$schema`.
  - Descriptions are sanitized to plain text.
  - `pattern` and `enum` are capped.
  - `parse_index` accepts only relative `/openapi/v3/` URLs.
  - No schema request is made for Secrets.
  - IPC binds to the window's cluster.
- Defence in depth: the TypeScript `toSchemaEntry` re-checks the schema, and `enableSchemaRequest:false` is set.
- security-reviewer must run at G2 on 13-1, 13-2, 13-3 and 13-5.

## Conditions

- 13-2, 13-2c, 13-6 and 13-7 need their red tests committed before their queue rows run (planner pass, #47 rule 3). Commits that only add tests do not invalidate this approval.
- Never commit `ui/src/lib/bindings.ts` from 13-1. It is regenerated only in 13-3, with `just gen-types`.
- Any later edit to feature.md, ui-ux.md, design.md or specs/ invalidates this approval until the diff is re-reviewed.

## Maintainer mockup approval (Q8)

- `mockup.html` (published as an artifact) was approved by the maintainer on 2026-11-19: "ok approve mockup".
- U1-U3 take the mockup recommendations, which the maintainer approved with the mockup:
  - U1: show "N schema problems" in the note line as plain text in a polite live region.
  - U2: minimap off.
  - U3: the fallback label stays "Basic editor".
- 13-5/13-6 may be armed after the deps branch is merged into cs-13.

## Re-review after the red-test pass (Opus, 2026-11-19)

- Diff reviewed: 03baf3f..fee7656 on design docs. The only design change is fee7656: two optional, backwards-compatible `CodeEditorProps` (`describedBy`, `onProblemCount`). No new trust boundary; the marker count is a number from this editor's own model.
- Rulings on the planner open questions (tasks.md):
  1. 13-2 over-cap: `Ok(KindSchema{status: TooLarge, schema_json: None})` for both the index and the document.
  2. 13-2c exit code: keep 1 as the tests pin. Moving "no schema" to `EXIT_RUNTIME` (3) is a later change.
  3. U1: implemented through `onProblemCount` (13-5 adds it to `CodeEditor`/`MonacoYamlEditor` plus a test; 13-6 renders the live region plus a test).
  4. Editor `aria-label`: keep the existing `Manifest of <resource>/<name>`.
  5. `describedBy`: 13-5 forwards it (textarea and Monaco) plus a test; 13-6 passes the existing ids.
  6. 13-3: the implementer extracts the Secrets/GVR decision into a pure `k8x-kube` function with its own test file.
- 13-7: closed as verified by existing behaviour (CS-21-2a, pins 484dde2). No implementer. Hand check on Kiri with a real CRD during the 13-6 smoke; a gap becomes a new failing test.
- 13-5 and 13-6 are approved to run: Q1 deps merged, Q8 mockup approved, red tests committed.

VERDICT: APPROVED
Reviewed-Commit: fee7656
