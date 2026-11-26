# CS-54 — UI/UX

Almost no UI: this change feeds data to screens other CS items redesign. Visual reference: `docs/vi/design/mockups/phase4-v1.html` (open it as a file). Ignore the "Mockup controls" bar and the "Notes" drawer — they are mockup chrome.

## Data ↔ mockup state map (what each fixture must let a reviewer see)
| Fixture | Mockup state to compare with | Consumer |
|---|---|---|
| `payments-gateway` Deployment 1/3, banner "Rollout stuck: ProgressDeadlineExceeded", ReplicaSets `…-7d9f6` (current, 1/3) and `…-5c4b8` (0/0), pods `…-2xkq8`, `…-h4m2c`, `…-r9vtn` | kind=Deployments, selected `payments-gateway`, Inspector tab Overview and Topology | CS-43/CS-46/CS-49 |
| Warning events `ProgressDeadlineExceeded ×14`, `BackOff ×52` | kind=Events, selected `payments-gateway.18a2f`; Deployment tab Events | CS-48 |
| `node-c` cordoned (Scheduling disabled banner, Uncordon + Drain…, 7 pods, capacity bars) | kind=Nodes, selected `node-c` | CS-48/CS-50 |
| `pay-tls` Certificate Ready=False, expiry | kind=Certificates, selected `pay-tls` | CS-48 |
| `payments-reader` Role, `payments-reader-binding` | kind=Roles / RoleBindings | CS-48 |
| `checkout-web` Ingress host → path → service | kind=Ingresses | CS-48 |
| Namespace `payments` (11 resources: 6 Pods, 2 Deployments, 2 Services, 1 Certificate) | kind=Namespaces, Delete dialog "deletes every resource inside" (type `delete`) | CS-45/CS-48 |
| Scale/Restart/Delete dialogs | dialog states "Scale Deployment payments-gateway", stuck-rollout warning, "Restart", namespace delete | CS-45 |
| Context pill `kiri-dev` | title-bar pill "Current cluster / context" | CS-52/CS-55 |

The namespace counts (6/2/2/1) must match the demo tables exactly. The acceptance tests guard only a subset, so the implementer verifies the rest by eye.

## The only new UI (slice 54-3, optional): demo strip
- A single 20px strip under the title bar: text "Demo data — changes are simulated" with an info icon (internal `<Icon>`; no new icon library, #36/#57), `role="status"`, neutral chrome tokens from `ui/src/index.css` `@theme` (no new colour, type scale only), no button, no dismiss.
- Rendered only when `isDemoMode()`; absent in a real build.
- Dark and light: reuse the existing muted surface/text tokens; contrast ≥ 4.5:1.

## Other labelling (no UI change)
- Terminal banner: `[k8x demo] simulated terminal — nothing runs here`.
- Port-forward ids `demo-pf-<n>`.

## States to verify in G2 (browser demo)
Mutation dialogs end in the normal "done" state. Drain on `node-c` shows the Blocked variant (PDB) with no Confirm. Drain on a clean node shows Confirm-only. YAML dry-run shows per-document ready/invalid. The terminal opens with the banner. The port-forward chip shows the local address. Failure paths (not-found target, spent ticket) show the existing error frames.
