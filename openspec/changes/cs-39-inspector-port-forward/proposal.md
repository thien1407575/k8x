# CS-39 — Port-forward from the pod Inspector

## Why

Maintainer 2026-11-25: "trong inspector của pod cho thêm khả năng forward port khi click vào port".

Today the pod Inspector (Containers section) prints each declared port as dead text (`http 8080/TCP`, `InspectorView.tsx` ~l.759). To forward it the user must leave the Inspector, select the pod row in the grid, press Shift+F (or open the palette) and re-pick the port from a list that duplicates what they were just looking at. The port they are looking at should be the entry point.

## What

- In the pod Inspector, every **TCP port of a main container** gets two controls side by side (Freelens-style, amendment 2026-11-25): the port **text chip** `8080/TCP` and a separate **forward icon button** (DECISIONS #57).
- Click the **port text** → forward **at once** to a random free local port (`localPort 0`), no dialog; the chip shows `starting`, then its active state; a failure shows inline.
- Click the **icon button** → the **existing** `PortForwardDialog` (CS-11) opens anchored to that button with that port **preselected** (popup to choose the local port); focus returns to the icon button on close.
- A port already forwarded by this window shows its **active state** (`127.0.0.1:<local>`) on the chip and, instead of starting a duplicate, a chip click opens the existing forwards list (CS-11 badge list); the icon button stays available for a second local port.
- UDP / SCTP ports are shown but not actionable (`aria-disabled` + reason text) — CS-11 forwards TCP only.
- Deleted pod / pod not `Running`: buttons disabled with a reason.
- **Safe cluster does not gate it**: port-forward stays allowed (CS-37 design §5, "Not guarded: … port-forward (allowed, OQ-37-2/proposal)").

## Non-goals

- No backend / IPC change: reuse `port_forward_start` through the existing App paths (`startPfFlow` → `confirmPfFlow` → `startForward` for the icon; `startForward(flow, port, 0)` for the port text). No new command, no `bindings.ts` edit, no new dependency. No browser opening after a quick forward.
- No port-forward from init / ephemeral container ports (the CS-11 dialog only offers main-container ports — `declaredPorts`).
- No new local-port rule (empty = any free port, 1024–65535 otherwise — unchanged).
- No Service port-forward changes (CS-25), no forwards list changes.
- No new command id / keybinding: the existing `resource.portForward` (Shift+F) stays; this adds one more surface to the same flow.

## Zone / risk

Zone C, lane ui, 2 slices. Touches `InspectorView.tsx`, `PortForwardDialog.tsx`, `Icon.tsx`, and a prop-threading edit in `App.tsx` (hot file). One existing test pins the icon name list (`Icon.test.tsx:23`) — see tasks.md "Integrity-ack". No security surface changes: the request still carries exactly `clusterId/namespace/pod/remotePort/localPort` (`startPortForward` contract), bound to 127.0.0.1, cluster-bound to the window (DECISIONS #34).

## Depends on

CS-11 (port-forward), CS-25 (shares the forward list/state), CS-37 (safe-cluster semantics: not gated). Coordinate with **CS-38** (icon-first actions), which may also add a `port-forward` icon and will touch the same container cards in `InspectorView.tsx` — see tasks.md.
