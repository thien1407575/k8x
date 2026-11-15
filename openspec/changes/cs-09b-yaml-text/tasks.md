# CS-09b — Tasks

> Routing: Zone B -> OpenCode (cheap model) on `ai/oc/cs-09b-yaml-text` stacked on this branch; escalate to Claude
> Sonnet after 2 CI failures (the design 2.2 emitter is the likely escalation point). The Zone C line is on the same
> branch. Acceptance tests are READ-ONLY. `design.md` 1-2 are FROZEN.

## Allowed files (exact paths)
- `crates/k8x-kube/src/manifest.rs` (Zone B: parse, render, the `format` fields; doc comments incl. `ManifestFormat`,
  the `ManifestDryRunRequest.text` comment and the module header)
- `ui/src/components/yaml/ManifestEditor.tsx` (Zone C: the `"JSON"` fallback label only)
- `ui/src/lib/bindings.ts` only if `just gen-types` after the doc-comment edit gives a real diff; never commit a
  CRLF-only diff
- `docs/vi/design/ipc-contract.md` section 29 items 3-4 ("Wire la JSON ..." becomes YAML text), spec owner
- NOT allowed: `Cargo.toml`, `Cargo.lock`, `crates/k8x-app/**`, `crates/k8x-kube/tests/manifest.rs`, any acceptance
  test, `zones.toml`

## Verification
- `cargo nextest run -p k8x-kube -E 'binary(manifest_yaml) | binary(manifest_yaml_alloc) | binary(manifest)'`: all green
  (`CARGO_BUILD_JOBS=4`, under `timeout`; `cargo check -p k8x-kube` alone fails by design, use `--all-targets`/nextest)
- `pnpm -C ui exec vitest run src/components/yaml src/lib/manifest`
- `just kind-up` then `just it "-E 'test(e2e_kind_manifest)'"`: 4 e2e tests (the YAML one is new, unverified by the planner)
- `just check`, `just ui-check`, `just guard`

## Constraints
- No new dependency (`Cargo.lock` byte-identical); no `unwrap`/`expect`/`panic!` in production paths, no `unsafe`,
  no `#[allow]` / `eslint-disable`.
- Never use `serde_saphyr::Error` Display/Debug/render in any returned or logged text (snippet and payload leak).
- Never log document text. Errors are static + `line L, column C` only.
- The size check stays first; `exceeds_depth` stays the depth authority.
- Mock mode (`ui/src/lib/manifest/manifest.ts`) is NOT changed: it stays pretty JSON with `format: "json"`.

## Definition of Done
- [x] 17 Rust + 2 UI acceptance tests green; merged `tests/manifest.rs` (33) still green; `just check` + `just ui-check`
      + `just guard` green
- [x] `render_manifest` / `parse_manifest_text` / `ManifestFormat` doc comments no longer say "JSON in CS-09-1"
- [ ] `security-reviewer` (Zone B) APPROVE, focus: Y1-Y6, error hygiene, the design 2.2 escaping rule
- [x] No new `unsafe` or dependency; `Cargo.lock` unchanged
- [ ] PR from template: AI disclosure + Zone B (+ C line) + security checklist + EVD-cs-09b-1..3
