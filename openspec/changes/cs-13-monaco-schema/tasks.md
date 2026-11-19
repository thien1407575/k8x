# Tasks — cs-13-monaco-schema

Branch `ai/cc/cs-13-monaco-schema` (from `ai/cc/p1-integration` 8b5df4b). Never push. No new dependencies except those approved in Q1 (13-5 only). Escalate after 2 CI failures. Do not touch `docs/vi/TASKS.md`, Zone A (`zones.toml`, `tauri.conf.json`, `.github/*`, `AGENTS.md`).

Slices are independent in this order; 13-1 -> 13-2 -> 13-3 (rust lane), 13-4 (ui lane, parallel with 13-1), 13-5 needs Q1, 13-6 needs 13-3 + 13-4 + 13-5, 13-7 needs 13-6.

## 13-1 Converter (Zone B, 50-60 min, rust lane) — RED TESTS COMMITTED

Allowed (edit): `crates/k8x-kube/src/openapi.rs` (replace the stub bodies of `parse_index`, `schema_for_gvk`, `gv_index_key` stays; signatures + constants frozen).
READ-ONLY: `crates/k8x-kube/tests/openapi.rs` (10 tests), `crates/k8x-kube/src/lib.rs` (`pub mod openapi;` already added).
Check: `just it openapi` is NOT needed (pure); `CARGO_BUILD_JOBS=2 cargo nextest run -p k8x-kube --test openapi` (or `just check`).
DoD: 10 tests green; `just check`; no `unwrap/expect/panic` in production code; caps as constants; security-reviewer G2.
- [x] Implemented (78dccfe): 10/10 acceptance tests green (read-only tests byte-identical to 2cc5f38), workspace nextest 1036/1036, clippy -D warnings clean, cargo-deny ok, `BASE_REF=2cc5f38 just guard` OK, gen-types bindings.ts zero drift (not committed). `just check` fmt step fails AT BASE on the planner's READ-ONLY test file (9 rustfmt hunks at 2cc5f38) — planner/Claude format-only commit needed (cs-28 B1 precedent); all other steps green — see evidence/EVD-cs-13-monaco-schema-1.txt.

## 13-2 Fetch (Zone B, 40-50 min, rust lane) — RED TESTS COMMITTED (13d17ac)

Allowed (edit): `crates/k8x-kube/src/openapi.rs` (`fetch_kind_schema` body only; signature frozen), `crates/k8x-kube/src/discovery.rs` (only to make `fetch_capped`/`CappedGet`/`FetchError` `pub(crate)`-visible if needed; they already are `pub(crate)`; no behaviour change).
READ-ONLY: `crates/k8x-kube/tests/openapi_fetch.rs` (10 tests; uses `tests/support`, unchanged).
Check: `cargo test -p k8x-kube --test openapi_fetch` (or `just check`); `K8X_E2E` kind/Kiri smoke optional (`just kubeconfig=... it openapi`).
DoD: 10 tests green, `just check`, no `unwrap/expect/panic` in production code.
- Red status: 10/10 fail on the stub (`IpcValidation("cs-13 stub: fetch_kind_schema")`); fmt/clippy `-D warnings` clean for `k8x-kube --all-targets`. Pinned contract: GET `/openapi/v3` then GET of the validated URL (query contains `hash=...`), nothing else; absolute/foreign index URLs never followed (positive control: index WAS requested, second fake server saw nothing); 403 -> `Ok(Unavailable{Forbidden})`, 404/no index entry -> `Ok(Unavailable{NoOpenapi})`, kind missing -> `KindNotFound`, hang -> `Ok(Unavailable{Timeout})` within the one timeout (index + doc share it), 500 -> `Err(K8s ServerError)`, garbage -> `Err(K8s "invalid openapi response")`, no server text echoed. Over-cap body: either `Ok(TooLarge)` or `Err(K8s "response too large")` (see Open questions).
- [x] Implemented (80aba54): 10/10 acceptance tests green (read-only tests byte-identical to 13d17ac), over-cap -> `Ok(TooLarge)` per ruling 1. fmt/clippy `-D warnings`/cargo-deny clean; workspace nextest `--no-fail-fast` 1064/1069 — the 5 red are EXACTLY slice 13-2c's committed stubs (`k8x-cli::schema`, ea7b47b, other slice), so `just check` fails at nextest only on those (EVD-1/EVD-3 pattern); gen-types zero drift (bindings.ts not committed). `BASE_REF=f3d42fd just guard` (slice base) OK: changed=1, zoneA=0, test-integrity OK; literal `BASE_REF=13d17ac just guard` reports 5 findings all added by planner commit ea7b47b (13-2c stubs in `k8x-cli`, outside this slice's Allowed files — for the 13-2c implementer to remove). `just it` not run per dispatch. See evidence/EVD-cs-13-monaco-schema-4.txt.

## 13-2c CLI (Zone C, 20-30 min, ui or rust lane) — RED TESTS COMMITTED (ea7b47b)

Allowed (edit): `crates/k8x-cli/src/commands.rs` (replace the stub bodies of `parse_schema_args` / `render_schema`, remove their `#[allow(dead_code)]`, wire `"schema"` into `run` and `print_help`; signatures/types `SchemaArgs`, `SchemaOutput` frozen), `crates/k8x-cli/src/main.rs` only if needed.
READ-ONLY: `crates/k8x-cli/tests/schema.rs` (5 tests; compiles `src/commands.rs` into the test via `#[path]` because `k8x-cli` is binary-only, so it also re-runs the 18 existing unit tests of `commands.rs`).
Check: `cargo test -p k8x-cli --test schema`, `just check`.
DoD: `k8x schema <resource> [--context <c>] [-n/--namespace <ns>]` prints only the schema JSON; `Unavailable/TooLarge` -> exit 1 and one static camelCase reason token on stderr (`noOpenapi`, `kindNotFound`, `forbidden`, `timeout`, `invalid`, `tooLarge`); never echoes cluster-supplied names.
- Red status: 5/5 new tests fail on the stubs (the 18 duplicated unit tests pass). fmt/clippy `-D warnings` clean for `k8x-cli --all-targets`. The network leg (resource -> GVK via discovery -> `fetch_kind_schema`) is not unit-tested here (no new dependency for a fake server in `k8x-cli`); the implementer keeps it thin and relies on `openapi_fetch.rs`.
- [x] Implemented (8271b26): 5/5 acceptance + 18/18 duplicated unit tests green, 6 new unit tests added (k8x-cli 53/53 in the fix-round workspace run); the 4 stub `#[allow(dead_code)]` markers in commands.rs removed; READ-ONLY tests/schema.rs byte-identical to ea7b47b. Change-level gates at fix-round HEAD: the only test-integrity finding vs 13d17ac is this slice's own READ-ONLY `tests/schema.rs:11` allow marker (planner commit ea7b47b — needs planner amend or human integrity-ack); the only workspace-nextest red is the planner-owned F1 inventory awaiting 13-3's `resource_schema` classification. See evidence/EVD-cs-13-monaco-schema-5.txt.

## 13-3 IPC (Zone B, 30 min, rust lane) — RED TESTS COMMITTED (c0d564d)

Allowed (edit): `crates/k8x-app/src/schema.rs` (new), `crates/k8x-app/src/lib.rs` (module + `collect_commands!`/handler registration), `ui/src/lib/bindings.ts` (regenerated by `just gen-types`, never hand-edited), `crates/k8x-kube/src/openapi.rs` + new `crates/k8x-kube/tests/schema_gate.rs` (pure Secrets/GVR decision fn with its own tests, ruling 6), `ui/src/lib/api.ts` (replace the `resourceSchema` stub body: `commands.resourceSchema(clusterId, group, version, resource)` via `unwrap`; mock mode resolves `{status:"unavailable",reason:"noOpenapi",schemaJson:null,...}`).
READ-ONLY: `ui/src/lib/api.schema.test.ts` (6 tests).
No test targets in `k8x-app` (autotests off): logic stays in `k8x-kube`; no Rust stub was added there (an unregistered command would cause gen-types drift).
Check: `pnpm -C ui exec vitest run src/lib/api.schema.test.ts`.
DoD: `just gen-types` clean diff, `just check`, `just ui-check`; Secret GVR returns no schema; security-reviewer G2 (window/cluster binding, no echo).
- Red status: 6/6 fail on the stub (`resourceSchema` rejects `{kind:"invalid"}` and never reaches `commands`). tsc + eslint clean. Pinned: positional args `(clusterId, group, version, resource)`, core group `""` never null, `IpcError` rethrown verbatim, behind `createSchemaCache` a rejection resolves `unavailable/invalid` and is not cached, concurrent gets share one IPC, mock mode makes no IPC.
- [ ] Implemented (5dd1221 + fd9c1b1) — **BLOCKED, DoD not fully met**: `schema_gate` 8/8 (new tests/schema_gate.rs, ruling 6) + `api.schema.test.ts` 6/6 green (READ-ONLY byte-identical to c0d564d); gen-types zero drift; tsc/eslint/clippy/cargo-deny clean. BLOCKER (planner spec gap): `crates/k8x-core/tests/window_f1_guard.rs` is planner-owned READ-ONLY and not in Allowed files, but its exact command inventory turns red on the new `resource_schema` — planner must add `"resource_schema"` to `RESOLVED` (24 -> 25 names). The command already satisfies every F1 source rule (window param; `resolve_cluster(` before any connection lookup; no `.windows`/`cluster_of(`); all 8 other window_f1_guard tests pass. Until the amend, `f1_command_inventory_is_exact` is the ONLY workspace-nextest red (1088/1089 with `--no-fail-fast`; the 1 leaky is pre-existing auth_wait). Change-level ui-check/guard reds are the other planner-owned items (13-5 loadfail pin; tests/schema.rs:11 allow). See evidence/EVD-cs-13-monaco-schema-5.txt.

## 13-4 UI lib (Zone C, 30-40 min, ui lane) — RED TESTS COMMITTED

Allowed (edit): `ui/src/lib/schema/schemaEntry.ts`, `ui/src/lib/schema/schemaCache.ts` (replace stub bodies; signatures frozen).
READ-ONLY: `ui/src/lib/schema/schemaEntry.test.ts` (7 tests), `ui/src/lib/schema/schemaCache.test.ts` (8 tests).
Check: `pnpm -C ui exec vitest run src/lib/schema`, `pnpm -C ui exec tsc --noEmit`, `just ui-check`.
DoD: all 15 tests green; no other test touched.
- [x] Implemented (4f6c8ec): 15/15 acceptance tests green (read-only tests byte-identical to 2cc5f38), `just ui-check` exit 0 (tsc + eslint + vitest 211 files / 1892 tests), `BASE_REF=2cc5f38 just guard` OK (zoneA=0, test-integrity OK). Red run recorded at 68208ec — see evidence/EVD-cs-13-monaco-schema-2.txt.

## 13-5 Editor component (Zone B because `ui/package.json`, 50-60 min) — RED TESTS COMMITTED (cac87da); Q1 deps merged (monaco-editor 0.57.0, monaco-yaml 5.5.1 already in `ui/package.json`)

Allowed (edit): `ui/src/components/yaml/CodeEditor.tsx` (replace the stub body; `CodeEditorProps` frozen except the two optional props added in design.md fee7656: `describedBy`, `onProblemCount`; add `MonacoYamlEditor.test.tsx` plus a test for both props), `ui/src/components/yaml/MonacoYamlEditor.tsx` (replace the stub body; named AND default export, loaded only through `import()`), `ui/src/lib/schema/monacoEnv.ts` (new, worker wiring, `enableSchemaRequest:false`), `ui/vite.config.ts` (only if the worker/chunk config needs it), `ui/package.json` / `ui/pnpm-lock.yaml` only for a Monaco-related fix (no new dependency).
READ-ONLY: `ui/src/components/yaml/CodeEditor.test.tsx` (6 tests), `ui/src/components/yaml/CodeEditor.loadfail.test.tsx` (1 test).
Check: `pnpm -C ui exec vitest run src/components/yaml/CodeEditor`, `pnpm -C ui exec tsc --noEmit`, `just ui-check`.
DoD: Monaco only reachable through `import()`; `vite build` size report shows core <= 400 KB gz; verified in a real WebView build under the current CSP (Q2) with a note for Opus; security-reviewer G2.
- Red status: 7/7 fail on the stubs. tsc + eslint clean. Pinned: no `Worker` (jsdom) -> `<textarea data-testid="manifest-text">` with `aria-label`, `readOnly` + `aria-readonly="true"`, `spellcheck=false`, `onChange(value)`, a `data-testid="code-editor-fallback-note"` element whose text is exactly `Basic editor` (U3), and `./MonacoYamlEditor` is never loaded; with `Worker` the chunk loads on demand and receives `value/readOnly/ariaLabel/schema/editorId/onChange` unchanged (`schema: null` passes through); a chunk that throws on import falls back to the same textarea + note and stays editable.
- NOT pinned by the planner (U2 minimap off, T4 `enableSchemaRequest:false`, `fileMatch` = only this editor's model URI): a jsdom mock of `monaco-editor`/`monaco-yaml` would have to guess the implementation's call shapes. The implementer adds `MonacoYamlEditor.test.tsx` (mocking `monaco-yaml`'s `configureMonacoYaml` and the editor `create` options) and security-reviewer G2 checks these three properties by reading the code; keep the worker wiring in `monacoEnv.ts` lazy so jsdom never imports a `?worker` module.
- [ ] Implemented (ec53812) — **BLOCKED, DoD not met**: red at 831fcde (22/23 fail on stubs, 1 export-identity guard passes by design; tsc/eslint clean); green 23/24 slice tests — all 6 `CodeEditor.test.tsx` pins + 17 implementer tests (`MonacoYamlEditor.test.tsx` 13, `CodeEditor.props.test.tsx` 4) pass; READ-ONLY acceptance files byte-identical to cac87da. BLOCKER: `CodeEditor.loadfail.test.tsx` is internally contradictory (planner JSX-escape bug): line 25 `value="a: 1\n"` is a JSX attribute string -> literal backslash-n at runtime (char codes 92,110, proven through the project vitest pipeline + esbuild), while line 34 `expect(ta.value).toBe("a: 1\n")` demands a real LF (code 10). A faithful pass-through editor can never satisfy both; the only "fixes" are editing the READ-ONLY test or unescaping content (data corruption) — both forbidden. STOP per dispatch rule 7; suggested planner fix: line 25 `value={"a: 1\n"}`. Gates: `just ui-check` exit=1 with exactly 21 red = 6 `api.schema.test.ts` (13-3 red, rust lane) + 14 `ManifestEditor.schema.test.tsx` (13-6 red) + 1 this blocked pin (base cac87da had 27 red; no other regression); tsc+eslint clean; `BASE_REF=cac87da just guard` exit=0 (zoneA=0, test-integrity OK); `just check`/`just it` not run (ui lane). Build: core 281.39 kB gz <= 400 KB gz; probe build proves Monaco reachable only via `import()` (lazy chunk 715.11 kB gz, workers separate). Q2 real-WebView CSP verification needs a Tauri/cargo build (rust lane) -> **manual check needed** (static CSP analysis found no missing directive). U2/T4/fileMatch now covered by implementer tests AND code-readable for G2. See evidence/EVD-cs-13-monaco-schema-3.txt.

## 13-6 ManifestEditor wiring (Zone C, 40-50 min) — RED TESTS COMMITTED (b84b54c)

Allowed (edit): `ui/src/components/yaml/ManifestEditor.tsx` (render through `CodeEditor`, implement the `schemaCache?: SchemaCache` prop that the planner froze; pass `describedBy` and render U1 from `onProblemCount` with a new test file `ManifestEditor.problems.test.tsx`), `ui/src/components/yaml/ManifestNote.tsx`, `ui/src/components/yaml/SchemaChip.tsx` (replace the stub body; `SchemaChipProps` frozen), `ui/src/App.tsx` (pass one shared `createSchemaCache({ fetch: resourceSchema })`; invalidate a cluster's entries on disconnect).
READ-ONLY: `ui/src/components/yaml/ManifestEditor.schema.test.tsx` (17 tests) and every existing `ManifestEditor.*.test.tsx` / `App.yaml.test.tsx`.
Check: `pnpm -C ui exec vitest run src/components/yaml`, `just ui-check`.
Behaviour: schema requested in parallel with the manifest load (never for core `secrets` or `locked`), chip states loading/loaded/crd/unavailable/tooLarge, `onChange` and dirty tracking unchanged, mockup + U1-U3 followed.
DoD: existing + new tests green, `just ui-check`.
- Red status: 14 of 17 fail on the stub; 3 are guards that pass on the stub by design (no request for core Secrets, none while `locked`, none and no chip without `schemaCache`) — the positive controls are the other tests. tsc + eslint clean; a run of `src/components/yaml` + `App.yaml.resources.test.tsx` + `api.schema.test.ts` shows 27 red (6 + 14 + 7) and 36 green (all pre-existing yaml tests, the 3 guards, the 2 pins). Pinned: `schemaCache.get("kind", {group, version, resource})` called while the manifest load is still pending; chip `data-testid="schema-chip"`, `role="status"`, `data-state`, text/`title`/`aria-label` equal to the ui-ux §4 label (`Schema: loading`, `Schema: ConfigMap (v1)`, `Schema: Widget (CRD example.io/v1)`, `Schema unavailable`, `Schema too large - validation off`); hostile kind renders as text; `CodeEditor` gets `schema: null` first, then a `SchemaEntry` with `fileMatch == [modelUri(editorId)]`, and `null` for unavailable / tooLarge / a schema with a remote `$ref`; every mounted editor has its own `editorId`; a schema landing after the user typed keeps the text and the dirty flag. The tests mock `./CodeEditor` with a textarea so the props are observable; the real fallback is pinned by 13-5.
- U1 ("N schema problems" polite live region): NOT pinned — see Open questions.
- [x] Implemented (bc390fc): 17/17 frozen schema pins + 4/4 new U1 tests (`ManifestEditor.problems.test.tsx`) green; every pre-existing `ManifestEditor.*.test.tsx` / `App.yaml` test unchanged and green (READ-ONLY byte-identical to b84b54c / 484dde2 / 13d17ac); tsc + eslint clean. U1 implemented per amendment fee7656 (`onProblemCount` + `describedBy`); polite live region hidden at 0, singular at 1, reset on target change, never blocks Review. Icon deviation recorded: frozen Icon set has no spinner/puzzle -> pending/check/context/info/warning (EVD-5). App passes one shared `createSchemaCache({ fetch: resourceSchema })` and invalidates the previous cluster on disconnect/context switch (T7). `just ui-check` at fix-round HEAD: 1944/1945 — the only red is 13-5's planner-owned loadfail pin (other slice, escalated). See evidence/EVD-cs-13-monaco-schema-5.txt.

## 13-7 Any-kind editor entry (Zone C, 30-40 min) — NO RED TESTS POSSIBLE: behaviour already green (CS-21-2a); regression pins committed (484dde2)

READ-ONLY: `ui/src/App.yaml.resources.test.tsx` (2 tests, both GREEN at planner pass: `y` on a Deployment row loads `apps/v1/deployments` for that row; `y` on a Node row loads `v1/nodes` with `namespace: null`).
Finding: `ResourceTable` already routes `y` to `onRowAction("yaml", row)` and `App.tsx` dispatches `resource.editYaml` with `gvr` to `openObjectYaml` for every non-pod kind (CS-21-2a), so the generic-row entry exists today, CRs included, since the target is built from the row's GVR. A third test for a custom resource could not be made to run in jsdom (the palette does not list a fabricated kind through the mocked discovery), so it was dropped rather than contrived.
Recommendation (Opus decides): do NOT arm a 13-7 implementer; treat 13-7 as verified-by-existing-behaviour (confirm by hand on Kiri with a real CRD during the 13-6 smoke) and close it. If a gap is found there (for example a row action menu that hides YAML for CR kinds), write the failing test then.
DoD: `just ui-check` (the 2 pins stay green).

## Open questions (planner)

1. 13-2 over-cap result is ambiguous in design.md/tasks.md ("`Err`/TooLarge"). The test accepts exactly two shapes: `Ok(KindSchema{status: TooLarge, schema_json: None})` or `Err(K8s{reason: "response too large"})`. Recommendation: `Ok(TooLarge)` for the index and the document (consistent with `schema_for_gvk`, and the editor never needs an error path).
2. 13-2c: tasks.md says exit 1 for `Unavailable/TooLarge`, but `EXIT_USAGE` is also 1 in `commands.rs` (usage errors). Followed tasks.md as written (the tests pin 1); consider exit 3 (`EXIT_RUNTIME`) in a later change so scripts can tell "bad arguments" from "no schema".
3. U1 ("N schema problems" in the note line as plain text in a polite live region, approved) needs the editor to report its marker count to `ManifestEditor`, but `CodeEditorProps` (design.md §4, frozen and G1-approved) has no callback. Adding an optional `onProblemCount?: (n: number) => void` changes design.md and invalidates G1 until re-reviewed. Until then 13-6 cannot implement U1 and no test pins it. Recommendation: Opus amends design.md §4 with that optional prop (backwards compatible: textarea fallback never calls it) and the 13-5/13-6 implementers add it plus a test.
4. ui-ux §5 says the editor `aria-label` is "YAML of <kind> <name>", but also "(same as the textarea)", and the existing textarea says `Manifest of <resource>/<name>`. Not pinned; the tests only require that `CodeEditor` receives an `ariaLabel`. Recommendation: keep the existing `Manifest of ...` label (screen-reader users already have it; no existing test reads it).
5. `CodeEditorProps` has no `describedBy`, so the fallback textarea cannot keep the `aria-describedby` (`manifest-stale` / `manifest-readonly` / `manifest-too-large`) that `ManifestEditor` sets today. No existing test reads it, but it is an accessibility regression. Recommendation: add an optional `describedBy?: string` to `CodeEditorProps` together with the U1 amendment (open question 3).
6. 13-3 has no planner-side Rust stub or test (`k8x-app` has no test targets and a registered stub command would drift `bindings.ts`). The Rust half (window/cluster binding, GVR -> kind from the discovery cache, Secrets refusal) is covered only by security-reviewer G2 plus whatever the implementer can test in `k8x-kube`. Recommendation: have the implementer extract the Secrets/GVR-validation decision into a pure `k8x-kube` function with its own test.

Opus rulings (2026-11-19): see design-review.md "Re-review after the red-test pass". 13-7 closed as verified, no implementer.

## Definition of Done (change)

All slices merged to `ai/cc/p1-integration`; `just check`, `just ui-check`, `just guard` green; G2 review (security-reviewer on 13-1/13-2/13-3/13-5); evidence deferred until the first demo (DECISIONS #32); STATE.md/TASKS.md updated by the architect, not the implementer.

- **IA-13-3-a / IA-13-5-a / IA-13-2c-a (Opus, 2026-11-19 headless tick):** 13-2 fix-round escalation resolved.
  IA-13-3-a: `resource_schema` -> RESOLVED in `window_f1_guard.rs` (handler calls `resolve_cluster(`);
  additive classification, 24->25. IA-13-5-a: `CodeEditor.loadfail.test.tsx` passes `value={"a: 1\n"}`
  (JSX attribute string kept a literal backslash-n; the assertion wants a real newline) — assertion
  unchanged. IA-13-2c-a: integrity-ack for `#[allow(dead_code, unused_imports)]` on the `#[path]`
  module in `crates/k8x-cli/tests/schema.rs:11` (planner ea7b47b) — required because the binary
  crate's `commands.rs` is compiled into the test and only the schema seams are used.
  13-2c/13-3/13-6 implemented in fix round 1 (5dd1221, fd9c1b1, bc390fc, evidence fc51891).

- **IA-13-2-a (G2 fix-round #46 dispatch, P1; recorded by implementer 2026-11-19):** integrity-ack
  for the `#[allow(dead_code)]` on `mod support` in `crates/k8x-kube/tests/openapi_fetch.rs:14`
  (planner commit 13d17ac): the shared fake API server module is compiled into several test
  binaries and this suite uses only a subset of its helpers (`support::e2e` unused here).
  Lint attribute only — no assertion changed; the READ-ONLY file stays byte-identical to 13d17ac.

## G2 fix round (#46) — M1 only (one round; L1-L5 go to CS-H2)

Allowed (edit): `crates/k8x-kube/src/openapi.rs` (document GET), `crates/k8x-kube/src/discovery.rs`
(additive `CappedGet::Plain` variant only; List/Get behaviour unchanged), NEW
`crates/k8x-kube/tests/openapi_query.rs`, this file, `evidence/`.
READ-ONLY: `crates/k8x-kube/tests/openapi_fetch.rs` and every other planner suite.
Check: `cargo nextest run -p k8x-kube --test openapi_query` (or `just check`); Kiri e2e runs in the
e2e lane (`just it "-E 'test(e2e_kind_openapi)'"`), NOT in this slice per dispatch.
- [x] M1 implemented (7252c6e [red] -> 0bb8bad [green]): the document GET is a plain byte-exact
  GET of the validated `?hash=<alnum>` URL (`CappedGet::Plain`; kube-core `Request::list` appends
  `"{path}?"` unconditionally, corrupting the hash to `X?`). 16 MiB body cap, 20 s shared timeout
  and `is_valid_index_url` unchanged. New pins: exact query == `hash=ABC123` (no extra `?`/params;
  exact-target fake route + 403 fallthrough), hang still folds `Timeout`. openapi_query 3/3,
  openapi_fetch 10/10 + openapi 10/10 + schema_gate 8/8 (READ-ONLY byte-identical), k8x-kube
  631/631. See evidence/EVD-cs-13-monaco-schema-6.txt.
- [x] Kiri e2e `e2e_kind_openapi_deployment_schema` added (follows `e2e_kind_*` pattern): fetches
  the apps/v1 Deployment schema end-to-end; compiles, SKIPs without `K8X_E2E=1`; execution belongs
  to the e2e lane / merge train (not run in this slice per dispatch).
- [x] Kiri e2e EXECUTED (e2e lane dispatch, 2026-11-20): `just kubeconfig=<Kiri> it
  e2e_kind_openapi_deployment_schema` — red at fc6d18b (the implementer-added spec-ref pin assumed
  the v2 bare-`$ref` shape; real kube-openapi v3 wraps the `spec` `$ref` in `allOf` — converter
  correct per design §3, no product change). Pin fixed to accept both shapes + reachable-
  definition assertion (0a050eb [green], openapi_query.rs only; planner suites untouched):
  1/1 PASS on Kiri, suites 31/31, `just check` exit 0 (1092/1092, 1 pre-existing leaky),
  `BASE_REF=cff2cb9 just guard` OK (zoneA=0, test-integrity OK). Kubeconfig passed only as the
  `just` variable; content never read/printed. See evidence/EVD-cs-13-monaco-schema-7.txt.
- [x] IA-13-2-a ack line recorded above (P1).
