# CS-40 — G1 design review (Opus, self-approved per DECISIONS #52)

VERDICT: APPROVED
Reviewed-Commit: d76271d6926f1654b78e60c8795d33ea8897adcb
Reviewer: Claude Opus 5.5 (headless ops tick), 2026-11-25
Mockup: `mockup.html` in this change (Artifact publish skipped headless; optional for the maintainer).

## Security design review (Zone B slice 40-1, DECISIONS #46)
- New wire data = container names, port numbers/names/protocol, container state, default container only. No env/args/image/secret data; nothing new logged.
- Untrusted cluster strings sanitised + capped in Rust (`sanitize_capped`, 253 chars); hostile specs bounded (`MAX_POD_PORTS` 32, `MAX_POD_CONTAINERS` 16); `u16::try_from` with drop (no clamp); unknown protocol dropped; missing status -> `Unknown` (never `Running`). No unwrap/expect/panic/indexing, no unsafe, no dependency, no new IPC. Pinned by `crates/k8x-kube/tests/pod_row_ports.rs`.
- Wire growth bounded (~1.2 MB / 5 000 pods before coalescing) — acceptable.
- UI: text nodes only, exact-equality lookups (no selector/RegExp interpolation); Shell stays safe-gated (#55, backend guard authoritative); port-forward allowed (#55), 127.0.0.1, localPort 0.
- 40-1 still needs a `security-reviewer` run on its diff (at its review / G2).

## Rulings
- OQ-1..OQ-10: planner recommendations accepted as written (row fields for containers; optional-on-wire first; shell RBAC pre-check deferred; subset CPU/MEM unlisted; no shell picker; Logs column visible; no per-port preselect; nodes header follow-up; short headers; reverse CS-17 Q7).
- OQ-11: keep `row-action-hint` — CS-39 adds an Inspector inline alert, not a toast mechanism.
- Integrity-acks: **I-6 sanctioned** for 40-1 (add fields to the two `PodRow` literals only, no assertion changes). **I-1, I-2, I-3 accepted**; sanctioned for the 40-2 implementer with exactly the scope of design §6 (I-1 drop the exact-list pin at podColumns.test.ts:23; I-2 the three literal header pairs -> short headers; I-3 the listed `hasUsageColumns() === false` / Q7 assertions), PR labelled `integrity-ack`. Nothing else in existing tests may change.
- Ordering: 40-1 (rust lane) now. 40-2 after 40-1 + CS-38 38-3; 40-3 after 40-2 + CS-38 38-1 + CS-39 merge (rebase points design §1).

## Re-review 2026-11-25 (design §2 "Wire (P8)" amended in c59180a)
- Amendment is a factual correction from the 40-1 verifier: `default_container` and `PodPortRow.name` take `#[specta(optional)]` only (serde unchanged, JSON keeps `null`) because specta emits `Option` as required on the Serialize side. Confirmed by the Zone B slice review (review-40-1.md, APPROVED). No scope or security change.
Reviewed-Commit: c59180af3c99197f1e96b1f2530a11ac42588824
