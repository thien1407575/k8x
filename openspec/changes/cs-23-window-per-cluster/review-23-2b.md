# Review 23-2b — security-reviewer (opus), diff 695b2fe..d93931f

VERDICT: APPROVE (Zone B). just check exit 0, just guard exit 0 (implementer f9e114b).

## review-23-2a binding requirements
- MAJOR-1 closed (commands.rs:274-283, lifecycle.rs:63-70: unbind → re-check under pending_connects → remove + stop before drop).
- MAJOR-2 closed (commands.rs:180-185).
- MINOR-1 closed behaviourally; enforced by guard tests (window_lifecycle_guard.rs:136, :346), not the compiler (ruling B / OQ-2b-12: `?` consumes the Result).
- MINOR-2, OQ-7, NIT-1..3 closed.

## Findings
- MEDIUM-1: OQ-2b-8 premise false — start paths (resource_watch_pods commands.rs:475-490, pod_exec_open, port_forward_start) re-check only `Arc::ptr_eq`, not the window binding; a session started during rebind/disconnect/Destroyed on a shared cluster survives (breaks DECISIONS #34 invariant; not cross-window).
- LOW-1: reload hook releases outside pending_connects → may wipe a fresh binding (fails closed).
- LOW-2: PageLoadEvent::Started on first load unbinds a pre-bound window (matters for 23-3).
- NIT-1/2: poisoned-lock early returns leave ticket/binding (fail closed). NIT-3: rebind stops local terminals — document.

## Opus ruling (provisional, 2026-11-17)
- OQ-2b-13: MEDIUM-1 + LOW-1/LOW-2 fixed in a Zone B fix slice **23-2c** before 23-3: re-check window binding to cluster_id inside each start path's registration critical section (watch, logs, exec, port-forward, manifest/mutation tickets) + guard test; on_window_closed takes pending_connects once for cancel/release/re-check/teardown; first Started load must not unbind a pre-bound window. OQ-2b-8 reopened → maintainer.
- Optional compiler enforcement (`#[must_use]` on bind_window) folded into 23-2c if clippy allows.
