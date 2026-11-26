# CS-49 — Design (frozen at G1, Opus self-approved per #52)

No Rust, no IPC, no new dependency, no `bindings.ts`/`api.ts` change. UI lane, three serial slices.

## 1. Scrim (slice 49-1)

- Add to `@theme` in `ui/src/index.css`: `--color-scrim: #000000` (dark) and override it in the light block (`:root[data-theme="k8x-light"]`) with `#0f1720`. The token MUST be a 6-digit hex: `index.css.test.ts` requires every `--color-*` of both palettes to be hex and the light block to override every `@theme` colour. Alpha comes from the class modifier: every backdrop uses `bg-scrim/50` (one alpha for both themes). Tailwind v4 exposes `bg-scrim`. This is a token inside `@theme`, not a colour outside it.
- Replace the backdrop class (`bg-bg/70`, `bg-bg/80`, `bg-black/50`) with `bg-scrim/50` in: `MutationDialog` (backdrop gets `data-testid="mutation-backdrop"`), `DrainDialog`, `RollbackDialog`, `BulkConfirmDialog`, `SettingsPanel`, `CheatSheet`, `CommandPalette`, and the three `bg-bg/80` overlays in `App.tsx`. Click-to-close behaviour of each component is unchanged.

## 2. Mutation dialog (slice 49-1)

### 2.1 Restart = two steps
Phases: `input` (scale and restart) → `preparing` → `ready` → `executing` → `done` | `error`. For `kind="restart"` without `ops`: start in `input`, show one explanatory paragraph (text only: pods are replaced one at a time following the rollout strategy; the pod template gets the `kubectl.kubernetes.io/restartedAt` annotation), buttons Cancel + Review. `Review` calls `runPrepare({ type: "restart" })`. After `ready`, Confirm label `Restart`, **no typed phrase** (#40). `delete` and `ops` flows are unchanged (prepare on mount). Heading stays `Restart Workload`. Initial focus for restart: the Review button. The mockup's "1 › 2" step indicator is not added; the phase is visible from the buttons.

### 2.2 Retry only when it can succeed
New `ui/src/lib/mutation/retryable.ts`: `isRetryableError(err: unknown): boolean` — `true` only for `{kind:"k8s", code ∈ {409,429,500,502,503,504}}`; everything else, including unknown shapes, is `false`. The `mutation-retry` button renders only when `phase==="error" && !protectedRefusal && isRetryableError(error)`. Its label becomes `Retry`; behaviour is unchanged (a new prepare, since the confirm id was consumed). Close is always present.

### 2.3 Number input
`mutation-replicas`: `type="number"`, `min=0`, `max=MAX_SCALE_REPLICAS`, `inputMode="numeric"`. Two icon-only buttons (`minus` / `plus` from `<Icon>`; if missing from `ICON_NAMES` the implementer adds them to the `Icon` contract in the same slice) labelled `Decrease replicas` / `Increase replicas`, built with the existing `IconButton` (`ICON_BUTTON_ICON_ONLY`: `min-h-hit min-w-hit` = 24 px floor, aria-label + title, focus ring). `minus` is NOT in `ICON_NAMES` today: add it to `Icon.tsx` in 49-1 (Integrity-ack `Icon.cs38.test.tsx`, which pins the exact name set; CS-51 also edits `Icon.tsx`, so rebase first). Value clamps to `[0, MAX]`; an empty field steps from 0 (increase → 1, decrease → 0). `parseReplicas` keeps rejecting non-integers; Review stays disabled for empty/invalid.
Subtitle: `<Kind> <name> in namespace <ns> on context <ctx>` with Kind = singular Title Case from `kindLabel(resource)` (deployments → Deployment, statefulsets → StatefulSet, daemonsets → DaemonSet, otherwise: capitalise and drop the trailing `s`).

## 3. Row menu (slice 49-2)

- `RowMenuAction` adds `"describe" | "editYaml" | "portForward" | "evict"`.
- Order of top-level `role=menuitem`: `open`, `describe`, `editYaml`, `portForward` (pods, services), `restart`/`scale` (workloads), `cordon`/`uncordon` (nodes), `evict` (pods, only when prop `evict` is true), `copyName`, separator, `delete`. With the CS-40 pod model: Logs and Shell stay first and the model's own `row-menu-portforward` replaces the generic `portForward` (no duplicate).
- New props on `RowMenu`: `blocked?: Partial<Record<RowMenuAction, string>>` (caller-computed reasons for #51 protected and #55 safe cluster; wins over RBAC) and `evict?: boolean`. A disabled item has `aria-disabled="true"`, a `row-menu-reason-<action>` element with a stable id, and `aria-describedby` on the item. This also applies to the existing RBAC reasons and to the pod model's Shell reason (`row-menu-reason-shell`), which today have no id / `aria-describedby`. Reads (open, describe, copyName) and `portForward` are never blockable.
- Blocked set (G1 ruling, #55/#51): on a safe cluster `blocked` = `restart`, `scale`, `cordon`, `uncordon`, `delete`, `evict`, each with `SAFE_REASON` from `ui/src/lib/safeCluster/writeGate.ts` (use `writeGate`). `editYaml` stays blockable in `RowMenu` (the red test uses it) but the caller does NOT block it: it only opens the editor and Apply is already gated by `ApplyDocuments` (CS-37), matching the inspector. `portForward` is NOT blocked (CS-40 allows it on a safe cluster); Shell keeps its existing #55 block. On a protected target (`isProtectedClusterObject` in `mutation.ts`) `delete` is blocked with the existing CS-28 protected copy. The safe-cluster reason wins when both apply.
- `RowMenuConfig` gains a top-level `safeCluster: boolean`, set in `App.tsx` where `rowMenuConfig` is built (today only `pod.safeCluster` exists).
- Delete: `data-destructive="true"`, `text-err`, preceded by `<div role="separator">`, last item. Items get `Icon`s where the CS-38 contract has them; `MenuIcon` already skips unknown names.
- Pod port forward: the quick-port submenu and `Forward…` row are removed. The item is a plain `row-menu-portforward` → `onPodAction({kind:"portDialog"})`; the dialog picks the port. `PodsTable` stops emitting `portQuick`.
- Wiring (`PodsTable`, `ResourceTable`, `App.tsx`): `resource.describe` is pod-only (it ignores `gvr`) and `resource.editYaml` defaults to `v1/pods` without `gvr`. So:
  - Pods: `describe` → `resource.describe`, `editYaml` → `resource.editYaml`, `portForward` → `portDialog` (§4.3), as today.
  - Non-pod rows go through the existing gvr-aware `onRowAction` path in `App.tsx`: `editYaml` dispatches `resource.editYaml` with `{gvr,name,namespace}`; `describe` opens the object inspector (`objectInspectorRequest`) AND moves focus into it (CS-46 has no Describe tab, so Describe = Open + focus); `open` does not move focus; services' `portForward` → `resource.portForwardService`.
  - `blocked` is built from `RowMenuConfig.safeCluster` and `isProtectedClusterObject`. `evict` is not passed until a backend command exists.

## 4. Port-forward (slice 49-3)

### 4.1 `placePopover`
`ui/src/lib/popoverPosition.ts`: `placePopover(anchor: {left,top,right,bottom}, size: {width,height}, viewport: {width,height}, margin = 8) → { left, top, placement: "below"|"above", maxHeight }`. Gap 4 px. Below if it fits; else above if it fits; else the side with more room, clamped to the margin with `maxHeight`. `left` = anchor.left clamped to `[margin, viewport.width − width − margin]`, never below `margin`.

### 4.2 Portalled popover
`ServicePortPopover` gains optional `anchor?: HTMLElement | null`. It renders through `createPortal(…, document.body)` in a host `div[data-popover-host]` with `style={{position:"fixed", left, top, maxHeight}}` and class `z-50`. A layout effect measures the dialog and calls `placePopover`; resize/scroll re-measure. Without `anchor` it sits at the top-right viewport margin (still fixed, still portalled). Focus, Tab trap, Enter/Esc are unchanged. The pod `PortForwardDialog` host in `App.tsx` moves from `fixed z-40` to `z-50` and uses the same `placePopover` with the clicked trigger as anchor.

### 4.3 One entry per context
- Pod Inspector (container card): the port text becomes a non-interactive `span` (`inspector-port-<c>-<p>-<proto>`); when a forward is active it is a button that opens the forwards list (not a start). The icon button `inspector-port-dialog-…` is the only start control. `onPortQuickForward` and the `quick` state are removed from `InspectorView` and `App.tsx`.
- Pod row ⋯ menu: one `Port-forward` item → dialog (§3).
- Service Inspector: the per-row Forward icon buttons are the start controls; the header `Port-forward` button (`service-forward-header`) is removed. The popover always opens with a `preselected` port.
- "Context" = one surface (pod inspector, service inspector, a list row menu). Each surface has exactly one entry.
- The dialog keeps its default local port, and Enter = Start, so the former quick path costs icon-click + Enter.

## 5. Tests

Red (new files): `retryable.test.ts`, `popoverPosition.test.ts`, `MutationDialog.cs49.test.tsx`, `RowMenu.cs49.test.tsx`, `ServicePortPopover.cs49.test.tsx`, `InspectorView.cs49.portEntry.test.tsx`. Existing tests that pin superseded behaviour (restart prepare-on-mount, "Review again" label, CS-39 chip quick-forward, CS-40 pod port submenu, `service-forward-header`, backdrop classes) are listed in `tasks.md` under Integrity-ack: implementers report them and never edit them; the lead updates them in one `test(cs-49): supersede …` commit.

## 6. Open questions

1. **Evict backend.** The menu slot is specified but no `resource.evict` command exists. Recommendation: ship the slot dormant (prop-gated); add a Zone B backend slice (policy + dry-run + PDB message, reusing Drain's evict) before enabling.
2. **CS-39 quick chip.** Removing quick-forward supersedes the maintainer amendment of 2026-11-25 (Freelens-style). Recommendation: remove it (the brief says exactly one entry); icon + Enter is two actions. If the maintainer prefers quick, keep the chip as the entry and drop the icon instead; the slice 49-3 tests flip.
3. **Test churn from Restart Review.** Existing `MutationDialog.test.tsx` / `AppWiring.test.tsx` assert restart prepares on mount. Recommendation: the lead rewrites those assertions in one superseding commit.
4. **Scrim colour.** G1 ruling: hex token (`#000000` dark / `#0f1720` light, required by `index.css.test.ts`) + `bg-scrim/50` modifier; confirm the alpha at the first demo.
