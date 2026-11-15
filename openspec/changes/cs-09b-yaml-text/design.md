# CS-09b — YAML text for the manifest editor: design

> Planner: Claude (task-planner), 2026-11-15. Base `90e6e85`. Binding inputs: DECISIONS #39 (serde-saphyr 2.1.1
> approved, Budget, 1 MiB + depth 64 kept; Monaco/CS-13 after P1), #31 (capped bodies, `unsafe` in test files only),
> CS-09 `design.md` D1/D8/D11/D12/T5-T7 and both security reviews, `docs/agent/03-security.md` (approved direct deps).
> saphyr behaviour below was **probed on 2.1.1** (2026-11-15), not assumed.

- Zone: **B** (`crates/k8x-kube/src/manifest.rs`) + tiny **C** (one label in `ManifestEditor.tsx`). No Zone A.
- Implementer: Zone B -> OpenCode (cheap model) on the frozen behaviour below; escalate to Claude Sonnet after 2 CI
  failures. The escaping emitter (2.2) is the only fiddly part; a Sonnet-class implementer is recommended.
- New dependencies: **NONE** (`serde-saphyr` already added by c4eae76/90e6e85). `Cargo.lock` must not change.

## 1. Frozen interface

No signature changes. `render_manifest(&Value) -> Result<String, K8xError>` and
`parse_manifest_text(&str) -> Result<Value, K8xError>` keep their signatures; `ManifestFormat::Yaml` is what
`view_manifest`, `ManifestSession::dry_run` (`Ready.format`) and `ManifestSession::apply` (`Applied.format`) now
report. New public constant (already stubbed in `manifest.rs`): `pub const MAX_MANIFEST_NODES: usize = 500_000;`.
Wire shapes, request types, tickets (compact-JSON body) and the SSA PATCH are untouched.

## 2. Decisions

### 2.1 Parsing (`parse_manifest_text`)

Order (frozen): (1) `text.len() > MAX_MANIFEST_TEXT_BYTES` -> existing `text_too_large()`, BEFORE the parser sees a
byte; (2) `serde_saphyr::from_str_with_options::<serde_json::Value>(text, options)`; (3) the top level must be an
object; (4) `exceeds_depth(value, MAX_MANIFEST_DEPTH)` stays the authority (the budget depth is only a guardrail:
set `max_depth` so that exactly 64 nested mappings plus a scalar leaf pass and 65 mappings fail).

Options (frozen, each probed):

| Option | Value | Why |
|---|---|---|
| `budget.max_documents` | 1 | multi-document input rejected (also `a: 1\n---\n`: the empty 2nd document counts) |
| `budget.max_anchors`, `max_aliases` | 0 | **alias/anchor feature off.** A billion-laughs document fails at the FIRST anchor (probe: ~70 us for a ~1 KiB bomb), not by counting expansion. A manifest of one object never needs them; rejecting is the only fully bounded answer |
| `budget.max_nodes` | `MAX_MANIFEST_NODES` (500 000) | 1 MiB of block YAML holds roughly 260-300 k nodes, so an editable view always dry-runs; the flat `[0,0,...]` worst case (up to 524 k nodes) is rejected. Bounded work (probe: ~1.6 s in debug for 400 k). Residual R4 becomes "a `Value` of up to 500 k nodes" |
| `budget.max_depth` | at least 64 (tune the 64/65 boundary above) | guardrail; `exceeds_depth` decides |
| rest of `budget` | saphyr defaults (`max_events` 1 M, flow nesting 255) | probed: 200 k `[` fails in 2 ms at column 256 |
| `merge_keys` | `Error` | `<<` is YAML 1.1-only, silently rewrites the document, and normally needs an anchor; inline `<<: {...}` is the only form that could slip through |
| `duplicate_keys` | `Error` | stricter than serde_json (last wins today): a duplicate key in an edit is almost always a mistake and changes which value is applied |
| `reject_unsupported_tags` | `true` | `!foo` rejected; core tags (`!!str`, `!!int`, ...) stay |
| `ignore_binary_tag_for_string` | `true` (verify) | **probe: `!!binary aGk=` decodes to `"hi"` even with `reject_unsupported_tags`**: the text would change under the user. Pinned: either rejected or kept as `"aGk="`. If the option has no effect on a `Value` target, reject `!!binary` another way; the test accepts both outcomes |
| `strict_booleans` | `true` | YAML 1.2 core: `on`/`yes`/`y` stay strings. Differs from kubectl (YAML 1.1 reads bool) but fails safe: a bool field then gets a string and the server answers 422; nothing flips silently |
| `legacy_octal_numbers` | `true` | **probe: with the default, `0755` becomes the float 755.0**, the worst outcome. `true` gives kubectl's `defaultMode: 0644` -> 420. A string field fed an unquoted `0644` then fails server validation, as with kubectl |
| `emit_comments` | `false` | comments are validated but never kept; less buffering (comments are dropped on Review/Apply anyway: the diff acts on values) |

Errors (frozen; all `K8xError::IpcValidation`, prefix `invalid manifest document: `). **Never** use
`serde_saphyr::Error`'s `Display`/`Debug`/`render` anywhere: they embed a source snippet and budget payloads (the
probe leaked the input line). Peel `Error::WithSnippet` and match the public (`#[non_exhaustive]`) variants for the
category; the position comes from `Error::location()` (`line`, `column`) only.

| Condition | Message (substring pinned by the tests in **bold**) |
|---|---|
| over 1 MiB | existing text (contains **MiB**), no position: the parser never ran |
| anchor/alias (budget Anchors/Aliases, `UnknownAnchor`) | `YAML **anchor**s and aliases are not supported (line L, column C)` |
| second document (`MultipleDocuments` / Documents breach) | `exactly **one YAML document** is allowed (line L, column C)` |
| merge key | `YAML **merge** keys (<<) are not supported (line L, column C)` |
| unsupported tag | `YAML **tag**s are not supported (line L, column C)` |
| duplicate key | `**duplicate** mapping key (line L, column C)` (the key name is never echoed) |
| depth (budget Depth or `exceeds_depth`) | existing text: `nesting is deeper than **64** levels - flatten the document and retry` |
| nodes (budget Nodes/Events) | `the document has **too many** elements - split it up and retry` |
| top level not a mapping (incl. empty, comment-only, `null`) | `the top level must be a single YAML **mapping**` |
| anything else | `not valid YAML (line L, column C)`: must contain `line` and `column`, must not contain `JSON` |

### 2.2 Rendering (`render_manifest`), the risky part

Probed on 2.1.1: saphyr writes U+202E, U+200B and U+E0041 **raw** in plain scalars, keys and `|` block scalars (it
only escapes C0/C1 controls, U+FEFF, U+2028/9). In YAML a backslash escape exists only inside a **double-quoted**
scalar, so the old "scan the whole text and write `\uXXXX`" rule would corrupt plain/block text. Frozen rule:

> Every string (value **or key**) containing a char for which `needs_escape(c)` holds
> (`neutralize_char(c) == REPLACEMENT_CHAR || c == U+2028 || c == U+2029`) is written **double-quoted**, with every
> such char as `\uXXXX` (up to U+FFFF) or `\UXXXXXXXX` (above; YAML has no surrogate pairs), hex digits
> case-insensitive in tests, plus `\\`, `\"`, `\n`, `\t`, `\r` and the usual escapes for other controls. It is never
> a plain scalar or a block scalar, even when multi-line (`"line1‮\nline2\n"`). Every other string keeps
> saphyr's normal readable style (plain, quoted when ambiguous, `|` block for multi-line config files).

Probed building block: a `Serialize` walker over `&Value` (maps in the order `serde_json` already stores them,
sorted) that wraps a flagged **value** in `serde_saphyr::DoubleQuoted` yields a double-quoted scalar (confirmed);
a single post-pass then replaces each remaining raw flagged char by its escape. That is safe because every flagged
char now sits inside a double-quoted scalar. **Keys:** `DoubleQuoted` as a map key is NOT honoured (probe: a ZWSP
key stayed plain). For flagged keys use a sentinel: serialize an ASCII placeholder key that is unique in the document
(`k8x-esc-<n>`; extend the prefix until no string of the document contains it) and replace its occurrence in the
output by the escaped double-quoted key. If that proves brittle, fall back to a small hand-written emitter for
`serde_json::Value` (saphyr stays the parser). Either way the contract is the test file: no raw flagged char
anywhere, a visible escape for each, lossless round trip, deterministic output, and the merged
`render_escapes_invisible_and_bidi_chars_losslessly`.

The round trip `parse(render(v)) == v` must hold for the table in
`render_then_parse_is_the_identity_for_tricky_scalars` (`on`, `0644`, `1_000`, `.inf`, `2001-01-01`, `""`, `- x`,
leading/trailing space, multi-line, ...). Do not use `quote_all` (probe: it single-quotes every string and hurts
readability). Keep the `> MAX_MANIFEST_RESPONSE_BYTES` guard; `editable` stays `!masked && len <= 1 MiB`.

### 2.3 What does not change

Display normalization (D4), Secret masking (D5), apply-body preparation (D6), tickets (D8; the ticket still stores
the compact JSON body, so apply re-sends exactly what was diffed), conflict/invalid mapping (D9/D10), caps (D11),
`kind`/`apiVersion` sanitizing, all of `k8x-app`. **Comments in edited YAML are not preserved** (dropped at parse);
the diff and the apply act on values.

## 3. Mini threat model (Zone B)

| # | Input / asset | Trust | Threat | Control |
|---|---|---|---|---|
| Y1 | edited text | untrusted webview / user paste | alias/anchor bomb, node flood, deep nesting, huge text | size check before parsing; anchors/aliases off (fail at the first anchor); `max_nodes` 500 k; depth <= 64 (budget and `exceeds_depth`); flow nesting 255; alloc test in its own binary |
| Y2 | YAML semantics | user paste | text means something else than it shows: merge keys, tags, `!!binary`, `on`/`yes`, `0755` float, duplicate keys | each rejected or pinned (2.1) with a test; the dry-run diff still shows the server result |
| Y3 | parser errors | - | snippet/value echo (probed: Display leaks the source line and budget payloads) | static text + `location()` only; MARKER tests on syntax, tag, anchor and duplicate-key errors |
| Y4 | cluster strings | cluster data | Trojan source in a key/value rendered as plain/block YAML | double-quoted + visible-escape rule (2.2); lossless round-trip tests incl. key-only and multi-line cases |
| Y5 | Secrets | cluster data | YAML view leaking values | same `normalize_for_display` before rendering; masked + `editable:false`; test `secret_masking_still_applies_in_yaml` |
| Y6 | apply integrity | user intent | body differs from what was diffed | unchanged: the ticket holds compact JSON and apply re-sends it; the happy-path test checks the dry-run and apply PATCH bodies are the same JSON |

Residuals: **R4** (a `Value` is fully decoded) now up to 500 k nodes (tens of MiB), bounded by the 1 MiB text cap.
**R6** comments are not preserved across an edit. **R7** `on`/`yes` strings and `0644` octal follow 2.1, not kubectl
in every case (documented, fail-safe through server validation).

Zone B security review round 1 (`security-review-zone-b.md`), spec-owner rulings:

| # | Threat | Control |
|---|---|---|
| Y7 (H1) | a cluster-controlled string `"k8x-esc-" + "x" * N` made the old sentinel-prefix loop (`while any_string_contains(..) { push('x') }`) rescan the whole document per iteration: O(N^2) synchronous CPU on EVERY render, inside `tokio::time::timeout` (cannot be interrupted); measured 57 s at N = 200 k | the prefix is computed only when `collect_flagged_keys` finds at least one flagged key, and in ONE pass: for every key and string value, for each occurrence of `k8x-esc-` take the run of `x` right after it, max `m`; prefix = `k8x-esc-` + `x` * (m + 1). Unique by construction, O(total length). Tests: `view_render_of_a_sentinel_lookalike_value_is_linear`, `flagged_key_plus_sentinel_lookalike_still_round_trips` |
| Y8 (L1) | `.nan`, `.inf`, `-.inf`, `1e400` typed by the user would become JSON `null` under `PassThrough` (2.1.1 default already rejects; explicit `Reject` pins it and gives a specific message) (serde_json `visit_f64`), so the SSA body silently carried `null` and could unset fields | `parse_manifest_text` rejects non-finite floats with the static `not valid YAML: number out of range (line L, column C)`; no input echo. Test: `non_finite_yaml_numbers_are_rejected_with_a_static_message` |

Residual (information only): **I1** a flagged KEY longer than about 1024 escaped chars is rendered as an over-long
implicit key and fails closed (parse error) on re-parse, never silently altered. **I2** the escape spelling may differ
between the short forms (`\L`, `\P`, `\N`, `\x`) and `\uXXXX`; cosmetic, all parse back to the same char. **I3**
serde-saphyr uses default features, which unify with kube-client's; no crate-graph impact (`Cargo.lock` unchanged).

## 4. Tests (committed `[red]`)

`crates/k8x-kube/tests/manifest_yaml.rs`: 16 tests (13 red, 3 green: `size_cap_is_checked_before_parsing` is a
regression guard; `view_failures_stay_static_in_yaml_mode` and `e2e_kind_manifest_yaml_text_edit_apply` exist so the
shared `support` module has no dead code under `-D warnings`, the e2e needs `K8X_E2E=1`).
`crates/k8x-kube/tests/manifest_yaml_alloc.rs`: 1 (counting allocator, `unsafe` in a test file per #31).
`ui/src/components/yaml/ManifestEditor.format.test.tsx`: 2 (1 red). Every rejection test also pins a **new** static
phrase and a positive control, so none is vacuously red (today serde_json rejects every YAML input).

**Evolved merged tests: none.** `tests/manifest.rs` (33 tests) and the UI tests were audited: they read texts back
with `parse_manifest_text` and never pin `format` or a JSON shape (`wire_shapes` builds the enum by hand; the UI
fixtures carry a literal `format: "json"` that the editor merely displays). Their JSON inputs are valid YAML; their
error tests (`parse_rejects_bad_documents_with_static_errors`, `render_escapes_...`) are expected to stay green with
YAML. The stale doc comments there ("JSON in CS-09-1") are left because the file is READ-ONLY. The merged e2e tests
build edits via `parsed(..).to_string()` (JSON text, valid YAML) and stay valid.

## 5. Evidence plan

- EVD-cs-09b-1: `cargo nextest run -p k8x-kube -E 'binary(manifest_yaml) | binary(manifest_yaml_alloc)'` log, mandatory.
- EVD-cs-09b-2: `just check` + `just ui-check` + `just guard` logs, mandatory.
- EVD-cs-09b-3: `just it "-E 'test(e2e_kind_manifest)'"` log (merged 3 + the new YAML e2e), mandatory; the new e2e is
  NOT smoke-checked by the planner. GUI video: `deferred (pre-demo)` per DECISIONS #32.

## 6. Open questions

- **Q1 (spec owner / maintainer, non-blocking):** `strict_booleans: true` makes unquoted `on`/`yes` strings (kubectl:
  bool). Keep (fail-safe, YAML 1.2) or match kubectl? Default here: keep.
- **Q2:** `emit_comments: false`: comments typed by the user are dropped on Review/Apply. A comment-preserving round
  trip needs the Monaco-era design (after P1). Default: accept; mention it in the editor note as a Zone C follow-up.
- **Q3:** a ConfigMap key literally named `<<` or `=` may not re-parse if saphyr treats the quoted form as a merge/value
  key; the round-trip test deliberately excludes them as keys (as VALUES they are included and must pass). If the
  implementer finds quoted `"<<"` parses as an ordinary key, nothing to change.
