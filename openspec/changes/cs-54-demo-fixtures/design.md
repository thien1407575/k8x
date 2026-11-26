# CS-54 — Design (frozen for the implementer)

Paths under `ui/src/lib/`. Pinned, never edited: `discovery/fixtures.ts` (`MOCK_*`), existing `mock-data.ts` rows, every existing `*.test.*`. New data lives in NEW files or in demo-only overlay branches.

## D1. Demo gate
`api.ts` adds next to `isMockMode()`:

```ts
/** isMockMode() AND VITE_K8X_DEMO in {"1","true"}. False in a Tauri build (without VITE_K8X_MOCK). */
export function isDemoMode(): boolean
```
`discoverResources` is refactored onto it (same behaviour). Every new branch is `if (isDemoMode()) …` placed BEFORE the existing `isMockMode()` branch; the old branch stays byte-identical. `mutation.ts`, `portForward.ts`, `terminal/ipc.ts`, `terminal/podExec.ts`, `workload/workload.ts` import it from `../api` (they already import `isMockMode` from there).
Guards in the acceptance: no flag ⇒ the `*_NEEDS_DESKTOP` rejections; Tauri + flag ⇒ real `commands.*`.

## D2. One clock — rebase at the demo boundary
Source data keeps `DEMO_ANCHOR` (so `demo.test.ts` stays green). The **API boundary** shifts every timestamp by `shift = Date.now() − Date.parse(DEMO_ANCHOR)`:
- `mock/demoClock.ts` (NEW): `demoShiftMs()`, `rebaseIso(iso)`, `rebaseRow(row)`, `rebaseDeep(json)` — walks a document, shifting only keys that hold times (`creationTimestamp`, `firstTimestamp`, `lastTimestamp`, `lastTransition`, `startedAt`, `finishedAt`, `notAfter`, `notBefore`, `renewalTime`, `createdAt`, `eventTime`, `lastUpdated`). Pure; clock read once per call.
- Applied only in `api.ts` demo branches: `listResourceTable`, `resourceObjectView`, `resourceObjectEvents`, `describePod`, `podEvents`, `podHistory`, helm reads. Age *cells* are not recomputed: after the shift `now − createdAt == anchorAge`, so the static cell is right.
- **Node bug (real data error):** `mock/demoMatrix.ts` overlays the demo node table: pinned `MOCK_TABLES["v1/nodes"]` rows stay first with the same names but corrected `createdAt`; the pinned file is not edited. Same rule for any kind where cell ≠ `createdAt` (the acceptance test lists offenders by name). G1 measured the offenders that remain after the rebase (clock at the anchor): Nodes `node-eu-1a-1`, `node-eu-1a-2` (90d); Deployments `checkout-api` (12d), `payments` (3h); Certificates `checkout-tls` (5d), `checkout-api-tls` (2h), `payments-tls` (40d) — all have `createdAt` 2d. The overlay corrects `createdAt` to match the cell (and the manifest `creationTimestamp` with it).
- Data modules and `demoShared.ts` never call `Date.now()` (their header rule).

## D3. One pod model
`mock/demoPods.ts` (NEW) exports one typed model per demo pod: name/ns, node, podIP, hostIP, owner (ReplicaSet), containers `{name, kind, image, ready, restartCount, state, lastState, ports, env, envFrom, resources}`, events. Under the demo flag everything derives from it: `listPods` rows (Ready = ready main/total main, ip), `demoTable("v1/pods")` Ready cell, `demoCore.podDoc` (containers, images, `status.podIP`, `ownerReferences` → ReplicaSet), `describePod`, `podContainers`, `describePodSpec`, `podEvents`, `resourcePodEnvironment(ns, **pod**)` (pod argument threaded to `demoPodEnvironment(namespace, pod)` — today it is dropped, which is why Environment shows `migrate`/`web`), `podUsage`.
- Base = existing `MOCK_PODS` + `MOCK_POD_DESCRIBE`; the demo corrects the **list** side: `checkout-api-7d9f8b6c4-x2k9p` is `1/2` (api not ready, istio-proxy ready), IP `10.42.3.17`. Plain mock mode keeps the pinned data.
- Pods added for the degraded Deployment: `payments-gateway-7d9f6-{2xkq8 Running, h4m2c CrashLoopBackOff, r9vtn CrashLoopBackOff}` (1/3 ready, 14 and 13 restarts) as in the mockup.
- Env holds only literals, masked secret refs and `configMapKeyRef`s. No secret value (`K8X-FAKE-MARKER-*` only through the existing reveal).

## D4. Owner chain and Topology
- `mock/demoTopology.ts` (NEW) builds a `TopologyResult` from rows + pod model: Ingress → Service (`routes`), Service → Pod (`selects`), Deployment → ReplicaSet → Pod (`owns`). Health worst-of: Pod `bad` for CrashLoopBackOff, `warn` for Pending/not ready, else `ok`; ReplicaSet/Deployment inherit worst-of children. `topologyGet` demo branch serves every `TopoKind` root; a non-demo root keeps the existing single-node result.
- ReplicaSets are **not** a listable demo kind (`DEMO_GVRS` is iterated by `demo.test.ts`; it stays). They exist only as topology nodes, `controlledBy` and `ownerReferences`. CS-48's Deployment "ReplicaSets" list must read `demoTopology`, not a table.
- `demoObject.ts`'s pod ownerReferences hack is superseded in the demo path by the model's owner (Pod → ReplicaSet `<deploy>-<hash>` → Deployment).

## D5. Kind matrix (`mock/demoMatrix.ts` NEW; existing rows kept first)
| Kind | Addition |
|---|---|
| Deployment | `payments-gateway` → `1/3`; conditions `Available=False MinimumReplicasUnavailable`, `Progressing=False ProgressDeadlineExceeded`; existing healthy ones kept |
| DaemonSet | `log-collector` stays `1/2` (degraded) with a NotReady pod on the cordoned node |
| StatefulSet | `payments-db` FailedMount Warning event; its PVC exists in `v1/persistentvolumeclaims` |
| Job / CronJob | Job owned by CronJob; one Complete, one Failed |
| Ingress | `checkout-web`: 2 hosts, 3 paths, backends exist as Services (mockup) |
| Certificate | `pay-tls` Ready=False (`reason: Failed`, message), `notAfter` ≤ now+7d; a healthy one with `notAfter` +60d |
| Node | add `node-c` (`Ready,SchedulingDisabled`, `spec.unschedulable: true`, unschedulable taint) ⇒ ≥ 3 nodes; conditions/capacity per node |
| RBAC | `payments-reader` Role (2 rules), `payments-reader-binding` (roleRef + 2 subjects), a ClusterRole + ClusterRoleBinding, the ServiceAccount the pod uses |
| Namespace | `payments`, `checkout`, `default`, `kube-system` with counts consistent with the tables |
| Event | Warning events for the degraded Deployment (`ProgressDeadlineExceeded ×14`, `BackOff ×52`) whose `involvedObject` resolves |

Names the mockup features are used verbatim (`payments-gateway`, `pay-tls`, `node-c`, `payments-reader`, `payments-reader-binding`, `checkout-web`) so G2 compares 1:1.

## D6. Helm
`mock/demoHelm.ts` (NEW): releases (base `HELM_RELEASES` + `payments-gateway` deployed rev 4 + one failed), history, **masked** compact values, manifest text, a `HelmPlanView` for prepare. `api.ts` demo branches for `helmReleasesList/History/Values/Manifest`, `helmMutationPrepare` (`ready`), `helmMutationExecute` (done). Non-demo keeps `MOCK_HELM_HINT`.

## D7. Demo success paths (write adapters)
`mock/demoWrites.ts` (NEW) holds a module-scope ticket `Map` (TTL 300 s = `expiresInSecs`, single-use). Nothing in tables/manifests changes after a "success" (honest and simple; labelled).
- `prepareMutation`: target must be a demo row, else a not-found `IpcError` (never the needs-desktop one); returns `MutationPlan` (`confirmId`, `kind`, `controller`, `currentReplicas` from the row, `terminating: false`, `expiresInSecs: 300`). `executeMutation`: unknown/spent id ⇒ `{kind:"invalid", message:"confirm ticket not found or already used"}`; success ⇒ `MutationDone`. The typed `delete` / `force delete` (#40) and dry-run-before-Confirm stay UI behaviour, unchanged. `mutationAccess` stays "allowed" (non-safe context).
- Cordon/uncordon/undo are NOT in `workload.ts`: they go through `prepareMutation`/`executeMutation` with actions `cordon`/`uncordon`/`undo` (workload.ts header, CS-12 adapter). The `mutation.ts` demo branch therefore accepts cluster-scoped Node targets (`namespace: null`) and those actions.
- `workload.ts`: `opsAccess` allowed; `prepareDrain` lists evicted pods and one pod blocked by a PDB (Blocked variant ⇒ no ticket, per real contract) for `node-c`, a clean plan for another node; `executeDrain` success; `rolloutStatus/History` stuck for `payments-gateway`, healthy otherwise.
- `manifestDocsDryRun`: split on `\n---`; a document with `apiVersion`+`kind`+`metadata.name` ⇒ ready item, else an invalid item with a message; `canApply` only if all ready; ticket in the same map. `manifestDocsApply`: `applied = n`, one-shot.
- `startPortForward`: `PortForwardInfo{forwardId:"demo-pf-<n>", localPort: localPort||18080+n, localAddress:"127.0.0.1:<p>"}`, counters 0; `stop` idempotent; `listPortForwards` returns live demo ones; `onEnded` never fires.
- `openTerminal`: emits `pin{applied}`, then `output` with a banner `[k8x demo] simulated terminal — nothing runs here` and a prompt; each `write` line is echoed with `demo: command not executed`; `close` emits `exit{code:0}`. Reads nothing from disk/env, runs nothing. `podExec` demo reuses it.
- Labelling: data-level labels live in the banner text and the `demo-pf-` id. A visible **"Demo data — changes are simulated"** strip is slice 54-3 (UI), shown only when `isDemoMode()`.

## D8. Demo context
Demo branches: `listContexts` ⇒ `[kiri-dev (current, cluster "kiri-dev", server "https://api.kiri-dev.example.com"), kind-k8x-test]`. `prod-eu-west` is NOT listed under the demo flag (the acceptance asserts no `prod`/`prd` context in the demo); plain mock mode keeps the pinned two. `connect`, `serverVersion`, `discoverResources`, `listResourceTable`, `topologyGet`, … accept `kiri-dev` via `isDemoCluster(id)`. `MOCK_SERVER_VERSIONS` gets `kiri-dev` through an overlay map. `safeClusterList` / `safeClusterSet` demo: entries are the demo contexts (not `MOCK_CONTEXTS`), `kiri-dev` is `notFlagged`; name auto-detection stays off in mock (existing rule); #55 UI is exercised via the manual "Mark as safe" toggle on `kiri-dev`.

## D9. Secrets rule
Fixtures use `example.com`, `10.0.x.x`, `acme/*`, `K8X-FAKE-MARKER-*`; Secret/TLS values `<masked>`; no PEM, JWT, AWS/GitHub-shaped tokens or base64 runs ≥ 48 chars. Enforced by a guard test across tables, manifests, env, helm, discovery.

## Risks
- Double time-shift if an already-rebased document is fed back: only `api.ts` calls `demoClock`; data modules never do.
- `demo.test.ts` / `api.demo.test.ts` call `demo*()` directly or run in plain mock mode ⇒ they see anchor-based data and stay green.
- `api.ts` is large and hot: **only slices 54-1 and 54-2 edit it, serially**; each lists its hunks.
- The pod model must keep every existing component/App test green; they run without the flag and still see the pinned `MOCK_*` data.
