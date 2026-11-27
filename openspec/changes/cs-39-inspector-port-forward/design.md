# CS-39 — Design

Zone **C**, lane **ui**, implementer Sonnet (`implementer`). No Rust, no IPC, no `bindings.ts`. Frozen interfaces below are pinned by the red tests listed in tasks.md.

> **Amendment 2026-11-25 (maintainer, Freelens-style quick forward).** "bấm thẳng vào text port sẽ tự động forward với port còn trống ngẫu nhiên, còn click vào button forward thì sẽ mở pop up chọn." Slice 39-1 (icon + dialog `preselected`) is unchanged. Only §1.3/§1.4/§2/§3 (slice 39-2) changed: the port **text** quick-forwards (`localPort 0`, no dialog), a **separate icon button** opens the dialog. `fee38b5` implements the OLD single-button contract; 39-2 is a rework on top of it.

## 1. Frozen interfaces

### 1.1 `Icon` (`ui/src/components/icons/Icon.tsx`)

Add `"port-forward"` to `ICON_NAMES` (append at the END) and one static JSX drawing (16x16 grid, `currentColor`, same constraints as the existing set: no `<use>`/`<image>`/`<a>`/`<text>`, no literal colours, drawing distinct from every other icon). Suggested drawing: an arrow entering a bracket — `M2 8h7M6 4.5 9.5 8 6 11.5` + `M12.5 3v10`. **Define only if absent**: at HEAD 34ec169 neither this branch nor `ai/cc/cs-38-icon-actions` has it; if CS-38 lands first with the same name, reuse its drawing and drop this edit (note it in the slice commit). *(Done in 39-1.)*

### 1.2 `PortForwardDialog` (`ui/src/components/portForward/PortForwardDialog.tsx`)

One new optional prop; everything else byte-identical:

```ts
export type PortForwardPreselected = { container: string; port: number };

export type PortForwardDialogProps = {
  // ...existing props unchanged
  /** CS-39: preselect a remote port (Inspector forward-icon click). Absent = CS-11 behaviour. */
  preselected?: PortForwardPreselected;
};
```

Behaviour when `preselected` is present and the user has not yet touched the remote choice:

- `containers === null` (describe pending): skeleton as today; the preselection applies the moment `containers` resolves.
- `declaredPorts(containers)` has an entry with `port === preselected.port` ⇒ **that** radio is checked and receives initial focus (instead of the first radio). Matching is by port number only (the backend forwards to the pod; `declaredPorts` already de-duplicates a port shared by two containers, first container wins).
- No such entry (describe failed, `containers = []`, or the port is not a declared TCP port of a main container) ⇒ the `other` radio / free entry is used and the **Remote port** field shows `String(preselected.port)`; Start is enabled; initial focus = the Remote port field.
- **Local port rule unchanged**: the local field starts empty (`any free port`), `parseLocalPort` unchanged ⇒ Start sends `localPort: 0` unless the user types one; the 1024–65535 validation message is unchanged.
- Once the user picks another radio or edits the remote field, later re-renders (e.g. `containers` re-resolving) never override their choice (`choice !== null` ⇒ preselection ignored, as the existing untouched-default logic).
- `container` is informational; it is never sent anywhere. `startPortForward` still sends exactly `clusterId, namespace, pod, remotePort, localPort`.

### 1.3 `InspectorView` (`ui/src/components/inspector/InspectorView.tsx`) — slice 39-2 (reworked)

Four new optional, additive props (`onPortForward`, `portForwards`, `onOpenPortForwards` exist at `fee38b5`; `onPortQuickForward` is new):

```ts
/** CS-39: the forward ICON button was clicked (main container, TCP, enabled) — App opens the dialog preselected. */
onPortForward?: (container: string, port: number) => void;
/** CS-39 (amendment): the port TEXT chip was clicked — forward to a free local port (localPort 0), no dialog.
 *  Resolves when the forward is registered; rejects with an IpcError (shown inline). */
onPortQuickForward?: (container: string, port: number) => Promise<void>;
/** CS-39: live forwards of this window (all kinds); used only for the active state. */
portForwards?: ReadonlyArray<Pick<PortForwardInfo, "clusterId" | "namespace" | "pod" | "remotePort" | "localPort">>;
/** CS-39: open the forwards list (active-state chip click). */
onOpenPortForwards?: () => void;
```

`PortForwardInfo` is the existing type from `lib/bindings` (type-only import; no `bindings.ts` edit).

**Render rule.** `onPortForward === undefined && onPortQuickForward === undefined` ⇒ the Ports line is **byte-identical to today** (plain text, all containers). With at least one of them, inside each container card:

- Ports of init / ephemeral containers: unchanged plain text.
- Ports of a **main** container: `name` (if any) as plain muted text, then **two controls side by side** (chip, icon button), then the reason text if any; separators as today. A control whose handler prop is absent is inert (click no-op).
- Protocol = `p.protocol ?? "TCP"`; **TCP** is the only forwardable protocol (same predicate as `declaredPorts`: `protocol === null || protocol === "TCP"`).

**Control 1 — port chip (quick forward).** `<button type="button">`, same DOM node across states (focus and `isConnected` survive):

| Field | Value |
|---|---|
| `data-testid` | `inspector-port-<container>-<port>-<proto lowercase>` (unchanged, e.g. `inspector-port-api-8080-tcp`) |
| content | text `<port>/<PROTO>` (`displayText`-sanitized protocol). **No** `port-forward` icon inside the chip (the icon lives on control 2). Active: plus a `status-dot` icon and `127.0.0.1:<localPort>` |
| `aria-label` / `title` | `Forward <port>/<PROTO> of container <container> to a free local port` (container and protocol via `displayText`); active: `Forward <port>/<PROTO> of container <container>: active on 127.0.0.1:<localPort>, open forwards` |
| `data-state` | `enabled` \| `starting` \| `active` \| `disabled` |
| hit target | ≥ 24px, visible focus ring (#57) |

**Control 2 — forward icon button (popup).** `<button type="button">`, icon-only (DECISIONS #57), always the same DOM node:

| Field | Value |
|---|---|
| `data-testid` | `inspector-port-dialog-<container>-<port>-<proto lowercase>` (e.g. `inspector-port-dialog-api-8080-tcp`) |
| content | `<Icon name="port-forward">` only (no text) |
| `aria-label` / `title` | `Port-forward <port>/<PROTO> of container <container>` (unchanged from the old single button; also in the active state) |
| `data-state` | `enabled` \| `disabled` |
| hit target | ≥ 24px, visible focus ring |

**State precedence for the chip** (first match wins):

1. protocol not TCP ⇒ `disabled`, `aria-disabled="true"`, `aria-describedby` → reason `<span id>` with text **`Only TCP ports can be forwarded`** (testid `inspector-port-reason-<container>-<port>-<proto>`); click is a no-op.
2. a forward in `portForwards` with `clusterId === activity.clusterId && namespace === activity.namespace && pod === <this pod> && remotePort === port` ⇒ `active`: extra text `127.0.0.1:<localPort>` (testid `inspector-port-active-<container>-<port>-<proto>`) with a `status-dot` icon; click ⇒ `onOpenPortForwards?.()`; **never** `onPortQuickForward`, **never** `onPortForward`.
3. pod deleted ⇒ `disabled`, reason **`The pod was deleted`**.
4. `data.phase !== "Running"` ⇒ `disabled`, reason **`Pod is not running`** (one line per container, testid `inspector-ports-reason-<container>`).
5. a quick forward started from this chip is pending ⇒ `starting`: `aria-busy="true"`, further clicks ignored (no second `onPortQuickForward` call).
6. otherwise `enabled`: click ⇒ `onPortQuickForward(container, port)` exactly once, two args; `onPortForward` is NOT called.

**Icon button states.** `disabled` (`aria-disabled="true"`, same `aria-describedby` reason as the chip, click no-op) in the cases 1, 3, 4 above; otherwise `enabled` — **including when the port is active** (the user may add a second local port; the backend cap is unchanged) and while the chip is `starting`. Click when enabled ⇒ `onPortForward(container, port)` exactly once, two args; `onPortQuickForward` is NOT called.

**Quick-forward lifecycle** (state kept per `<container>/<port>/<proto>` inside `InspectorView`):

- Click on an `enabled` chip: clear any previous error of that port, set `starting`, call `onPortQuickForward(container, port)`.
- Fulfilled ⇒ back to `enabled` (the parent's updated `portForwards` flips the same chip to `active`; no message). Rejected ⇒ back to `enabled` and an inline error after the chip: `<span role="alert" data-testid="inspector-port-error-<container>-<port>-<proto>">` whose text is the **same IpcError → text helper the dialog uses for start errors** (`startErrorText` in `PortForwardDialog.tsx`, currently module-private — see "Helper reuse" below), rendered as a React text node, never HTML. The alert is cleared by the next attempt (it disappears as soon as the chip goes `starting`) and when the pod changes. Never an unhandled rejection; setState after unmount is guarded.
- Not safe-gated, no nudge: `safeCluster` MUST NOT influence any of this (port-forward is allowed on safe clusters — CS-37 OQ-37-2; no `SAFE_REASON`).

**Helper reuse.** The dialog's `startErrorText(err: unknown): string` (k8s ⇒ `reason — hint`, other kinds ⇒ `message`, fallback `The forward could not be started.`) must be the single source. 39-2 may add one `export` keyword to it in `PortForwardDialog.tsx` (no behaviour change); if `react-refresh/only-export-components` objects, move the function verbatim to `ui/src/lib/portForward/portForward.ts` and import it from both files (that is then the only allowed edit of those two files). Do not duplicate or re-implement it.

All cluster strings (container, port name, protocol) go through `displayText` and render as React text nodes only (no HTML).

### 1.4 App wiring (`ui/src/App.tsx`, prop threading + one helper) — slice 39-2 (reworked)

- `PfFlow` gains `preselected?: PortForwardPreselected`; `startPfFlow(pod, trigger, focusBack, preselected?)` stores it in BOTH `setPfFlow` calls (skeleton and resolved/failed describe). The stale-flow / cluster-pin checks are untouched. `<PortForwardDialog … preselected={pfFlow.preselected} />`. *(Already in `fee38b5`; keep.)*
- In the pod-Inspector branch (next to `onShell`), same guard (`pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES`):
  - `onPortForward = (container, port) => startPfFlow({ namespace, name: shellPod }, trigger, trigger, { container, port })` where `trigger` is the **forward icon button** (`inspector-port-dialog-<container>-<port>-<proto>`; proto `tcp`) found by **exact `data-testid` comparison** over `document.querySelectorAll('[data-testid^="inspector-port-"]')` (never interpolated into a selector; WKWebView does not focus a clicked button, so `document.activeElement` is not reliable). Esc/Cancel/success returns focus to THIS icon button (`focusBack` = trigger).
  - `onPortQuickForward = (container, port) => …` builds the request from the **pinned cluster** (`pinnedRef.current`; `null` ⇒ `throw { kind: "notFound", message: "Cluster is not connected" } satisfies IpcError`, as `startServiceForward` does) and calls the **existing** `startForward(flow, port, 0)` with a minimal `PfFlow` for `{ namespace, name: shellPod }` — no dialog, no `pfFlow` state, no new IPC. The request is still exactly `clusterId, namespace, pod, remotePort, localPort` (`localPort: 0` = any free port), bound to `127.0.0.1`; typed rejections propagate to `InspectorView` (inline alert). No browser opening.
  - `portForwards={forwardInfos}`, `onOpenPortForwards={() => setForwardsOpen(true)}`.
- Focus return and anchoring of the dialog reuse `confirmPfFlow` / `cancelPfFlow` / `pfFlowAnchor` unchanged (a stable DOM node ⇒ the icon button is still connected after a successful start flips the chip to `active`).
- No new command id, keybinding, palette entry, IPC or setting (C2/C3/C8 unaffected: both actions are the existing `resource.portForward` intent reached from one more surface; `startForward` remains the single start path).

## 2. Data flow

```
click port TEXT  ──onPortQuickForward(container, port)──▶ App: startForward(flow, port, 0) ─▶ port_forward_start (CS-11, unchanged)
  ├─ chip data-state=starting (aria-busy) while pending
  ├─ rejection ─▶ inline role=alert (startErrorText) ; cleared on next attempt
  └─ forwardInfos updated ─▶ InspectorView portForwards ─▶ same chip → data-state=active (127.0.0.1:<local>)

click forward ICON ──onPortForward(container, port)──▶ App.startPfFlow(pod, iconBtn, iconBtn, {container, port})
  └─ setPfFlow(skeleton, preselected) ─ describePod ─▶ setPfFlow(containers, preselected)
       └─ <PortForwardDialog preselected> ── Start ─▶ confirmPfFlow ─▶ startForward ─▶ port_forward_start
            └─ forwardInfos updated ─▶ chip → active ; focus back on the icon button
```

## 3. Mini threat model (Zone C, informational)

| Risk | Mitigation |
|---|---|
| Cluster-controlled port/container names injected as HTML/selector | text nodes + `displayText`; testid lookup by string equality, no selector interpolation |
| Forward to an unintended pod/cluster | `startForward` uses the window's pinned cluster; quick path reads `pinnedRef.current` at click time (null ⇒ rejected `notFound`); `pfFlow` is dropped on cluster switch (existing effect, dialog path) |
| One-click forward opens a local listener without a confirm | Accepted by the maintainer (Freelens parity). Bind stays `127.0.0.1`, remote port = the clicked TCP port of this pod, backend cap (8) and ownership checks unchanged; the chip shows the address at once (active state) and the forwards list can stop it |
| Accidental double click ⇒ duplicate forwards | `starting` ignores further clicks; once registered the chip is `active` and opens the list instead |
| Error text injection | `startErrorText` output rendered as a React text node in a `role="alert"` span |
| Safe cluster bypass | not applicable: port-forward is an allowed path (CS-37 design §5) |
| testid collision (container `dialog-x` port 80 chip vs container `x` icon: both `inspector-port-dialog-x-80-tcp`) | Accepted: needs two containers named `x` and `dialog-x` on one pod with the same port; the App lookup takes the first exact match inside the clicked container card, so at worst focus returns to the wrong sibling |

## 4. Evidence plan

EVD deferred until the first demo (DECISIONS #32); `mockup.html` is the visual reference. When captured: Inspector with enabled / starting / active / error / UDP states, the dialog preselected from the icon button.
