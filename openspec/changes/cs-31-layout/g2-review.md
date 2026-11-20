# CS-31 G2 review — slice 31-3 (UI, Zone C) + whole-change merge gate

- Date: 2026-11-21
- Diff: `88e862f..f922e7a` (73b8b66 component, b2adb49 wiring, 7b65003 EVD-6, 279eede IA-31-3-c,
  8e57e17/e6975f9/f922e7a G2 fix round)
- Verifier: worker EVD-6/EVD-7; Opus re-run: `just ui-check` 270/270 files green, `BASE_REF=88e862f just guard`
  zoneA=0 zoneB=0 test-integrity OK; worker `just check` nextest 1424/1424 (both former `layout_guard` reds green).
- Reviewer: typescript-reviewer subagent (Sonnet), read-only; Opus gate decision.

## Verdict: APPROVE-WITH-NITS (after one fix round, DECISIONS #46)

Security-design conditions: layoutIpc.ts is the only caller of `layout_*` and the only listener of
`k8x://layout-seed` (never emitted); seeds carry kind/namespace/target only (re-stripped in `seedFields`);
LOW-4 seed timing met (take on mount + per event, null no-op, adopt once, unlisten on unmount);
`restoreContextLayout` untrusted-input safe (try/catch, no spread, ratio clamp 200..800, no prototype pollution);
toasts static except the design-allowed verbatim `invalid` message; no logging of layout content.

## Fix round (G2-31-3, one round)
- MED-1 reload/load replaced the whole shell (lost unpinned + live session tabs) -> `mergeRestoredLayout`
  replaces only the persisted projection (Opus decision). Verified by Opus reading e6975f9.
- MED-2 reload/reset left the debounced save pending (could undo reload / recreate reset entry) -> timer and
  pending wire cleared before the IPC call and in `applyLayoutView`. Verified.
- LOW-5 `workbench.popOut` in a pop-out window -> unavailable result. Verified.

## Integrity
- IA-31-3-c (Opus, 279eede): planner-test assertion label `String(Object.create(null))` threw; replaced by index
  label, inputs and assertions unchanged.

## Whole-change gate (vs ai/cc/p1-integration)
- No `capabilities/**`, `tauri.conf.json`, `Cargo.toml`, `package.json`, `zones.toml` change; `bindings.ts` +154
  layout types only; no `tracing`/`{:?}` in core/app `layout.rs`, no console logging in UI layout modules.
- Zone A cs-31a: Fable APPROVE (g2-cs31a-review.md). Zone B 31-2: Fable G2 + fix round closed by Opus re-check.

## Findings -> CS-H2 (non-blocking)
- LOW-3 rebind drops a pending save for the previous cluster without flushing (<=500 ms of edits).
- LOW-4 `layoutGet` failure on bind: no baseline, window never saves, no toast (safe direction, no feedback).
- NIT `flushLayoutSave` sets the baseline before `layoutSave` resolves (failed save not retried on identical edit).
- NIT merge may show an unpinned tab and a restored pinned tab with the same target side by side.
- Pre-existing (not 31-3): raw NUL byte inside the `requestWindow` key literal in App.tsx makes grep treat
  App.tsx as binary; replace with a `\0` escape.
- Known limitation for the PR: multi-process last-writer-wins (LOW-2).
