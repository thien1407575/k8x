# cs-08a-row-keys-describe — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `85991e5`), against `proposal.md`/`design.md`/`tasks.md`/`specs/` (frozen, commits `d97d8fd` + `b0e28fc`), the committed acceptance tests, `docs/vi/design/ui-shell.md` and `ipc-contract.md` ("Cập nhật CS-08a").
Reviewer: Claude (architect), per DECISIONS #28.

## Assessment

- All 91 acceptance tests (29 Rust + 62 UI) map to B1–B15 (feature §3.1); untested parts cite EVD-cs-08a-1/2/3. Test-count table re-verified by the designer (Rust 240 / 24 red, UI 349 / 49 red).
- Security posture is right for Zone B: validation at the IPC boundary **and** in `describe_pod` before any request (0-request tests); one read-only `GET pod` with a 10 s timeout; Secret values structurally impossible (references only); name-based redaction via `is_sensitive_key` (called, not modified); last-applied dropped; command/args omitted; every string sanitized + byte-capped, every list capped with `truncated`; static error for undecodable bodies; double sanitization in the UI; no logging of pod/ns/payload.
- Rulings Q1–Q9 are applied verbatim (feature §9.1). State matrix (feature §5 / ui-ux S1–S12) is complete; frozen copy (feature §6) is exact.

## Rulings on remaining notes (feature §9.2)

1. **`message` fields** — not displayed in 08a (frozen helpers win). Surfacing state/condition messages (kubectl parity) is a follow-up for CS-08b; the wire is unchanged either way.
2. **Unpinned DTO fields** (phase, hostIp, priorityClass, createdAt, ports, ready) — ui-ux.md proposed placement **accepted**.
3. **Section numbering** — accepted; Claude resolves the ui-shell.md append collision with CS-06b-1 at rebase time (CS-08a's section becomes the next free number).
4. ui-ux.md proposals (token tint for the selected row, skeleton immediate, hint below `pods-scroll`, plain `overflow-auto` body, Retry on the unsupported-target frame, empty lists hidden) — **accepted**.

## Corrections the implementer MUST follow

1. **Row `id` scheme (ui-ux §6 proposal) is ambiguous** — `pod-row-<namespace>-<name>` collides (`a-b`+`c` vs `a`+`b-c`, both DNS labels allow `-`). Use a separator that cannot appear in a DNS-1123 **label** (the namespace): `pod-row-<namespace>.<name>` — the first `.` always ends the namespace, so the id is unique per `rowKey`. Only stability/non-emptiness are pinned by tests, so this is a free choice.
2. The B4 rule "keydown handled only when the target is the grid itself" is mandatory — child controls (Logs button) must never trigger row actions (P12).
3. Base will be rebased by Claude onto the integration branch after CS-06b-1 merges (conflict hotspots: `App.tsx` `onViewKeyDown` + `<PodsTable>` props, `PodsTable.tsx`, docs appends). Start coding only from the rebased branch.

## Notes for the implementer

- Order: Rust first (`describe.rs` → `inspect.rs` → `just gen-types`, no drift), then pure UI (`rowKeys.ts` → `selection.ts` → `inspect.ts` → `api.describePod`), then `PodsTable.tsx`, `InspectorView.tsx`, `App.tsx`.
- `is_dns1123_*` is `pub(crate)` in k8x-kube: `inspect.rs` builds its own capped, escaped messages (W6 no-echo).
- No `tracing` of pod/ns/payload; no `unwrap`/`expect`/`panic!`/`unsafe`; no new dependency; no Zone A file (`client.rs`, `*redact*` read-only use only).

## Follow-ups (not blocking)

- Literal env values with non-sensitive names can still carry credentials (e.g. `DATABASE_URL=postgres://user:pass@…`) — kubectl parity today; consider masking URL userinfo in a later change.
- State/condition `message` display (see ruling 1).

Rebase note (Claude, 2026-11-12): branch rebased onto integration 35c8a4b (CS-06b-1 merged); `git range-diff` shows feature.md/ui-ux.md patch identical (85991e5 = 55ca5a9) — approval carried over. ui-shell.md CS-08a section renumbered §15 → §16 (CS-06b-1 owns §15).

VERDICT: APPROVED
Reviewed-Commit: 55ca5a921d688ad042111bdc1cb01f1381dd0da9
