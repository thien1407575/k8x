# Zone B security review — cs-09b-yaml-text

Reviewer: security-reviewer (spec owner rulings applied by Claude). Scope: `crates/k8x-kube/src/manifest.rs`
(YAML parse/render), reviewed at `54cce54`.

## Round 1 — CHANGES REQUIRED

### H1 (HIGH, DoS) — quadratic sentinel prefix
`sentinel_prefix` / `any_string_contains` loop `while any_string_contains(value, &prefix) { prefix.push('x') }`. A
cluster-controlled string `"k8x-esc-" + "x" * N` forces N iterations, each scanning the whole document: O(N^2).
Measured: 57 s at N = 200 000; extrapolated about 25 min at 1 MiB. It runs on EVERY render (view, dry-run live,
dry-run result, apply response) as synchronous CPU work inside `tokio::time::timeout`, which cannot interrupt it.
Required fix: (a) compute a prefix only when at least one flagged key exists; (b) compute it in one pass (max run of
`x` after any `k8x-esc-` occurrence in any key or string value, prefix = stem + `x` * (m + 1)): unique by
construction, O(total length).

### L1 (LOW) — non-finite numbers become `null`
`.nan`, `.inf`, `-.inf` and `1e400` typed by the user reach serde_json `visit_f64` and become JSON `null`, so the SSA
body silently carries `null` (can unset fields). Required fix: reject non-finite floats (and lossy integer overflow
where detectable) with a static "number out of range" message, no input echo.

### Information
- **I1** flagged keys longer than about 1024 escaped chars fail closed on re-parse.
- **I2** escape spelling differs (`\L`/`\P`/`\N`/`\x` vs `\u`): cosmetic.
- **I3** default features unify with kube-client: no crate impact.
All three are documented in `design.md` section 3; no code change.

### Checked OK
- Parser budget settings: documents 1, anchors/aliases 0, nodes 500 k, depth guardrail plus `exceeds_depth`, size
  check before parsing.
- Error hygiene: parser errors are mapped from public variants and `location()` only; no Display/Debug of the parser
  error, no input echo.
- Masking (`normalize_for_display`) happens before emission on all three paths (view, dry-run, apply).
- DoubleQuoted values, sentinel key replacement and the whole-text post-pass escape.
- The API receives JSON (compact body in the ticket, unchanged); tickets unchanged.
- `Cargo.lock` unchanged; no banned constructs (`unwrap`/`expect`/`panic!`/`unsafe`) in production paths.
- No acceptance test was edited (ruling tests are additions only).

**Verdict (`54cce54..5753560`): APPROVE.**

- **H1 resolved:** the sentinel prefix is computed in one linear pass (`k8x-esc-` + `x`·(longest run + 1), unique by
  construction) and only when a flagged key exists. `any_string_contains` is removed. Pinned by the 1M-char
  sentinel-lookalike test (< 1 s, hard 20 s thread timeout) and the round-trip test.
- **L1 correction (round 1 premise was wrong):** in serde-saphyr 2.1.1 `Options::default()` resolves
  `NonFiniteFloatPolicy::Default` to Reject. So `.nan`/`.inf`/`-.inf`/`1e400` were already rejected with a generic
  message, and no silent-`null` path existed. The explicit `Reject` is kept as hardening: it pins the behaviour across
  saphyr upgrades and gives a specific static message.
- **I4 (residual, accepted for P1):** decimal integers beyond i64/u64 become finite f64 and lose precision. Overflowing
  hex/octal/binary literals fall back to strings. This matches kubectl (go-yaml), affects user-typed text only, is
  visible in the dry-run diff before any ticket, and typed int fields are rejected by the API server. A possible
  follow-up after P1 is a custom visitor that rejects integer-shaped f64.
- The GREEN commit's change to `tests/manifest_yaml.rs` is rustfmt reflow of the newly added RED tests only. No
  assertion changed, and over the whole range the test file only gained lines.
