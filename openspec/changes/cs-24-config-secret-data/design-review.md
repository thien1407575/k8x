# Design review — cs-24-config-secret-data

Reviewer: Sonnet design review (RECOMMEND: CHANGES, no BLOCKER) + Opus rulings 2026-11-17, applied in 7316beb.

- Stale reveal responses dropped via per-key generation; re-mask on Refresh/stale/disconnect/collapse.
- Panel 403/404 → IpcError::K8s{code:403|404} (same as object_view; kind:"notFound" stays connection-level).
- Throttle → K8s{code:429, reason:"RevealThrottled"} + distinct proposed copy; RevealOutcome::Throttled audited.
- Spec scenarios added: tooLarge, throttle, audit-on-failure, ConfigMap per-value Copy.
- A11y guidance (focus retention, aria-disabled, describedby hints, persistent live region, visually-hidden mask, button header).
- Maintainer has not reviewed the mockup yet (autonomous mode); listed in STATE.md "Maintainer pending".

VERDICT: APPROVED
Reviewed-Commit: 7316beb
