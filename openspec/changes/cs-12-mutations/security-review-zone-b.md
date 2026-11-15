# Security review — cs-12-1 mutations backend + IPC (Zone B)

Reviewer: security-reviewer subagent (Opus, static review of `2904fc6..10ebcba`). **Verdict: APPROVE.** No
Critical/High/Medium findings.

## Verified
- **Validation:** `ResourceRef` validation leaves no path injection, and cluster-scoped targets are refused before any request.
- **Allow-lists:**
  - Scale is limited to apps/v1 deployments/statefulsets/replicasets, using the `scale` subresource with replicas
    0..1000 (merge patch).
  - Restart is limited to apps/v1 deployments/statefulsets/daemonsets, using a strategic merge of `restartedAt` with
    the timestamp fixed at prepare. A paused Deployment is refused.
- **Delete:** delete is Background with a `preconditions.uid`. Force delete is limited to core/v1 pods
  (`gracePeriodSeconds:0` plus the uid precondition). A force delete on a non-pod is refused before any request.
- **Dry-run:** prepare runs a server `dryRun=All` of the exact request. Execute replays the stored bytes, and only the
  dry-run flag differs. The force flag is bound to the ticket.
- **Tickets:**
  - Single-use, consumed under one lock. TTL 120 s, capped at 4 per window and 16 per process.
  - Bound to the window, the cluster and the connection (`Weak::ptr_eq`). Window and cluster epochs are captured before
    the first await, so the CS-09 M1/L1 race is closed. The app re-checks `Arc::ptr_eq` and revokes on mismatch.
  - Cleanup runs on window reload/destroy, disconnect and reconnect-replace.
- **SSAR:** verb, resource and subresource are correct for each action. The response is capped at 64 KiB. It fails
  open for display only, and execute never consults it.
- **Errors:** messages are static (409 OBJECT_CHANGED_HINT, 422 Invalid, others through `map_kube_error` with an
  empty message and a token-filtered reason). Bodies are capped (GET 4 MiB, errors 64 KiB). Every await has a timeout.
- **Hygiene:**
  - No content logging, no banned constructs, no new deps.
  - The bindings were regenerated.
  - There is no agent path, and the implementer edited no acceptance test.

## Findings
- **L1 (fixed by the spec owner in this commit):** `send_mutation` would send a delete body without `dryRun` if the
  stored body were not a JSON object. It is unreachable today, and the code now fails closed (`invalid_response()`).
- **L2 (follow-up, design-level):** scale and restart tickets are not bound to the object's uid. If the object is
  deleted and recreated within 120 s, execute patches the new object. Follow-up: add `metadata.uid` from the prepare
  GET to both patch bodies, so the apiserver returns 409 and it maps to OBJECT_CHANGED_HINT. This requires amending
  the design and tests.
- **L3 (optional):** no cap on in-flight prepares per window (same profile as CS-09). It only matters with a
  compromised renderer. Optional per-window semaphore (4).
- **I1 (info):** `deny_unknown_fields` does not reject extra keys on unit variants of the internally tagged enum.
  This is harmless because the body is built server-side from the variant. Context and cluster override fields are
  rejected, and a test covers this.
