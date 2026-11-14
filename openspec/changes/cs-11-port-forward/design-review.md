# Design review — cs-11-port-forward (11-1 Zone B backend + IPC, 11-2 Zone C UI)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `45290d3`, `30072d4`, `43ff9b5`; designer (Sonnet) `9221ac3`,
`4b13140`; qwen spec review PASS (1 MINOR: DECISIONS #35 wording); qwen design review round 1 PASS (4 MINOR).

VERDICT: APPROVED
Reviewed-Commit: 4b13140

Implementation may start: 11-1 first, then 11-2 stacked on 11-1 green. Rulings below are binding.

## Rulings
- **Q1 (DECISIONS #35):** port-forward runs natively (kube-rs) on the window's connection. It never calls kubectl, never
  uses an overlay and never uses current-context. #35 is amended in this commit.
- **Q2 (caps):** 16 connections per forward, 32 per process; 8 forwards per window, 16 per process; 15-minute idle timeout.
  No extra confirmation for prod clusters (same as #37).
- **R1 (byte format):** do not reuse `formatMemoryBytes` (it uses binary units and prints `0Ki`). Add a small local
  formatter in the 11-2 UI with decimal units: `0 B`, `1.2 KB`, `48 KB`, `3.4 MB`, `1.1 GB`, one decimal below 10. It goes in
  the 11-2 allowed files. The mockups are authoritative.
- **R2 (portal):** the dialog and list render inline, as in cs-06b-2c-1 R2. If an ancestor clips them, use `position: fixed`.
  A modal dialog must trap focus and return focus to its trigger.
- **R3 (B30):** `parseLocalPort` trims its input first, then applies the `""`/`"0"`/digits rules (as the stub and test pin).
- **R4 (B37):** the statusbar badge is hidden when the count is 0. 11-2 adds an implementer test that asserts no badge at 0
  and `1 forward` at 1. Do not rely on App.icons.test.tsx.
- **Security:** a Zone B security-reviewer (Opus) APPROVE is required on 11-1. It checks the CS-10b M1 pattern: cancel
  in-flight starts on cleanup, explicit `abort` on every path, a 127.0.0.1-only bind, no payload logging and static
  errors. At merge, the spec owner adds R3 (handshake via `Client::connect`) to docs/agent/03-security.md and adds a
  `port_forward_*` section to ipc-contract.md (11-1 may draft it).
