# cs-09-yaml-apply (09-1) — Zone B security review (security-reviewer subagent, 2026-11-15)

Scope: `crates/k8x-kube/src/manifest.rs`, `crates/k8x-app/src/manifest.rs`, `crates/k8x-kube/tests/manifest.rs`,
branch `ai/oc/cs-09-1-manifest` at `a3bd8b6`.

## Round 1 — SECURITY VERDICT: CHANGES REQUIRED

No Critical or High findings. One MEDIUM and three LOW. Rulings are the spec owner's.

### M1 (MEDIUM) — apply ticket not bound to the connection it was diffed against

- `crates/k8x-kube/src/manifest.rs:701-739` (`dry_run`): awaits the live GET and the dry-run PATCH, then calls
  `issue_ticket`. `Ticket` (`:888-896`) holds no connection identity; `apply` (`:766-780`) checks only window and
  `cluster_id`.
- Attack/failure: a disconnect or reconnect-replace during an in-flight dry-run runs `close_cluster` before the ticket
  exists. The ticket is then issued, and `apply` sends the body over the NEW connection (`state.connections[X] = B`)
  although it was diffed against A. The user confirmed a diff that belongs to a different cluster/identity (T2).
- **Ruling (frozen-surface change authorised):**
  - `ManifestSession::dry_run` and `apply` take `&Arc<ClusterConnection>`; the `Ticket` stores that identity
    (`Weak`, compared with `ptr_eq`); `apply` returns the same `unknown_ticket()` error when the identity differs, and
    sends zero requests (the ticket is kept, like every refusal).
  - Add `ManifestSession::revoke(id)`.
  - `k8x-app` `resource_manifest_dry_run`: after `Ready`, re-lock `state.connections` and `Arc::ptr_eq` against the
    connection used; on mismatch revoke the ticket and return a static error ("cluster connection changed — review
    again").
  - Session level: a per-cluster epoch bumped by `close_cluster` and captured at dry-run start; `issue_ticket`
    refuses when it changed (covers the window before the app-level re-check).

### L1 (LOW) — in-flight dry-run issues a ticket after the window was reloaded

- `crates/k8x-kube/src/manifest.rs:701-739`, `issue_ticket` (`:~830`): `stop_window_manifest_tickets` ->
  `close_window` runs on reload, but a dry-run in flight for the same label still issues a ticket afterwards. Ids are
  sequential `m-<n>`, so the new page could in principle name it.
- **Ruling:** per-window epoch bumped by `close_window` and captured at dry-run start; `issue_ticket` refuses
  (static error, no ticket) if the epoch changed.

### L2 (LOW) — expired ticket removed on apply (doc wording)

- `crates/k8x-kube/src/manifest.rs:~770`: an expired ticket is removed when `apply` meets it, while design D8 says
  "nothing consumed".
- **Ruling:** no code change; `design.md` D8 now reads "expired => refused and discarded" (done in the RED commit).

### L3 (LOW) — mid-read failure reported as "response too large"

- `crates/k8x-kube/src/manifest.rs:~1017`, `:1059-1061`: `over: failed || buf.len() > cap`, so a 2xx PATCH body that
  fails mid-read is mapped to `response too large`.
- **Ruling:** keep `failed` separate from `over`; a failed read maps to `invalid_response()`, like `fetch_capped`.

### Checked, no finding

- `ResourceRef` validation: DNS-1123 / group / version / resource checks, no path injection, zero requests on refusal.
- Capped view: 4 MiB response cap, 1 MiB text cap, masking of Secret values and `last-applied`, lossless escaping of
  invisible/bidi characters.
- Secrets are refused by resource path and by `kind` (view-only, masked).
- No retargeting: the body identity must equal the target; server-set fields are stripped.
- Wire flags: `application/apply-patch+yaml`, `fieldManager=k8x`, `fieldValidation=Strict`, `dryRun=All` only on
  dry-run, `force` only when requested; the `?&` artifact is fixed to the frozen query.
- Ticket single-use: take-and-remove under one lock; caps, per-window and process-wide oldest-first eviction, TTL.
- Static 409 / 422 / 403 mapping; server `message` is never returned or logged; manager token is a validated
  printable-ASCII token only.
- No logging of document text (manual `Debug` omits bodies; tracing carries ids/GVR/counts only).
- No `unwrap` / `expect` / `panic!` / `unsafe` in production; no dependency, capability or Zone A changes.
- No agent path (no MCP/ACP route; `resource.editYaml` is `agentAllowed: false`).
- Acceptance tests were not edited by the implementer.

## Round 2

**Verdict (`a3bd8b6..83ef28b`): APPROVE.**
- M1 resolved: tickets hold a `Weak<ClusterConnection>`; apply requires `Weak::ptr_eq` (same unknown-ticket error, zero requests, ticket kept); the app re-checks `Arc::ptr_eq` after `Ready` and revokes on mismatch.
- L1 resolved: per-window and per-cluster epochs are captured before the first await and checked in `issue_ticket` under the store lock.
- L3 resolved: a mid-read failure on a 2xx body maps to invalid response.
- The edited acceptance test `apply_conflict_is_an_outcome_and_consumes_the_ticket` keeps its intent (assertions unchanged, slightly stronger with a no-echo marker); the old two-server setup is impossible by design. Ruled acceptable by the spec owner.
- Epoch maps stay unbounded on purpose (pruning would reintroduce the L1 race); they are bounded in practice by connected contexts and closed windows.
- Residual (Low): ticket ids are sequential but bound to window, cluster, connection and epoch.
