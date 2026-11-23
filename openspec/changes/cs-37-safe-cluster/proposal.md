# CS-37 — Safe cluster flag (read-only guard per cluster)

> Maintainer request (2026-11-23, verbatim): "thêm giúp tao 1 tính năng gắn cờ safe cluster, giúp user chặn các hành động ngoài read trên 1 cluster quan trọng"
> Base: `ai/cc/p1-integration` (`6c35982`). Status: PROPOSAL, waiting for answers to Q1-Q5. Then: research (Freelens/Lens/k9s read-only patterns), feature.md + ui-ux.md + mockup, maintainer approval, task-planner slices.

## Why

A user who also has write access to an important cluster (production, shared platform) can delete, scale, drain or apply on it by mistake from the same UI used for dev clusters. Typed confirmation (#40) reduces but does not stop that. The user wants to mark a cluster "safe" so k8x refuses every action that is not read.

This is a guard against mistakes, not a security boundary: the user's RBAC credentials are unchanged, and `kubectl` outside k8x still works. The UI and docs must say so in one line (no false sense of security).

## Constraints (binding)

- **Enforced in the backend, fail closed.** One guard checked by every write-capable IPC command before any lock or network call (pattern of `window_f1_guard` / CS-23 F1: an inventory test fails when a new write command does not call the guard). UI hiding/disabling is presentation only.
- **Write commands today** (`crates/k8x-app/src`): `mutation.rs` (delete, scale, restart, rollout undo, cordon/uncordon, drain), `workload.rs`, `manifest.rs` (YAML edit/apply), `multidoc.rs` (apply documents), `helm.rs` (install/upgrade/rollback/uninstall), `pod_exec.rs` (shell/exec, Q1), `port_forward.rs` (Q1). Classification follows `crates/k8x-core/src/risk.rs`: blocked = `Risk::is_write()`.
- **Agents can never clear the flag** (DECISIONS #34 spirit): set/clear are `agentAllowed:false`; MCP write tools (future, #33) inherit the same guard.
- **Storage:** a Zone A setting in `k8x-config` (closed `SettingKey`, e.g. `cluster.safe` as a list of cluster keys). Never written into the user's kubeconfig (DECISIONS #29).
- **DECISIONS #40(1)** ("no special handling for prod-like contexts") stays: the flag is an explicit user choice, never auto-detected from the context name. This also answers the open CS-35 bulk question: on a safe cluster bulk delete is simply unavailable; elsewhere the count threshold applies.
- No new dependencies; audit `cluster.safe.set` / `cluster.safe.clear` (cluster key only).

## Proposed scope (recommendation, pending the questions)

1. **Mark / unmark** a cluster as safe from the context picker, the cluster tab menu and Settings › Clusters.
2. **Visible state:** a lock badge + "Read-only (safe cluster)" chip in the title bar / cluster tab while connected; write buttons stay visible but disabled with the reason "Safe cluster: read-only. Turn off in …" (discoverable, not hidden).
3. **Backend guard:** every write command returns a typed `IpcError` (`safeCluster`) with zero requests sent; dry-run prepare is also refused (no ticket).
4. **Read stays full:** list, watch, describe, logs, events, YAML view, metrics, Secret reveal (CS-24 rules, Q1).

## Open questions (one line each, recommendation first)

- **Q1 What else is blocked:** (a, recommended) block shell/exec (it can change state inside pods); allow port-forward and Secret reveal (read, already audited); (b) also block port-forward; (c) block shell only when the container is not read-only (not verifiable — not recommended).
- **Q2 In-app terminal (`kubectl` there is outside k8x's control):** (a, recommended) terminal still opens, with a persistent banner "kubectl here is NOT restricted by safe cluster"; (b) terminal disabled on safe clusters; (c) a setting choosing a or b, default a.
- **Q3 Turning the flag off:** (a, recommended) on = one click; off = type the cluster name to confirm, audited, no timer; (b) off with one click; (c) temporary unlock for N minutes, then auto re-lock.
- **Q4 Cluster identity for the flag:** (a, recommended) context name + API server URL; if either changes, the flag still applies by context name and k8x shows a "server changed" warning (fail safe); (b) context name only.
- **Q5 Default for new clusters:** (a, recommended) off; plus a setting "Mark newly added clusters as safe" (default off) for CS-36 imports; (b) always off, no setting.

## Slices (draft, after answers)

| Slice | Zone | Content |
|---|---|---|
| 37-1 | A (Opus, Fable review) | `k8x-config` key + guard function + audit events; inventory test that every write command calls the guard |
| 37-2 | B | wire the guard into every write command listed above; typed `safeCluster` error; set/clear commands (`agentAllowed:false`); `just gen-types` |
| 37-3 | C | badge/chip, disabled actions with reason, mark/unmark UI with typed-name off (Q3), terminal banner (Q2), Settings › Clusters |

Depends on: CS-12, CS-22, CS-23 (F1 window binding), CS-28. Coordinate with CS-35 (bulk bar disabled on safe clusters) and CS-36 (Q5).
