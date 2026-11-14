# cs-10b-1 — Security review, Zone B (security-reviewer subagent, 2026-11-14)

- **Round 1** (HEAD `5fe2323`): **CHANGES REQUIRED.**
  - MEDIUM **M1**: an exec open still in its handshake is invisible to window/cluster cleanup. `close_where` scans only `sessions`, `reserved` stores only the window label, and `commit` inserts unconditionally. Disconnect, reconnect-replace, reload or window destroy during the handshake (up to 30 s) leaves a live shell on a stale connection (T2/T6).
  - LOW **L1**: `write` awaits `session.stdin.lock()` outside `POD_EXEC_WRITE_TIMEOUT`, so a stalled remote queues unbounded IPC tasks.
  - Informational (residual or follow-up):
    - **I1**: tungstenite default 16 MiB frame / 64 MiB message, no kube hook (design §6, ipc-contract §20.8).
    - **I2**: exit status code comes from the Status body, not the HTTP status (residual).
    - **I3**: container picker must exclude init and ephemeral containers (checked in 10b-2, see below).
    - **I4**: kube `Client::connect` reads 4xx bodies uncapped (time-bounded by the 30 s handshake), and kube logs them at debug; k8x keeps only the code + reason token. It is tracked in ipc-contract §20.8 item 8 / §27.6. The `docs/agent/03-security.md` entry is owed by the spec owner (Zone A) at merge.
    - **I5**: no pong deadline (residual).

Checked OK in round 1: connection source (`state.connections[clusterId]` only, never current-context), window ownership (foreign id == unknown id), argv/validation (enum shell, DNS-1123 names, `deny_unknown_fields`), static errors and no logging of stdin/stdout/URL/tokens, back-pressure (credit window + bounded buffers), caps without TOCTOU (reserve under one lock), teardown (abort once, no event after close), no panics/unsafe in production paths, dependencies per DECISIONS #37, capabilities unchanged, A1 gate still open (non-blocking, before CS-19/CS-20).

Ruling (spec owner) for M1/L1: private state only, frozen public surface unchanged — reservations keyed by id with owner + cancelled flag; `close_where` cancels matching reservations; `commit` is fallible and aborts the channels when cancelled; `pod_exec_open` re-checks `Arc::ptr_eq` of the connection after `open`; `write` takes the stdin lock inside the 5 s timeout. Pinned by `close_window_cancels_a_pending_open`, `close_cluster_cancels_a_pending_open`, `non_matching_close_does_not_cancel_a_pending_open`, `write_queued_behind_a_stalled_write_is_bounded`.

**Must-check for the 10b-2 (Zone C) review:** I3 — the container picker excludes init and ephemeral containers.

**Round 2 (`5fe2323..69db9dd`): APPROVE.**
- M1 resolved: reservations carry the full owner plus a `cancelled` flag; `close_where` cancels them under the same lock; `commit` checks the flag atomically; a cancelled open is stopped before any pump or event; no reservation leak; caps count reservations without TOCTOU (a cancelled slot is held for at most 30 s, which errs safe).
- `Arc::ptr_eq` re-check in `pod_exec_open` is sound: a later disconnect or replace reaches the committed session through `close_cluster`; worst case it closes too much.
- L1 resolved: the stdin lock is taken inside the write timeout.
- N1 (cosmetic): the corrupted header comment in `k8x-term/src/pod_exec.rs:7` was restored by the spec owner.
- Still open: residuals I1/I2/I5 (documented), the 03-security.md entry (Zone A, at merge), `integrity-ack`, and the A1 gate before CS-19/20 (on hold, DECISIONS #38).
