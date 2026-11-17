# Review 23-3 (Zone A) — Fable 5.2 security-reviewer, 2026-11-17

Diff 835203c..b900f2a. VERDICT: **APPROVE** (no Critical/High/Medium).
(1) capability narrowing PASS: Channel fetch is ACL-exempt (tauri-2.12.5 webview/mod.rs:2080-2083), and invoke is unchanged. (2) window_open/take_intent PASS. (3) register_main loaded=false PASS. (4) pins b900f2a are exact and not weakened. (5) core additions are pure.

Findings and Opus rulings (provisional, maintainer ratifies per CS):
- LOW-1 window.rs:281: a pending intent survives a manual bind to another cluster. → FIX in fix-up **23-3f**: clear `intent` in `bind`.
- LOW-2 window.rs:294: a duplicate window can appear between take_intent and bind (the cap still holds). → ACCEPT for v1, revisit in 23-4 if the UI shows it.
- LOW-3 window.rs:554: the title filter misses U+2028/2029, zero-width chars and tag chars. → FIX in 23-3f: extend the filter, with tests. Rejecting unknown contexts is deferred (the kubeconfig context list lives in a different layer).
- LOW-4 default.json:8-10: core:window/webview/app defaults are unused (get-all-windows, title, devtools). → FIX in 23-3f: drop all three and re-pin packaging.rs, as an Opus integrity-ack. 23-4 listeners use event allow-listen only.
- INFO allow-listen cross-target: track with req 6 in 23-4.

23-3f: Zone A fix-up. The Opus implementer writes it and Fable re-reviews the fix-up diff only.
