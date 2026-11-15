# CS-09b — YAML text for the manifest editor

## Why

CS-09 shipped the manifest editor with JSON on the wire because no YAML crate was a direct dependency (design Q1,
fallback D1). The maintainer approved `serde-saphyr 2.1.1` (DECISIONS #39; direct dep of `k8x-kube`, already in
`Cargo.lock`, `cargo deny` green). Operators think and review in YAML (`kubectl get -o yaml`), so the editor must
show and accept YAML. The wire is already format-neutral (`text` + `format`), so this is a small vertical slice.

## What Changes

- `k8x-kube` (Zone B, `manifest.rs` only): `render_manifest` emits YAML (`format = yaml` in view, dry-run `Ready`,
  apply `Applied`); `parse_manifest_text` parses YAML with a saphyr `Budget` (one document, no anchors/aliases,
  node and depth caps) after the unchanged 1 MiB size check. Meaning-changing YAML (merge keys, custom tags,
  duplicate keys) is rejected. Errors stay static + `line L, column C`.
- Display guarantees unchanged: same normalization, same Secret masking, bidi/invisible/control characters still
  visible and lossless (as YAML double-quoted escapes — see design §2.2).
- The SSA request body stays compact JSON re-serialized from the parsed value; tickets, ownership, caps, conflict
  and invalid mapping are untouched.
- `ui/` (Zone C, one line): the toolbar label says `YAML` (not `JSON`) before the object has loaded.

## Out of scope

Monaco / `monaco-yaml` / CS-13 (after P1, DECISIONS #39). Mock mode (no backend) keeps its pretty-JSON fixture
with `format: "json"` — self-consistent, needs no YAML library. No new dependency, no Zone A change.
