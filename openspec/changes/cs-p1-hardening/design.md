# cs-p1-hardening — design

- Zone: **B** (slice hp-b) and **C** (slice hp-c). No Zone A file is touched (checked against `zones.toml`).
- Implementer: hp-b → `opencode/qwen` (bailian-cli; DECISIONS #41: Zone B = OpenCode (Qwen), Sonnet on escalation), security
  review by Claude Opus. hp-c → `opencode/qwen`, review by Claude Sonnet.
- New dependencies: NONE.
- Design gate (DECISIONS #28): `feature.md` is REQUIRED before any code (designer = OpenCode, docs only; Claude writes
  `design-review.md`). `ui-ux.md` is required ONLY for the user-visible hp-c items C2 and C3 and stays minimal (the exact
  message text for C3; the "no visible change" statement for C2). B1-B4, C1 and C4 are described in `feature.md` only.

## Context

Review follow-ups from merged changes (see `proposal.md` table). Every interface below is FROZEN: no wire shape,
constant or binding changes. `just gen-types` must produce no diff apart from CRLF noise
(`git diff --ignore-cr-at-eol ui/src/lib/bindings.ts`).

## Frozen interfaces (do not change signatures)

```rust
// crates/k8x-kube/src/mutation.rs — signature unchanged, body CONTENT changes (B1)
fn mutation_body(action: MutationAction, obj: &NarrowObject, stamp: &str) -> Result<ReviewedRequest, K8xError>;

// crates/k8x-kube/src/manifest.rs — signature unchanged (B4)
pub fn parse_manifest_text(text: &str) -> Result<serde_json::Value, K8xError>;

// crates/k8x-app/src/settings.rs (B2) — field NAMES frozen; `write_lock` TYPE changes (internal: the only user is
// settings.rs, `grep -rn write_lock crates`)
pub struct SettingsState { pub store: Option<SettingsStore>, pub write_lock: Arc<tokio::sync::Mutex<()>>, /* private lazy_store */ }
impl SettingsState { pub fn from_env(env: &SettingsDirEnv) -> Self; }
```

```ts
// ui/src/lib/filter/parse.ts (C3) — name frozen, VALUE changes
export const CONTROL_CHARS_MESSAGE: string; // "filter contains control or bidirectional characters"
// ui/src/lib/filter/route.ts (C3) — name frozen, becomes an independent literal (no longer an alias)
export const ROUTE_CONTROL_CHARS_MESSAGE: string; // "route contains control or bidirectional characters"
```

## D-B1 — uid in scale/restart patch bodies (Zone B, k8x-kube)

Scale body becomes `{"metadata":{"uid":"<prepared uid>"},"spec":{"replicas":N}}` (merge patch on `/scale`); restart body
becomes `{"metadata":{"uid":"<uid>"},"spec":{"template":{"metadata":{"annotations":{RESTARTED_AT:"<stamp>"}}}}}`
(strategic merge). The uid is `obj.uid` from the prepare GET (the narrow decode already requires it non-empty). The
ticket stores the bytes, so dry-run and execute stay byte-identical except the dry-run query flag; no ticket field is
added. The existing 409 mapping (`OBJECT_CHANGED_HINT`; execute consumes the ticket) is reused unchanged. Update the
module doc block (`//! - scale:` / `//! - restart:` lines) to the new bodies.

The API server enforces the uid: a patch whose resulting object carries a `metadata.uid` different from the stored one is
rejected with 409 Conflict (precondition failed); the `scale` subresource applies the same check against the parent.
That is verified, not assumed, by `e2e_kind_mutation_scale_and_restart_uid_precondition` (K8X_E2E).
**If that e2e shows the scale subresource ignores `metadata.uid`, STOP and escalate** (the fallback needs a design
change, e.g. patching the parent with a uid-bearing body); never weaken the test.

Pinned by (red): `crates/k8x-kube/tests/mutation.rs` — `scale_merge_patches_the_scale_subresource`,
`scale_to_zero_is_allowed_and_reads_current_replicas`, `restart_strategic_merge_patches_the_template_annotation`
(assertions amended by the planner: bodies now include `metadata.uid`; the amendment tightens the assertions, and the
PR needs `integrity-ack`) plus the new e2e test above (SKIPs without `K8X_E2E=1`).

Threat model (mini): input = `metadata.uid` from a cluster GET (untrusted string). It is placed with `json!` (no string
concatenation, no injection). Attack closed: delete+recreate inside the 120 s ticket window no longer lets execute patch
the NEW object. No new log field; no new error text. Residual: an object recreated between the GET and the dry-run gives
a prepare-time 409 (static hint) — acceptable.

## D-B2 — SettingsState lazy cell + owned guard (Zone B, k8x-app)

- L1: `from_env` computes `let resolved = settings_dir(env).ok().map(SettingsStore::new);` and sets BOTH
  `store: resolved.clone()` and `lazy_store: Arc::new(OnceLock::from(resolved))` (a `None` is final: no fallback to the
  process env on the first command). `Default` stays I/O-free.
- L3: `write_lock` becomes `Arc<tokio::sync::Mutex<()>>`; `config_set` / `config_reset` do
  `let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;` and move `guard` into
  `spawn_blocking(move || { let _held = guard; ... })`, so the lock is held across the write AND the `config-changed` broadcast (the closure returns the guard; hp-b review LOW-1) and is released even if
  the command future is dropped.
- Verification (`k8x-app` has no test targets, tauri#14580): (1) `just check` (compile + clippy `-D warnings`);
  (2) the planner's SOURCE PIN `crates/k8x-core/tests/app_settings_pin.rs` (red now; structural; labelled a pin, not a
  behaviour test); (3) Opus security review reads the diff for behaviour (same ruling as CS-07 G1). No new test target,
  no `autotests` change.

Threat model (mini): no new input. Race closed: a dropped command future can no longer let a second write start while
the first blocking write still runs (atomic write already limited the damage). Logging unchanged (key names only).

## D-B3 — deterministic `search.hardening` timing test (path is Zone C; rides in hp-b; `integrity-ack` required)

Only `describe("regex subject cap (H1)")` > `it("worst-case two-quantifier patterns on 16 KiB lines finish quickly")` in
`ui/src/lib/logs/search.hardening.test.ts` changes. The `< 1_000` ms wall-clock bound flakes under load because it
measures the machine, not the property. What it protects: regex search never backtracks catastrophically on
cluster-controlled lines. Replacement (same property, no machine dependence):

1. Structural bound (deterministic): `vi.spyOn(RegExp.prototype, "test")` (also `exec` if `ranges` is exercised) around the
   two `advanceSearch(null, b, q(p, "regex"), 50, () => 0)` calls; assert EVERY subject length is `<= MAX_REGEX_SUBJECT`
   (512) and that both lines were tested. This invariant is what keeps the work polynomial.
2. Injected clock never reaches the deadline (`now = () => 0`): assert `timedOut === false` and `set` equals
   `{ lines: [], capped: false }` for these non-matching patterns — the full scan ran, the budget was irrelevant.
3. Keep a wall-clock HANG guard only, with a bound load cannot reach and exponential backtracking always exceeds:
   `toBeLessThan(20_000)` (same convention as the cs-09b hard 20 s timeout). The 1 s assertion is removed.

This does not weaken the check: exponential behaviour on 512-char subjects exceeds 20 s by orders of magnitude, and (1)
fails immediately if the subject cap is ever removed. Restore the spy in `finally`. Other tests in the file are untouched.

## D-B4 — reject integers beyond i64/u64 (Zone B, k8x-kube/manifest.rs)

Decision: **REJECT** (fail closed), not preserve. Reasons: (a) the text is user-typed and SSA-applied, so a silently
different number is worse than a refusal the user can fix; (b) preserving would need serde_json `arbitrary_precision`
(a dependency feature change, forbidden); (c) the cs-09b review named a rejecting visitor as the follow-up.

Implementation (no custom visitor, no new dependency): after `from_str_with_options`, make one linear walk over the
`Value` (depth already bounded by `MAX_MANIFEST_DEPTH`; do not add unbounded recursion) and fail on any `Value::Number`
that is `!is_i64() && !is_u64()` and is a finite f64 with `fract() == 0.0` and `abs() >= 9.223372036854775808e18` (2^63).
Error = the existing static text `invalid manifest document: not valid YAML: number out of range (line L, column C)`;
the position is unknown after parsing, so the implementer may report line/column 0 if the exact phrase
`number out of range` is kept (tests assert the phrase, no input echo, no `null`). Known and accepted false positive: an
explicit float literal that is integral and >= 2^63 (`1e20`, `1.0e20`) is also rejected — indistinguishable after
parsing; `feature.md` documents it (write such values as strings or within range). Integers in `i64::MIN ..= u64::MAX`
and ordinary floats (`1.5`, `1e3`) are unaffected (positive controls in the tests). The walk runs in
`parse_manifest_text` (user text) only, never in `render_manifest` or for live objects.

Pinned by (red): `crates/k8x-kube/tests/manifest_yaml_overflow.rs`.

Threat model (mini): input = user-typed YAML (hostile only through paste). Closed: silent precision loss in an apply
body. Work bounded (single linear pass after the existing node/depth budgets). No input echo.

## D-C1 — App-level `s` key test (hp-c, test only)

New file `ui/src/App.shellkey.test.tsx`: (a) `s` on a selected pod row calls `podContainers(clusterId, namespace, pod)`
once and, for exactly one main container, opens an exec tab (bottom zone) for that container with the shell enum `"sh"` (`DEFAULT_EXEC_SHELL`; `/bin/sh` is only the argv);
(b) an init-only pod (`containers` with only `kind: "init"`, `defaultContainer: null`) shows the R5 notice from
`openspec/changes/cs-10b-pod-exec/design-review.md` ("This pod has no container you can open a shell in. Init and
ephemeral containers can't be opened — choose another pod.") and creates NO exec tab. Mock `./lib/api` like
`ui/src/App.inspector.test.tsx`. If (b) reveals the notice is not produced by current code, report it (planner
replans); do not edit production code in this slice for it.

## D-C2 — render-time guard on MutationDialog (hp-c)

`ui/src/App.tsx`: render `MutationDialog` only when `mutationFlow !== null && pinned?.id === mutationFlow.clusterId`. The
existing effect (which clears the flow) stays. No visible change. `ui/src/App.mutation.test.tsx` is planner-owned, so the
new test goes in `ui/src/App.mutation.guard.test.tsx`: after a disconnect or cluster switch the dialog is absent in the
same committed render. If RTL cannot observe the one-render gap, the test is a regression guard of the existing close
behaviour; say so in the PR (acceptable).

## D-C3 — typed-filter control-char message (hp-c)

`ui/src/lib/filter/parse.ts`: `CONTROL_CHARS_MESSAGE = "filter contains control or bidirectional characters"`.
`ui/src/lib/filter/route.ts`: `ROUTE_CONTROL_CHARS_MESSAGE = "route contains control or bidirectional characters"` as an
independent string literal; drop the now-unused `CONTROL_CHARS_MESSAGE` import. Update the doc comments in both files
(ruling D-1 "same text" becomes "two texts"). Pinned by (red) `ui/src/lib/filter/parse.control.test.ts` (planner amendment
of one `it`; `integrity-ack`); `route.control.test.ts` stays green.

## D-C4 — info items (hp-c, refactor only, no red test)

(1) `ui/src/App.tsx` `getSuggestionSources`: `entries.slice(0, MAX_LABEL_SCAN_ROWS).map((e) => e.labels)` (import the
constant from `./lib/filter/autocomplete`). (2) `ui/src/lib/views.ts` `parseColumns`: `const widths: Record<string, number> =
Object.create(null);`. Behaviour is unchanged and already pinned by `views.test.ts` (`__proto__`/`constructor` case) and
`autocomplete.test.ts` (cap); both must stay green — that is the verification.

## Security acceptance (Zone B mandatory)

- hp-b threat models above. No secret, body or uid in any error message (existing `assert_no_marker` paths stay green);
  no new logging; no new `unwrap`/`expect`/`panic!`/`unsafe`.
- zone-guard: hp-b touches Zone B plus one Zone C test file; hp-c touches Zone C only; zoneA = 0 for both.

## Evidence plan

Per DECISIONS #32 no manual GUI evidence is required before the first demo.
- EVD-cs-p1-hardening-1: `evidence/EVD-cs-p1-hardening-1.txt` — summarized `just check`, `just ui-check` and
  `BASE_REF=ai/cc/p1-integration just guard` output for each slice.
- EVD-cs-p1-hardening-2 (hp-b): `just it "-E 'test(e2e_kind_mutation_scale_and_restart_uid_precondition)'"` output on kind.
- Capture method: command output pasted by the implementer.

## Spec-owner ruling — B4 fixture amendment (2026-11-15)
The merged round-trip fixture in `crates/k8x-kube/tests/manifest_yaml.rs` (`render_then_parse_is_the_identity_for_tricky_scalars`)
used `"e": 1e21`, an integral f64 ≥ 2^63 that B4 now rejects by design (preserving it needs serde_json
`arbitrary_precision`, a forbidden dependency-feature change). The fixture value is amended to `1e15` (still exercises
exponent notation, in range). Tightening-neutral; listed for `integrity-ack`.

## Spec-owner ruling — D-B1 amendment: scale stale-uid ⇒ 422 (2026-11-15)
The hp-b kind e2e (v1.33.12) shows a stale-uid merge patch on the `scale` subresource is rejected with **422 Invalid**,
not 409. The uid binding still holds (patch refused, recreated object untouched — the e2e asserts replicas and
annotations unchanged), so no wire-shape change (option a) is needed. Ruling (option b): accept 422 for scale; it maps
through the existing `Invalid` path (no `OBJECT_CHANGED_HINT` for scale). Restart (strategic merge on the parent) keeps
409 Conflict + `OBJECT_CHANGED_HINT`. The e2e and the spec delta are amended accordingly (`integrity-ack`).
The clippy `type_complexity` in the planner file `manifest_yaml_overflow.rs` is fixed by a `FitCase` type alias (no
assertion change).

## Spec-owner ruling — D-B1 amendment 2 (2026-11-15)
Later hp-b sessions observed **409 Conflict** (precondition failed) deterministically for the scale stale-uid case
(3 e2e runs + 2 kubectl repros), earlier sessions 422 Invalid; root cause of the 422 sessions not established. The e2e
now accepts either 409 Conflict or 422 Invalid for scale (both are refusals); the pinned property is refusal + the
recreated object untouched. Mapping is unchanged: 409 ⇒ Conflict + `OBJECT_CHANGED_HINT`, 422 ⇒ `Invalid`.

## Spec-owner ruling — D-B1 amendment 3 (2026-11-15)
With scale unblocked, the same kind cluster answered the restart stale-uid patch with 422 Invalid. The API server's
status code for a uid mismatch is not stable across these sessions (both 409 and 422 seen for both actions). The e2e
therefore accepts 409 Conflict or 422 Invalid for **both** scale and restart; the pinned property is refusal + the
recreated object untouched (replicas and annotations asserted). Mapping unchanged (409 ⇒ `OBJECT_CHANGED_HINT`,
422 ⇒ `Invalid`). Follow-up: when 422 is caused by a uid mismatch, consider showing the object-changed hint too.
