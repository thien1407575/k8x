# cs-h5-findings — design (G1 spec pass)

Source of truth for the findings: `cs-h4-findings/g2-review.md`. Design gate (#52): Opus self-approves and writes `design-review.md`; the planner does not.

## 1. Findings

### H5-1 — prune `Store.epochs` (LOW-1)

Present state: `close_window` does `epochs.entry(label).or_insert(0) += 1` and nothing removes it. `close_window` runs for **reload and destroy** and also
from `stop_window_sessions` (rebind/disconnect, twice per `on_window_closed`), so the entry must survive a reload (H4-3 needs it) and may only go on destroy.

Where destroy is known: `window::release_window(state, label, kind)` (`k8x-app/src/window.rs:126`) already does destroy-only cleanup
(`if matches!(kind, CloseKind::Destroyed) { crate::layout::forget_window(...) }`). Add the helm call next to it. `CloseKind::Destroyed` documents "label never reused".
Do **not** touch `lifecycle.rs` (its `on_window_closed` sequence is pinned by `window_lifecycle_guard.rs` and friends) or its call order.

New API on `HelmSession` (additive; `prepare_*`, `consume`, `close_*`, `epoch`, `revoke` unchanged):
- `forget_window(&self, window_label: &str) -> usize` — drops the window's tickets (returns the count, as `close_window`), frees its epoch entry, one lock section.
- `tracked_windows(&self) -> usize` — number of stored epoch entries (observable for the bounded-growth test).
- `k8x-app`: one pub fn in `helm.rs` (e.g. `forget_window_helm(state: &AppState, label: &str)`) called from `window::release_window` in the `Destroyed` branch.

**Naive removal is wrong.** `epoch()` returns 0 for an absent label. A prepare that snapshots 0 (window never reloaded), then the window is destroyed
(`close_window` -> 1, then entry removed -> reads 0) compares equal and keeps its ticket: H4-3's revoke is silently lost. The contract therefore pins
**non-aliasing**: an epoch read before `forget_window` never equals one read after it. Recommended mechanism (implementer may choose another that passes the tests):
a store-wide `floor: u64`; `epoch(label) = epochs.get(label).unwrap_or(floor)`; `close_window` increments from the current read value
(`entry(label).or_insert(floor)`); `forget_window` removes the entry and sets `floor = floor.max(removed).saturating_add(1)`. Consequence (accepted): a prepare
in flight in *another* never-reloaded window reads a changed epoch once and answers "window reloaded — review again" (fail closed, user retries). Windows that hold an entry are unaffected (pinned by a test).

Tests pin: entry freed, 1000 create/destroy cycles leave 0 entries, tickets dropped and counted, other windows' tickets and entry-holding epochs untouched,
non-aliasing for a never-closed and a reloaded window, a late prepare after destroy is detected and revocable, epochs monotonic, forgetting an unknown label is a no-op.

### H5-2 — separator-only `KUBECONFIG` (LOW-2)

Present state: `pin_default_kubeconfig` (`env.rs:71`) treats only `v.is_empty()` as unset. `";"` (Windows) / `":"` (Unix) is non-empty, so nothing is pinned, and
`kubeconfig_is_absolute` (`k8x-app/src/helm.rs:973`) filters empty entries and `all()`s over none -> `true` (vacuous). helm then uses its own default (the H4-10 gap).

Fix (two small edits):
1. `pin_default_kubeconfig`: an entry counts as "set" only when `std::env::split_paths(v)` yields at least one non-empty path. Otherwise unset: the existing branch removes all `KUBECONFIG` entries and injects the default. Untouched: `default` `None` or relative -> env unchanged; any entry with a non-empty path -> env unchanged.
2. `kubeconfig_is_absolute`: a `KUBECONFIG` entry that is **non-empty but has no non-empty path** returns `false` (fail closed when no default could be pinned). Absent and fully empty values stay `true` (the caller pins first; `wire_helm.rs` pins those two).
   The refusal reuses the existing static `HELM_KUBECONFIG_RELATIVE_HINT` (OQ-2).

### H5-3 — `cached_program` comment (NIT-3)

`runner.rs:186-190` and `helm.rs:884` say a "removed or replaced" binary is re-checked. The code calls `is_file` only: a binary **replaced in place** at the same path is not detected.
Recommendation (OQ-1): fix the comments to "removed (no longer a file)". A mtime/len compare needs a stat in the app glue and a changed `cached_program` signature that the READ-ONLY `helm_program_h4.rs` pins; not trivial, out of scope.

### H5-4 — `run_helm` check is a backstop (NIT-4)

`helm_preflight` (before `consume`) and `run_helm` (after) both build `child_env` and run `kubeconfig_is_absolute`. Keep both (the env may change between the two calls and the preflight must not spawn).
Add a comment at `run_helm`'s check saying it is a backstop for the preflight. No behaviour change. Review-checked (no test: `h4_pass2_guard.rs` already pins the call order and must stay green).

## 2. Interfaces

Additive only: `HelmSession::forget_window`, `HelmSession::tracked_windows`, one `k8x-app` pub fn. No change to any existing signature, wire/specta type, or `bindings.ts`.

## 3. Threat note

- H5-1: only removes state. The risk is the opposite of a leak: losing the H4-3 compare. Mitigated by the non-aliasing contract and its tests. A ticket issued after destroy is unreachable anyway (`consume` binds to the label, labels are never reused) and expires by TTL/caps.
- H5-2: closes a fail-open path to helm's own kubeconfig resolution. After the fix a separator-only value either becomes the pinned absolute default or is refused. No new log field, no env value logged.
- H5-3/H5-4: comments only.
- No new dependency, no `unsafe`, no `unwrap`/`expect`/`panic!`, no new logging.

## 4. Zones

All touched files are Zone B. **No Zone A slice.**

## 5. Lifecycle contract preserved

`close_window` still bumps in the same lock section that drops tickets; `close_cluster` does not touch epochs; `revoke` scoping unchanged; `h4_findings_guard.rs`
(`close_window` body bumps the epoch, `helm_mutation_prepare` snapshots/compares/revokes) stays green.
