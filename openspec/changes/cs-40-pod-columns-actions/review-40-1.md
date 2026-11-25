# Zone B slice review — 40-1 (diff 32b8955..c59180a)

VERDICT: APPROVED (security-reviewer, 2026-11-25)

- Wire carries only container/port names, numbers, protocol/state enums; default-container annotation value leaves the backend only when it equals a kept, sanitised container name. All strings `sanitize_capped`. No unwrap/expect/panic/unsafe, no new deps, no new logging/IPC.
- Caps MAX_POD_PORTS=32, MAX_POD_CONTAINERS=16 per design §2; port/protocol/state validation per §2 rules 1-3; wire shape (P8) and regenerated bindings match.
- Test edits: pod_row_ports.rs rustfmt-only; wire.rs / pod_table.rs add new fields to literals only (I-6).

Findings -> CS-H2:
- R40-1-L1 LOW resources.rs:121-149 — ports collected from all containers but `containers` capped at 16; a port's `container` may be absent from `containers` (40-3 menu must not assume membership).
- R40-1-N1 NIT resources.rs:58,63 — intra-doc links render as raw text in bindings.ts JSDoc.

Accepted, not findings: eslint on 40-2 red stub podPorts.ts; pre-existing cargo-deny advisory.
