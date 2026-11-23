# CS-37 — Feature: Safe cluster (read-only guard per cluster)

Status: DESIGN. Companions: `ui-ux.md` (wireframes, states, copy, open questions), `mockup.html` (clickable, offline), `proposal.md` (scope; "Decided" and "Answers" are binding), DECISIONS #54. Design only: no product code.

## 1. Goal

A user who holds write access to an important cluster must not be able to delete, scale, drain or apply on it by mistake from the same UI used for dev clusters. A cluster flagged "safe" is read-only in k8x: the backend refuses every write, and the UI shows why.

This is a mistake guard, not a security boundary. The user's credentials (RBAC) are unchanged, `kubectl` and other tools outside k8x still write, and the user can turn the flag off with one switch. The UI says so in one line (Settings › Clusters) and docs repeat it. No copy may say "protected", "secure" or "locked down"; use "read-only".

## 2. User goals

| The user wants to... | So that... |
|---|---|
| have prod-named clusters protected without doing anything | a new `eks-PRD` context is safe the moment it appears (default on, DECISIONS #54) |
| see at a glance that the current window is read-only | no one tries a write and wonders why it fails: bottom bar item, lock on the tab |
| know why a button is disabled and where to change it | disabled controls stay visible, carry the reason and a link to Settings › Clusters |
| turn the flag off for a real change, in one step | plain switch, no typed confirmation (Q3); audited |
| flag a cluster that is not named prod | mark from the titlebar, the cluster tab menu or Settings |
| trust that a bug in the UI cannot write | the backend refuses (typed `safeCluster` error) before any lock or network call |

## 3. Auto-detect rule (Decided 1, Q4)

Inputs: the kubeconfig context name and the kubeconfig cluster name (context first; either one can flag). Matching is case-insensitive and by token.

1. Split the name on every non-alphanumeric character (`-`, `_`, `.`, `/`, `:`, `@`, space).
2. A token matches when it equals `prod`, `prd` or `production`, or when it is `prod` or `prd` followed only by digits (`prod2`, `prd01`).
3. Any matching token flags the cluster. The matched token and which name it came from are shown as the source ("auto: context name token 'prod'").

| Context / cluster name | Flagged | Why |
|---|---|---|
| `gke_acme_asia_prod-1` | yes | token `prod` |
| `eks-PRD` | yes | token `prd` (case-insensitive) |
| `team.production` | yes | token `production` |
| `prod2`, `eu-prd01` | yes | `prod`/`prd` + digits |
| context `ops-main`, cluster `acme-prd-eu` | yes | cluster name token `prd` |
| `product-dev` | no | token `product` is not `prod` |
| `reproduce` | no | one token, not `prod` |
| `staging`, `dev-local` | no | no token |

Precedence per cluster: a manual override (on or off) wins; otherwise the auto result applies while `safeCluster.autoDetect` is on. The global switch `safeCluster.autoDetect` (default on) turns auto-flagging off for every cluster without an override; manual flags are never changed by it. Toggling a switch always records an explicit override (never "clears to auto" implicitly), so a user who marked a prod-named cluster on keeps it when auto-detect is later turned off. "Reset to auto" removes the override. The maintainer may widen the rule to plain substring (proposal note); it is one pure function.

Key: overrides are stored per kube context name (what a window binds to, #34). The name check reads both names.

## 4. Behaviour per surface

| Surface | On a safe cluster | On any other cluster |
|---|---|---|
| Bottom (status) bar | item "Safe cluster · read-only" + tag "auto" when name-detected; click opens Settings › Clusters focused on this cluster | item absent |
| Cluster tab / context picker | lock icon on the tab (plus screen-reader text "safe cluster"); picker option suffix "(safe)"; titlebar toggle reads "Remove safe flag" | no icon; toggle reads "Mark as safe" |
| Settings › Clusters | one row per cluster: switch, source ("auto: ...", "manual on", "manual off", "not flagged"), Reset to auto; global auto-detect switch | same list |
| Resource list row menu, right-click menu | write items visible, disabled, each tied to a visible reason + link | normal |
| Bulk bar (CS-35) | Delete visible, disabled, reason | threshold rules of #40 only |
| Inspector header | write actions disabled with reason; View YAML, Logs, Port-forward enabled | normal |
| YAML editor | opens read-only; Apply disabled with reason | normal |
| Multi-doc apply, Helm install/upgrade/rollback/uninstall | entry buttons disabled with reason | normal |
| Pod shell / exec | button disabled with reason (Q1) | normal |
| In-app terminal | "New terminal" disabled with reason; no terminal can be created for that cluster (Q2) | normal |
| Backend | any write IPC command returns typed `safeCluster` error before lock or network; dry-run prepare also refused (no ticket) | normal |

### 4.1 Blocked (all writes, `Risk::is_write()` in `crates/k8x-core/src/risk.rs`)

Delete (single and bulk), scale, restart, rollout undo, cordon, uncordon, drain, YAML edit and apply (including server-side dry-run prepare), multi-document apply, Helm install, upgrade, rollback, uninstall, pod shell and exec, in-app terminal creation. Future MCP write tools inherit the same guard.

### 4.2 Allowed (all reads)

List, watch, describe, logs (view, follow, download), events, YAML view, metrics, port-forward (Q1), Secret reveal under the CS-24 rules, Helm read operations (list, values, history), copy as kubectl text. Port-forward is allowed because it opens a local tunnel and changes no object; the user decided this explicitly.

## 5. Flag changes while work is in flight

- Turning the flag on closes terminals and pod-shell sessions open on that cluster, with a visible notice (recommended answer to the Q2 follow-up; open question OQ-37-1).
- A mutation already sent before the flag turned on is not recalled; the next request is refused.
- Turning the flag off or on takes effect for new requests immediately; no restart.

## 6. Unchanged decisions

- DECISIONS #34: agents never switch cluster/context, and cannot clear the flag (`cluster.safe.set` / `.clear` are `agentAllowed:false`).
- DECISIONS #40: typed `delete` confirmation rules are unchanged (#54 amends #40(1) only for auto-flagging prod names).
- DECISIONS #29: the flag lives in `k8x-config` (Zone A setting), never in the user's kubeconfig.
- CS-35 bulk: on a safe cluster bulk Delete is unavailable; elsewhere the count threshold applies, no extra prod rule.
- CS-24: Secret values stay masked by default; reveal rules unchanged.
- Audit: `cluster.safe.set` / `cluster.safe.clear` record the cluster key only.
- No new dependencies; icons are inline SVG (#36).

## 7. Non-goals

- Not a security boundary: no RBAC enforcement, no protection from other tools, no tamper resistance against the local user.
- No per-namespace, per-kind or per-verb policy; one flag per cluster.
- No time-limited unlock, no typed confirmation to turn the flag off (Q3).
- No blocking of port-forward or Secret reveal (Q1).
- No change to approval/typed confirmation flows for non-safe clusters.
- No setting for custom name tokens in this change (OQ-37-6 records it as a follow-up).

## 8. Acceptance for the design phase

- `ui-ux.md` covers the six surfaces (a to f), keyboard and screen-reader behaviour, copy, and open questions with a recommendation each.
- `mockup.html` is offline, uses fake data only, works in both themes, and demonstrates: switching context, bottom-bar item, click to Settings with focus, live toggles, auto-detect switch, disabled row menu items with reason, disabled terminal, terminal closed on flag-on, refusal banner.
- The maintainer approves principles; Opus self-approves the rest (#52). Slices 37-1..37-3 are planned by `task-planner` only after approval.
