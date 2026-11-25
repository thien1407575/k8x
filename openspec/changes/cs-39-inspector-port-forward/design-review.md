# CS-39 — G1 design review (Opus, self-approved per DECISIONS #52)

VERDICT: APPROVED
Reviewed-Commit: 38b6b0d4cee3d2ff5f50905cf5d98f0810500a15
Previous-Reviewed-Commit: 2263364af521a5bea7e165621ce816bec7cf6031 (G1, before the 2026-11-25 amendment)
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

## G1b — re-gate after the Freelens-style amendment (Opus headless tick, 2026-11-25)

VERDICT (G1b): APPROVED — amendment 38b6b0d (spec) + ea3375c (rewritten planner red test).

### Checked
- Matches the maintainer request: port TEXT = quick forward to a free local port (no dialog), forward ICON = dialog preselected. 39-1 untouched.
- Backend already supports `localPort 0` = OS-chosen free port (k8x-kube `port_forward_session.rs` doc + `validate_local_port(0)` test); request shape unchanged (clusterId/namespace/pod/remotePort/localPort), bind 127.0.0.1, cap 8 unchanged. No new IPC/bindings/setting/command id. Zone C stays.
- Quick-forward path reuses the single `startForward` start path; pinned-cluster null => typed `notFound` rejection (same as `startServiceForward`). Errors rendered via the dialog's `startErrorText` as a text node (single source).
- Lifecycle is safe: `starting` + `aria-busy` blocks double-starts; rejection never unhandled; setState after unmount guarded; alert cleared on next attempt / pod change.
- Icon button stays enabled while active (second local port allowed) — consistent with the backend cap.
- `fee38b5` (old contract, never verified) is kept; 39-2 is a rework on top of it.

### Rulings
- OQ-39-9: accept — one `export` on `startErrorText`; fallback move verbatim to `lib/portForward/portForward.ts`. Never duplicate.
- OQ-39-10: accept — no confirmation for quick forward (maintainer, Freelens parity); not safe-gated (CS-37 OQ-37-2).
- OQ-39-11: accept — icon-button name `Port-forward <port>/<PROTO> of container <c>` in all states.
- Testid collision (container `dialog-x` chip vs container `x` icon, same port): accepted LOW. Impact limited to focus-return/anchor picking the wrong node of the same pod; no wrong request (handlers receive container/port as args, not via testid). Hardening (filter by `data-role` or per-control prefix) -> CS-H2.
