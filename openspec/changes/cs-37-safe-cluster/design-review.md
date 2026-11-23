# Design review — cs-37-safe-cluster

Reviewer: maintainer, personal approval of the mockup (https://claude.ai/artifact/KcY8x1sf2CaQaeo32JjcGc) on 2026-11-23 ("ok duyệt"). Not a #52 self-approval. Opus read `mockup.html` in full and re-ran the jsdom smoke test (58/58, 0 JS errors, no external resources).

Approved content:
- Bottom-bar item "Safe cluster · read-only" (+ "auto" tag when name-detected, also shown for manual flags without the tag); click opens Settings › Clusters focused on the active cluster.
- Settings › Clusters: per-cluster plain toggle, source text (auto token / manual on / manual off), "Reset to auto", global `safeCluster.autoDetect` (default on).
- Every write action visible but disabled with reason + Settings link (row menu, inspector, toolbar, bulk bar, YAML Apply, helm, shell, terminal). Reads, logs, YAML view, port-forward and Secret reveal (CS-24 rules) stay enabled.
- Backend refusal banner (typed `safeCluster` error) if a write slips through.
- Token auto-detect over context name and kubeconfig cluster name (DECISIONS #54).

Open questions OQ-37-1..9 accepted as recommended in `ui-ux.md` (maintainer did not change any):
1. Flag-on closes open terminals and pod shells for that cluster, with a status notice.
2. Overrides keyed by context name; detection reads context and cluster names.
3. Manual mark from titlebar toggle and tab context menu as well as Settings.
4. Turning auto-detect off never changes manual overrides.
5. YAML editor opens read-only on safe clusters, Apply disabled.
6. Custom name tokens: deferred (follow-up).
7. Safe state exposed read-only to agents; set/clear stay `agentAllowed:false`.
8. Keep the token rule (no substring match).
9. Bottom-bar item also for manual flags (no "auto" tag).
Also: in-flight mutations are not recalled.

Rulings for planning:
- Flag storage, `safeCluster.*` settings keys, the guard, audit events `cluster.safe.set`/`cluster.safe.clear` and the write-command inventory test live in `k8x-config`/policy → Zone A (Opus writes, `security-reviewer` on Fable, DECISIONS #41). Never written into the kubeconfig (#29).
- Guard wiring into every write IPC command, the typed IpcError, set/clear commands and `just gen-types` → Zone B. Guard runs before any lock or network call, fail closed.
- UI surfaces → Zone C. No new dependencies.

VERDICT: APPROVED
Reviewed-Commit: bd5a484ad054e9ebff46ac0165e3a894f9e30661
