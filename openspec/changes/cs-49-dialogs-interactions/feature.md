# CS-49 — Feature: dialogs & interactions

## User story
As a k8x user I can act on any resource from its row menu, confirm a change in a dialog that clearly dims the app, and start a port-forward from one obvious control, without clipped popovers or dead-end Retry buttons.

## Behaviour
- **Row menu**: Open · Describe · Edit YAML · Port-forward · Restart/Scale · Cordon/Uncordon · Evict · Copy name · — · **Delete**. Items that don't apply to the kind are absent; items that are blocked are disabled with a visible reason (RBAC, protected object, safe cluster).
- **Scale / Restart**: step 1 (set replicas / read what will happen) → Review runs the server dry-run → Confirm. Confirm only; no typed phrase. Delete still needs `delete`; force delete `force delete`.
- **Errors**: Retry appears only for conflicts, throttling and 5xx. "Needs the desktop app" shows Close only.
- **Port-forward**: one control per place. The popover/dialog opens next to the control and stays fully visible.

## Out of scope
Evict backend (dormant slot), inspector ⋯ menu, hit-target tokens (CS-43), terminal, Helm.

## Evidence
No manual GUI evidence needed to merge until the first demo (#32). Unit tests listed in `tasks.md` are the acceptance.
