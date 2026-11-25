# CS-39 — Design

Zone **C**, lane **ui**, implementer Sonnet (`implementer`). No Rust, no IPC, no `bindings.ts`. Frozen interfaces below are pinned by the red tests listed in tasks.md.

## 1. Frozen interfaces

### 1.1 `Icon` (`ui/src/components/icons/Icon.tsx`)

Add `"port-forward"` to `ICON_NAMES` (append at the END) and one static JSX drawing (16x16 grid, `currentColor`, same constraints as the existing set: no `<use>`/`<image>`/`<a>`/`<text>`, no literal colours, drawing distinct from every other icon). Suggested drawing: an arrow entering a bracket — `M2 8h7M6 4.5 9.5 8 6 11.5` + `M12.5 3v10`. **Define only if absent**: at HEAD 34ec169 neither this branch nor `ai/cc/cs-38-icon-actions` has it; if CS-38 lands first with the same name, reuse its drawing and drop this edit (note it in the slice commit).

### 1.2 `PortForwardDialog` (`ui/src/components/portForward/PortForwardDialog.tsx`)

One new optional prop; everything else byte-identical:

```ts
export type PortForwardPreselected = { container: string; port: number };

export type PortForwardDialogProps = {
  // ...existing props unchanged
  /** CS-39: preselect a remote port (Inspector port click). Absent = CS-11 behaviour. */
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

### 1.3 `InspectorView` (`ui/src/components/inspector/InspectorView.tsx`)

Three new optional, additive props:

```ts
/** CS-39: a TCP port button was clicked (main container, enabled state). */
onPortForward?: (container: string, port: number) => void;
/** CS-39: live forwards of this window (all kinds); used only for the active state. */
portForwards?: ReadonlyArray<Pick<PortForwardInfo, "clusterId" | "namespace" | "pod" | "remotePort" | "localPort">>;
/** CS-39: open the forwards list (active-state click). */
onOpenPortForwards?: () => void;
```

`PortForwardInfo` is the existing type from `lib/bindings` (type-only import; no `bindings.ts` edit).

**Render rule.** `onPortForward === undefined` ⇒ the Ports line is **byte-identical to today** (plain text, all containers). With it, inside each container card:

- Ports of init / ephemeral containers: unchanged plain text.
- Ports of a **main** container: `name` (if any) as plain muted text, then the control below; separators as today.
- Protocol = `p.protocol ?? "TCP"`; **TCP** is the only forwardable protocol (same predicate as `declaredPorts`: `protocol === null || protocol === "TCP"`).

**Per-port control** — one `<button type="button">` (same DOM node across states so focus survives the dialog closing):

| Field | Value |
|---|---|
| `data-testid` | `inspector-port-<container>-<port>-<proto lowercase>` (e.g. `inspector-port-api-8080-tcp`) |
| content | `<Icon name="port-forward">` + text `<port>/<PROTO>` (`displayText`-sanitized protocol) |
| `aria-label` / `title` | `Port-forward <port>/<PROTO> of container <container>` (container and protocol via `displayText`) |
| `data-state` | `enabled` \| `active` \| `disabled` |
| hit target | ≥ 24px, visible focus ring (#57) |

State precedence (first match wins):

1. protocol not TCP ⇒ `disabled`, `aria-disabled="true"`, `aria-describedby` → reason `<span id>` with text **`Only TCP ports can be forwarded`** (testid `inspector-port-reason-<container>-<port>-<proto>`); click is a no-op.
2. a forward in `portForwards` with `clusterId === activity.clusterId && namespace === activity.namespace && pod === <this pod> && remotePort === port` ⇒ `active`: extra text `127.0.0.1:<localPort>` (testid `inspector-port-active-<container>-<port>-<proto>`) with a `status-dot` icon; `aria-label` = `Port-forward <port>/<PROTO> of container <container>: active on 127.0.0.1:<localPort>, open forwards`; click ⇒ `onOpenPortForwards?.()`; **never** `onPortForward`.
3. pod deleted ⇒ `disabled`, reason **`The pod was deleted`**.
4. `data.phase !== "Running"` ⇒ `disabled`, reason **`Pod is not running`** (one line per container, testid `inspector-ports-reason-<container>`).
5. otherwise `enabled`: click ⇒ `onPortForward(container, port)` exactly once, two args.

`safeCluster` MUST NOT influence any of this (port-forward is allowed on safe clusters; no `SAFE_REASON`, no nudge).

All cluster strings (container, port name, protocol) go through `displayText` and render as React text nodes only (no HTML).

### 1.4 App wiring (`ui/src/App.tsx`, prop threading + one helper)

- `PfFlow` gains `preselected?: PortForwardPreselected`; `startPfFlow(pod, trigger, focusBack, preselected?)` stores it in BOTH `setPfFlow` calls (skeleton and resolved/failed describe). The stale-flow / cluster-pin checks are untouched.
- `<PortForwardDialog … preselected={pfFlow.preselected} />`.
- In the pod-Inspector branch (next to `onShell`), same guard (`pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES`):
  - `onPortForward = (container, port) => startPfFlow({ namespace, name: shellPod }, trigger, trigger, { container, port })` where `trigger` is the port button found by **exact `data-testid` comparison** over `document.querySelectorAll('[data-testid^="inspector-port-"]')` (never interpolated into a selector; WKWebView does not focus a clicked button, so `document.activeElement` is not reliable).
  - `portForwards={forwardInfos}`, `onOpenPortForwards={() => setForwardsOpen(true)}`.
- Focus return and anchoring reuse `confirmPfFlow` / `cancelPfFlow` / `pfFlowAnchor` unchanged (`trigger` = `focusBack` = the port button; a stable DOM node ⇒ still connected after a successful start flips it to `active`).
- No new command id, keybinding, palette entry, IPC or setting (C2/C3/C8 unaffected: the action is the existing `resource.portForward` intent reached from one more surface; dialog + `startForward` remain the single path).

## 2. Data flow

```
click port button ──onPortForward(container, port)──▶ App.startPfFlow(pod, btn, btn, {container, port})
  └─ setPfFlow(skeleton, preselected) ─ describePod ─▶ setPfFlow(containers, preselected)
       └─ <PortForwardDialog preselected> ── Start ─▶ confirmPfFlow ─▶ startForward ─▶ port_forward_start (CS-11, unchanged)
            └─ forwardInfos updated ─▶ InspectorView portForwards ─▶ same button → data-state=active
```

## 3. Mini threat model (Zone C, informational)

| Risk | Mitigation |
|---|---|
| Cluster-controlled port/container names injected as HTML/selector | text nodes + `displayText`; testid lookup by string equality, no selector interpolation |
| Forward to an unintended pod/cluster | unchanged: dialog Start → `startForward` uses the window's pinned cluster; `pfFlow` is dropped on cluster switch (existing effect) |
| Duplicate forwards | active state short-circuits to the list; backend cap (8) unchanged |
| Safe cluster bypass | not applicable: port-forward is an allowed path (CS-37 design §5) |

## 4. Evidence plan

EVD deferred until the first demo (DECISIONS #32); `mockup.html` is the visual reference. When captured: Inspector with an enabled / active / UDP port, dialog preselected.
