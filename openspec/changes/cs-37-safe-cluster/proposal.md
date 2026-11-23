# CS-37 — Safe cluster flag (read-only guard per cluster)

> Maintainer request (2026-11-23, verbatim): "thêm giúp tao 1 tính năng gắn cờ safe cluster, giúp user chặn các hành động ngoài read trên 1 cluster quan trọng"
> Base: `ai/cc/p1-integration` (`6c35982`). Status: PROPOSAL, auto-detect decided 2026-11-23 (DECISIONS #54); Q1-Q4 answered 2026-11-23. Next: feature.md + ui-ux.md + mockup, maintainer approval, task-planner slices. Then: research (Freelens/Lens/k9s read-only patterns), feature.md + ui-ux.md + mockup, maintainer approval, task-planner slices.

## Why

A user who also has write access to an important cluster (production, shared platform) can delete, scale, drain or apply on it by mistake from the same UI used for dev clusters. Typed confirmation (#40) reduces but does not stop that. The user wants to mark a cluster "safe" so k8x refuses every action that is not read.

This is a guard against mistakes, not a security boundary: the user's RBAC credentials are unchanged, and `kubectl` outside k8x still works. The UI and docs must say so in one line (no false sense of security).

## Constraints (binding)

- **Enforced in the backend, fail closed.** One guard checked by every write-capable IPC command before any lock or network call (pattern of `window_f1_guard` / CS-23 F1: an inventory test fails when a new write command does not call the guard). UI hiding/disabling is presentation only.
- **Write commands today** (`crates/k8x-app/src`): `mutation.rs` (delete, scale, restart, rollout undo, cordon/uncordon, drain), `workload.rs`, `manifest.rs` (YAML edit/apply), `multidoc.rs` (apply documents), `helm.rs` (install/upgrade/rollback/uninstall), `pod_exec.rs` (shell/exec, Q1), `port_forward.rs` (Q1). Classification follows `crates/k8x-core/src/risk.rs`: blocked = `Risk::is_write()`.
- **Agents can never clear the flag** (DECISIONS #34 spirit): set/clear are `agentAllowed:false`; MCP write tools (future, #33) inherit the same guard.
- **Storage:** a Zone A setting in `k8x-config` (closed `SettingKey`, e.g. `cluster.safe` as a list of cluster keys). Never written into the user's kubeconfig (DECISIONS #29).
- **DECISIONS #54 amends #40(1)** for this flag only: prod-like names ARE flagged automatically (see Decided). Confirmation rules of #40 are unchanged. CS-35 bulk: on a safe cluster bulk delete is unavailable; elsewhere the count threshold applies (no extra prod rule).
- No new dependencies; audit `cluster.safe.set` / `cluster.safe.clear` (cluster key only).

## Decided (2026-11-23, maintainer)

> Verbatim: "mặc định các cluster có tên prod hoặc prd được gắn cờ này và nó sẽ được tắt trong setting và hiện thị thông báo trong bottom bar trên giao diện và user có thể click vào để mở setting để tắt flag"

1. **Auto-flag by name (default on).** A cluster is safe by default when its context name or kubeconfig cluster name contains `prod` or `prd` as a name token, case-insensitive. Token = split on any non-alphanumeric character (`-`, `_`, `.`, `/`, `:`, `@`); a token matches when it equals `prod`, `prd` or `production` or starts with `prod`/`prd` followed by digits (e.g. `prod2`). Examples flagged: `gke_acme_asia_prod-1`, `eks-PRD`, `team.production`; not flagged: `product-dev`, `reproduce` (Opus detail, avoids substring false positives — maintainer may widen to plain substring).
2. **Turned off in Settings.** Settings › Clusters lists every cluster with its safe state and source ("auto: name contains prod" / "manual"); the user turns the flag off (or on) there. A per-cluster override is stored; a global `safeCluster.autoDetect` (default true) disables auto-flagging entirely.
3. **Bottom bar notice.** While the active window's cluster is safe, the status (bottom) bar shows a lock item "Safe cluster · read-only" (with "auto" when name-detected); clicking it opens Settings › Clusters with that cluster focused, where the flag can be turned off.
4. Manual mark from the context picker / cluster tab menu stays (scope 1), so non-prod-named clusters can be flagged too.

## Proposed scope (recommendation, pending the questions)

1. **Mark / unmark** a cluster as safe from the context picker, the cluster tab menu and Settings › Clusters.
2. **Visible state:** bottom-bar lock item (Decided 3) plus a lock on the cluster tab; write buttons stay visible but disabled with the reason "Safe cluster: read-only. Turn off in …" (discoverable, not hidden).
3. **Backend guard:** every write command (including pod exec/shell and terminal creation for that cluster) returns a typed `IpcError` (`safeCluster`) with zero requests sent; dry-run prepare is also refused (no ticket).
4. **Read stays full:** list, watch, describe, logs, events, YAML view, metrics, port-forward, Secret reveal (CS-24 rules).

## Answers (2026-11-23, maintainer: "chặn thêm 1.a không chặn 1.b, 2.b tắt terminal, 3.b chỉ click là được, 4.a")

- **Q1:** shell/exec into pods IS blocked; port-forward and Secret reveal stay allowed.
- **Q2:** the in-app terminal is disabled on safe clusters (no new terminal for that cluster; the entry shows the reason and a link to Settings › Clusters). Open question for design: an already-open terminal when the flag turns on is closed with a notice (recommended).
- **Q3:** turning the flag off (and on) is a plain toggle in Settings, no typed confirmation; still audited.
- **Q4:** token match as in Decided 1.

## Slices (draft, after answers)

| Slice | Zone | Content |
|---|---|---|
| 37-1 | A (Opus, Fable review) | `k8x-config` key + guard function + audit events; inventory test that every write command calls the guard |
| 37-2 | B | wire the guard into every write command listed above; typed `safeCluster` error; set/clear commands (`agentAllowed:false`); `just gen-types` |
| 37-3 | C | badge/chip, disabled actions with reason, mark/unmark UI with plain toggle (Q3), terminal entry disabled with reason (Q2), Settings › Clusters |

Depends on: CS-12, CS-22, CS-23 (F1 window binding), CS-28. Coordinate with CS-35 (bulk bar disabled on safe clusters) and CS-36 (imported clusters are auto-checked by name like any other).
