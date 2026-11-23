# CS-31 — G1 security design review (Zone B)

Security-Design-Review: APPROVE-WITH-CONDITIONS (security-reviewer, Sonnet, 2026-11-20) on c2c8476
Recorded and ruled by: Opus 5.5 (interactive 10a294e7)

Zone check: correct. k8x-core / k8x-app = Zone B; k8x-config part = Zone A, split out as cs-31a (Opus + Fable).
Pop-outs reuse `cw-*` (capabilities/default.json already lists main + cw-*; listen/unlisten only) — no
tauri.conf.json / capabilities / label-scheme change. No BLOCKER / HIGH.

## Findings
- MED-1 namespace / target are length-capped only (design.md:42, layout_contract.rs:275). A hand-edited
  layout.json can inject `..`, `?`, `#`, control or bidi characters into kube request construction once a
  restored tab is focused. REQUIRED: namespace = `*` or DNS-1123 label; target = closed grammar (current
  activity target shapes, no `..` `?` `#` whitespace/control/bidi); invalid -> drop that tab. Same check in
  `ActivitySeed::validated`.
- MED-2 `is_valid_layout_key` pinned too loosely (layout_contract.rs:88-104). REQUIRED: reject every
  `char::is_control`, Unicode bidi/format chars (U+202A-202E, U+2066-2069, U+200E/F, U+2028/2029, U+FEFF)
  and surrounding whitespace; keep `/` and `:` valid (EKS ARNs, GKE). Cap is in BYTES. The key is a JSON map
  key only — k8x-config never derives a filename or path from it.
- LOW-1 corrupt-file overwrite. RULING (Opus): after `Defaulted(BadShape|NotJson|TooLarge)` the store is
  READ-ONLY for the session — `layout_save` is a no-op until `layout_reset` (explicit user action) —
  so a hand-edited file is never silently replaced. Pin in layout_state tests.
- LOW-2 multi-process last-writer-wins: ACCEPTED for v1 (atomic rename, no file lock); document in design §3.
- LOW-3 "never log layout content": add a DoD check + guard test that `k8x-app/src/layout.rs` has no
  tracing/println/Debug output of LayoutDoc / WireLayout.
- LOW-4 seed timing: UI calls `layout_take_seed` once on mount AND on `k8x://layout-seed`; pin in 31-3 wiring test.
- NIT-1 cs-31a (Zone A, k8x-config) is a separate branch/merge; zone-guard will flag it otherwise.
- NIT-2 `layout_pop_out` / `layout_redock` return `()` — no label reaches the webview (pop_out_response_carries_no_label).

## Conditions carried into tasks.md (red pass 2 before any code slice)
1. MED-1 validation in 31-1 layout.rs with red tests in a NEW file (e.g. crates/k8x-core/tests/layout_charset.rs;
   layout_contract.rs stays read-only): `..`, `/` in namespace, `?`, `#`, `\r`, `\u{7f}`, U+202E.
2. MED-2 key tightening + tests.
3. LOW-1 read-only-after-defaulted policy pinned in layout_state tests.
4. cs-31a acceptance bullet: the layout key is never used as a filename or path.
5. DoD: no logging of layout content (LOW-3).
6. 31-3 wiring test: seed taken on mount and on event (LOW-4).
7. Missing tests: (a) no layout command wire signature has a cluster/key/label parameter; (b) owner_window /
   windows_bound_to never elect a pop-out or unbound window; (c) all seven layout commands agentAllowed:false
   and no MCP tool registered; (d) no deep link (T13).
8. Any capability / label / tauri.conf.json change = stop and escalate (Zone A). G2 re-verifies the diff touches none.
