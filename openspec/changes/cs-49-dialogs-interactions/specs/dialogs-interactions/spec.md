# Spec delta — dialogs & interactions (CS-49)

## ADDED Requirements

### Requirement: Modal backdrops dim the page
Every modal overlay SHALL use the `bg-scrim` token (`--color-scrim`, a hex colour in `@theme` with a light override) with an alpha modifier (`bg-scrim/50`), never the page colour.

### Requirement: Restart has a Review step
The Restart dialog SHALL open on an explanation step and SHALL run no dry-run until the user presses Review. After the dry-run it SHALL be Confirm-only (no typed phrase), as Scale is (#40).

### Requirement: Replicas is a number with a stepper
The Scale replicas field SHALL be `type=number`, `min 0`, `max MAX_SCALE_REPLICAS`, with icon-only `Decrease replicas` / `Increase replicas` buttons (#57) that clamp to the range. The subtitle SHALL name the Kind in singular title case.

### Requirement: Retry only for retryable errors
The dialog SHALL show Retry only when `isRetryableError(error)` (k8s 409, 429, 500, 502, 503, 504). A non-retryable error (including "needs the desktop app") SHALL show Close only.

### Requirement: Complete row menu
The row menu SHALL list, in order: Open, Describe, Edit YAML, Port-forward (pods, services), Restart/Scale (workloads), Cordon/Uncordon (nodes), Evict (pods, only when enabled), Copy name, a separator, Delete. Pod rows keep Logs and Shell first and show a single Port-forward entry. Delete SHALL be styled destructive and be last.

### Requirement: Disabled items explain themselves
A disabled menu item SHALL expose a visible reason linked by `aria-describedby`. Protected targets disable Delete (#51); a safe cluster disables Restart, Scale, Cordon, Uncordon, Delete and Evict (#55) with the safe-cluster reason, and Shell stays blocked. Reads, Edit YAML (Apply is gated in the editor) and Port-forward are never disabled by these rules.

### Requirement: Popover is never clipped or covered
The port-forward popover SHALL render in a portal on `document.body`, `position: fixed`, at `z-50`, placed by `placePopover` so that it stays inside the viewport (flipping above when there is no room below).

### Requirement: One forward entry per context
Each surface (pod Inspector container card, Service Inspector port row, list row menu) SHALL have exactly one control that starts a port-forward. Port text in the pod Inspector is not a start control.

## Unchanged (cross-reference)
- #40 typed `delete` / `force delete`; #51; #55; #57; #36; #34.
