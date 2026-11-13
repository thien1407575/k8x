# cs-06b-2a-ns-subset-labels — Security review (security-reviewer subagent, 2026-11-13)

Scope: `git diff 25be880...HEAD` — 42 files, zoneA=0, zoneB=8.

**SECURITY VERDICT: APPROVE.** No Critical or High findings.

## Checked, no finding

- **Labels:**
  - Built only when `include_labels` is set.
  - Sanitized and capped: key 317 chars, value 63 chars, 32 items, 4096 bytes, with `truncated`.
  - Secret-looking keys are redacted on the raw key.
  - The default wire bytes are unchanged (`skip_serializing_if`).
- **Logging:** no logging of labels or upserts.
- **Watch lifecycle:**
  - At most 6 namespaces, and the per-cluster cap of 8 is still enforced in Rust.
  - Opens are sequential.
  - A superseded run closes what it opened.
  - Errors are isolated per namespace.
- **Inputs:**
  - `-n` elements are DNS-1123 validated before any IPC.
  - `-L` keys are validated and display-only.
  - Copy-as-kubectl refuses a subset.
- **Hygiene:** no `unsafe`, unwrap or panic in production; no dependency changes; no Zone A files; `bindings.ts` is additive only.
- **UI:** label keys and values render as text only.

## Follow-ups (must land in cs-06b-2b, each with an acceptance test)

- **MEDIUM (Q9):** the merged hard cap ignores `staging` rows (`liveMulti.ts:153-168, 201-206`), so 6 × 50 000 rows can be staged. After a merged tooLarge, the part rows and staging are kept in memory (`App.tsx:969-983`). Fix:
  - count `rows.size + staging.size` in rules 1–3;
  - after tooLarge, drop the parts to count-only placeholders;
  - optionally pass a per-namespace `max_rows = ceil(50000/N)` to Rust.
- **LOW:** closes from `stopWatch`, the tooLarge effect and unmount are fire-and-forget (`App.tsx:931-940, 976-981, 802-804`). The next `run` must await the pending closes.
- **LOW (optional):** `includeLabels` sends all labels. Add a `labelKeys` allow-list when `--show-labels` is off.
- **INFO:** `route.ts` does not accept label flags from a deep link (the safe direction). Align the `q` guard in 2b.
