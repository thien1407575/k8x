# CS-39 — G1 design review (Opus, self-approved per DECISIONS #52)

VERDICT: APPROVED
Reviewed-Commit: 2263364af521a5bea7e165621ce816bec7cf6031
Reviewer: Claude Opus 5.5 (interactive), 2026-11-25
Mockup: https://claude.ai/artifact/FXJRrxzeuizYVCjaNB1HXb (private)

## Checked
- Scope matches the maintainer request (click a pod port in the Inspector -> port-forward); reuses the CS-11 flow, no IPC/bindings/dependency change. Zone C confirmed.
- Frozen interfaces (design §1) are additive and optional; Ports line byte-identical without onPortForward.
- Security: cluster strings via displayText as text nodes; trigger lookup by exact testid comparison (no selector interpolation); request body unchanged (clusterId/namespace/pod/remotePort/localPort); not safe-gated (CS-37 OQ-37-2).
- a11y: aria-disabled + aria-describedby reasons, focus returns to the same chip, >=24px target, colour never the only carrier. #57 exception for the chip text (port number) is valid.

## Rulings on open questions
- OQ-39-1: loosen Icon.test.tsx to invariants — DONE by Opus in this commit (integrity-ack): original 13 names stay first and in order; additions unique + kebab-case.
- OQ-39-2..7: planner recommendations accepted as written.
- OQ-39-8: red state is confirmed by the first ui job run.

## Ordering
CS-39 runs before CS-38 (same container cards / App.tsx). CS-38 rebases on CS-39 and reuses the port-forward icon.
