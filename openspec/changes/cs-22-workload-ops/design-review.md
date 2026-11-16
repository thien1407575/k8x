# cs-22-workload-ops — Design review (Claude, 2026-11-16)

Reviewed: `feature.md` + `ui-ux.md` + `mockup/index.html` (commit `58752f2`), against `proposal.md` ("Đã chốt (2026-11-16)"), `design.md`, `tasks.md`, `specs/workload-ops/spec.md` and the red tests (`9ee779b`, `66c06d4`, ruling `3827a7a`).
Reviewer: Claude (architect), DECISIONS #28. Maintainer reviewed the clickable mockup (artifact) and approved it on 2026-11-16 ("ok duyệt mockup").

## Rulings
- Every CS-22 action — undo, cordon, uncordon, drain (risk options included) — is Confirm-only after the server dry-run (maintainer 2026-11-16). CS-12 phrases (`delete`, `force delete`) are unchanged.
- Drain dialog: context + node always shown as text; pod preview grouped Blocked / Will be evicted / Skipped; Confirm disabled while blocked pods exist and the matching option is off; risk options are explicit checkboxes, default off; during execution Esc does not close (only "Cancel drain"); after cancel / timeout / abort the node stays cordoned and the UI says so.
- The 14 spec conflicts in `ui-ux.md` §7 are accepted with the designer's recommendations, notably:
  1. Toolbar button "Rollout…" (and `resource.rolloutUndo`) opens the rollout panel; the revision is chosen from a history row ("Undo to"). The panel is a read and opens even when undo is denied.
  2. Before CS-21 merges, the rollout panel is a local docked panel inside the ResourceTable area; 22-4 must not touch the app right zone. It moves into the Inspector in 22-6.
  3. A PDB 429 during prepare is NOT counted in `blocked_count` (blocked = unmanaged + emptyDir only). 22-3 adds a test pinning this.
  4. No IPC for `DrainSession::revoke` (newest ticket wins; cap + TTL clean up).
  5. Client-side "elapsed" clock only — never a remaining time or next-retry delay; retry rows read "retry N".
  7. `node_drain_execute` error with no `Finished` event → error + "The drain may have started. Check the node before trying again."
  13. Cluster row in the context block only when the window already knows the cluster display name.
- Mockup-only artefacts (scenario selector, compressed timings, predicted revision number after undo, `type=number` time-budget input) are NOT requirements; `ui-ux.md` wins.

## Notes the implementer MUST follow
- Only files listed per slice in `tasks.md`; slice order 22-0 (Zone A docs: Opus + Fable) → 22-1 → 22-2 → 22-3 (Zone B, security-reviewer) → 22-4 → 22-5; 22-6 waits for CS-21 to merge.
- Queue position (DECISIONS #42): code starts after CS-21 and the P1 close-out items.
- The mockup is a reference for layout and states, not code to copy into `ui/src`.
- Every UI slice ends with a web demo (fixture mode) for maintainer review before merge.

VERDICT: APPROVED
Reviewed-Commit: 58752f210d46d8c1b85526445f1a7a90fc19f8d1
