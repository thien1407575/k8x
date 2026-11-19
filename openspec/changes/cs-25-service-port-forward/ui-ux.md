# cs-25-service-port-forward — UI/UX

Sources: `design.md` §1/§3/§4, `proposal.md`, `specs/service-port-forward/spec.md`, existing `ui/src/lib/inspect/objectSections.ts` (`serviceSection`), `ui/src/components/inspector/object/ObjectBody.tsx` (kind sections), `ui/src/components/portForward/PortForwardDialog.tsx` + `PortForwardList.tsx` (CS-11). No IPC command or payload field beyond `design.md` §1 is used. Clickable HTML companion: `mockup.html` (same directory, illustrative only).

## 1. Placement
- View: object inspector, Service section (`data-testid="object-body-section-service"`, rendered by `ObjectBody` from `serviceSection()`; the CS-21-2d section already lists `Port | [name ]80/TCP → targetPort` rows). Entry via the existing Service object open path (CS-21); this change adds no activity, view or panel. ui-shell.md §16 (inspector) is the host; **not re-read in full** — see §9 Q1.
- New entry points: (a) click a port row; (b) header "Port-forward" button in the Service section header; (c) registry command `resource.portForwardService` (`agentAllowed:false`, `mutating:true`; default keybinding: none proposed — §9 Q2).
- Active forwards also stay in the existing CS-11 port-forward panel (`PortForwardList`), which only gains a service label (`service/servicePort`).

## 2. Mockup (ASCII; every state is in §4)
Main state — forwardable Service `web`, one active forward:
```
┌ ObjectBody ─ Service ─────────────────────────────────────────┐
│ SERVICE                               [ Port-forward ]        │ <- ServiceSection header + ServiceForwardButton
│ Type          ClusterIP                                       │
│ Cluster IP    10.43.12.7                                      │
│ Port   ┌ ServicePortRow ─────────────────────────────────┐    │
│        │ http 80/TCP → 8080                              │    │ <- idle: the description is ONE button (click = popover)
│        │ metrics 9100/TCP → metrics  localhost:9100 [Copy][Stop] │ <- active
│        │ dns 53/UDP → 53             UDP is not supported │   │ <- disabled + reason
│        └──────────────────────────────────────────────────┘   │
│ Selector      app=web                                         │
└───────────────────────────────────────────────────────────────┘
```
Popover from a row (ServicePortPopover, portal, anchored to the row):
```
        ┌ ServicePortPopover ──────────────────────┐
        │ Forward web:80/TCP                       │  title (mono, truncate, title=full)
        │ Local address  127.0.0.1   (read-only)   │
        │ Local port     [ 8080 ]  0 = any free    │  <- focus here on open
        │                    [ Cancel ] [ Start ]  │
        └──────────────────────────────────────────┘
```
Popover from the header button adds the picker (first row, radio list of TCP ports):
```
        │ Port   (•) http 80/TCP → 8080            │
        │        ( ) metrics 9100/TCP → metrics    │
        │        UDP/SCTP ports are not listed     │
```

## 3. Components
| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ObjectBody.tsx` (Service section only) | parsed Service object (`serviceSection` data), `PortForwardInfo[]` from the existing registry | renders port rows as buttons, header button, active-row state; no other kind touched |
| `ServicePortPopover.tsx` (new) | `namespace`, `service`, TCP ports, preselected port, `activeCount`, `onStart(choice)`, `onCancel` (IPC is called by the App wiring, like `PortForwardDialog`) | local-port input, fixed `127.0.0.1`, optional port picker, Start/Cancel, error frame |
| `ui/src/lib/portForward/service.ts` (new, pure) | Service object | forwardability (ExternalName / no selector / non-TCP + reason), default local port (service port if >= 1024 and unused by another active forward in this window, else 0), row↔forward matching via `PortForwardInfo.service/servicePort` |
| `PortForwardList.tsx` (service label only) | `PortForwardInfo` | shows `service:servicePort` instead of pod for Service forwards |
| `ui/src/lib/api.ts` | `service_port_forward_start` (design §1) | wrapper + mock branch |
| `ui/src/lib/commands/registry.ts` + `schema.ts` | — | `resource.portForwardService`, `agentAllowed:false`, `mutating:true`, descriptor |
| `App.tsx` | — | wiring only (open popover, call API, `ended` handling) |

## 4. States
Port row (ServicePortRow):
```
idle        │ http 80/TCP → 8080                             │  description button = single click target
hover       │ (row background token hover; cursor pointer)   │
focus       │ same row + visible focus ring (token)          │
starting    │ http 80/TCP → 8080            Starting…        │  row not clickable
active      │ http 80/TCP → 8080  localhost:8080 [Copy][Stop] │  no Open in v1 (deferred)
ended       │ http 80/TCP → 8080  Ended: pod no longer exists [Restart][Dismiss] │  stays until Restart or Dismiss
disabled    │ dns 53/UDP → 53                UDP is not supported │ (text, not tooltip-only)
cap reached │ every row + header button disabled: Port-forward limit reached (8 per window) │ (proposed copy; CS-11 caps 8/window, 16/process; backend re-checks)
```
Popover:
```
form        (see §2)
starting    │ Local port [ 8080 ] (disabled)   [ Cancel ] [ Starting… ] │  Cancel enabled; no cancel IPC (as CS-11)
error: no ready endpoints
            │ ┌ error frame (focus) ───────────────────────┐ │
            │ │ Cannot forward to web                      │ │
            │ │ No ready endpoints                         │ │
            │ └────────────────────────────────────────────┘ │
            │                         [ Cancel ] [ Start ]   │  Start retries
error: invalid (port in use / not declared / bad port)
            │ Check the port — <IpcError.message>   focus → Local port │
error: forbidden (k8s)  │ Cannot forward to web — <reason — hint> │
error: notFound / not connected │ Cannot forward to web — <message> │
```
- Loading: no async data before open (ports come from the already loaded object) → no skeleton/spinner; "Starting…" label on Start only. Pending start has no timeout of its own (backend preflight ≤ 15 s per ipc §28.4).
- Ended rows: the UI keeps `{namespace, service, servicePort, localPort}` client-side; the ended row stays until Restart or Dismiss (existing `PortForwardList` ended-item pattern); Restart re-sends `ServicePortForwardRequest` with those values; rows match by `(service, servicePort)`.
- Empty: a Service with no `spec.ports`: header button disabled, text `No ports declared` (proposed; §9 Q3) replaces the port rows; no call to action beyond that.
- Populated: rows in `spec.ports` order; port number tabular mono; port name / target text truncated with `title` = full value.
- Disabled-row reasons (proposed UI copy, not pinned by design, §9 Q3): `UDP is not supported` / `SCTP is not supported`; `ExternalName Services cannot be forwarded`; `Service has no selector`; `Port-forward limit reached (8 per window)` (cap reached, CS-11 caps 8/window and 16/process; rows and header button disabled). Header button disabled with the same reason when no row is forwardable.
- `Port N is already in use` (invalid, port in use) is proposed UI copy; the backend message is passed through when present. Disabled-reason strings are likewise proposed copy.
- Error text per `IpcError.kind`: reuse CS-11 mapping (`k8s` ⇒ `reason — hint`; else `message`; heading `Check the port` for `invalid`, else `Cannot forward to <service>`); `No ready endpoints` verbatim. Next step offered: Start again (retry) or Cancel.
- Disconnected / permission denied: `ended{clusterDisconnected}` → row ended state `Ended: cluster disconnected` + Restart disabled until the cluster is connected again; `forbidden` → `Ended: permission denied`; `listenerFailed` → `Ended: local listener failed`; `podNotFound`/`podGone` → `Ended: pod no longer exists` + Restart. This section is authoritative for "Restart disabled while disconnected" and the extra ended labels (permission denied, listener failed); spec.md carries a matching scenario. Window close: nothing shown.
- Long data: 1000+ ports are not expected (a hostile Service with a huge port list is bounded by the backend, design §5); the UI renders all declared ports without virtualization and the picker list scrolls — **cap unspecified**, §9 Q4.

## 5. Interaction
- Mouse: click the port description → popover for that port; header button → popover with picker; Copy / Stop buttons on the active row (stop = `port_forward_stop`). Each row has one tab stop (the description button), plus Copy and Stop when active.
- Keyboard: rows and buttons are real `<button>`s in DOM order (Tab / Shift+Tab); Enter/Space activates. Popover: focus moves to the Local port field (picker: first checked radio); Enter = Start, Esc = Cancel (as `PortForwardDialog`); Tab stays inside the popover; focus returns to the originating row/button on close. Command palette: `resource.portForwardService` (no default keybinding proposed).
- Selection model: none (rows are actions, not selections). Context menu: none.
- Restart re-issues the original Service request (re-resolves, design §3).
- Deferred: an Open action needs a separate Zone A change (opener capability, loopback-http-only scope, security review). Not in v1.

## 6. Accessibility
- Row button `aria-label` e.g. `Forward port 80/TCP of Service web`; disabled rows use `aria-disabled` plus visible reason text associated via `aria-describedby`.
- Popover: `role="dialog"`, `aria-label="Port forward <service>"`, error frame `role="alert"` and focusable (as CS-11 dialog); picker is a radio group with a label.
- Status is never colour-only: `Starting…` / `Ended: …` / `localhost:NNNN` are text; the active-state icon is an inline SVG `aria-hidden` next to the text.
- Contrast and focus ring from tokens, both k8x-dark and k8x-light (verified in EVD, not in this doc).
- Key status changes (started / ended) announced via a polite live region (§9 Q6 closed).

Implementation requirements (Opus design-gate, 2026-11-17; not all need to appear in `mockup.html`):
1. `aria-describedby` from a disabled row to its visible reason text.
2. A polite live region (`aria-live="polite"`) announcing forward started and ended.
3. Tab trap inside the popover.
4. Focus returns to the originating row (or header button) when the popover closes.
5. Arrow keys move selection within the picker radiogroup.

## 7. Untrusted content rendering
Service name, port names, targetPort text, pod names and error text are cluster-derived: rendered as React text nodes only, never `dangerouslySetInnerHTML`; truncated with the full value in `title` and selectable/copyable. `localhost:NNNN` is built from the numeric `localPort` returned by the backend, never from cluster text. Icons are JSX inline SVG. No Secret values are involved.

## 8. Test & evidence mapping
No UI test is committed yet (tasks.md: planner writes red tests at slice kickoff). Planned vitest groups for 25-2 (names to be pinned by the planner): forwardability helper (`service.ts`), http-ish helper, default local port, row↔forward matching, row click opens popover, header button opens picker, disabled rows show reason, active row `localhost:NNNN` + open/copy/stop, error frame per kind, Restart after `ended`, registry descriptor `agentAllowed:false`.
Evidence: EVD-cs-25-2 — web demo (mock mode) screenshots per state: idle rows, popover, picker, starting, each error, active row, ended+Restart, disabled ExternalName/UDP rows; light + dark. EVD-cs-25-3 — Kiri e2e for the real flow.

## 9. Out of scope / open questions
Out of scope: bind address choice, agent access, auto re-pick, UDP, ExternalName/no-selector forwarding, new settings, new activity/panel.

Checklist self-check (`docs/agent/ui-quality-checklist.md`, `[doc]` items):
1. Long strings — OK: truncation + `title` + selectable (§4, §7). No Secret data involved.
2. Accent only for primary action/focus/state — OK: Start and active state only; Copy/Stop/Restart neutral.
3. Reuse — OK: reuses `PortForwardDialog` behaviour, CS-21 section styling, existing registry/panel. New style: inline row action button and `localhost:NNNN` chip; justified (row-level action needs a visible affordance; chip reuses existing `CHIP_CLASS` if it fits).
4. Modal last resort — OK: popover, not modal; focus target named (§5); portal rendering stated (§2/§3).
5. Interactive states — **deviation:** default/hover/focus/disabled are listed for rows (§4) but pressed ("active") styling for Start/Stop/Copy/Restart is not spelled out → Q7.
6. Loading/empty — OK: no async loading before open; empty state `No ports declared` has no call to action → Q3.
7. Motion — **deviation:** not specified; proposal: none beyond popover open/close at ≤ 200 ms and state change, reduced-motion keeps state visible → Q8.
8. Type scale/mono — OK: mono for names/ports/addresses; numbers tabular.
9. Selectable/copyable — OK.
10. Button names / errors — OK: Start, Cancel, Restart, Dismiss, Stop, Copy; errors say what broke (+ hint where backend gives one). "why + next step" is only as good as backend text (static tokens), e.g. `No ready endpoints` gives no next step → Q9.
11. Icons — OK: inline SVG JSX, `aria-hidden`, with text labels; no emoji.

Open questions:
- **Q1:** ui-shell.md §16 (inspector layout) and the header placement of the new button were not read in detail; header button location/style is a proposal.
- **Q2:** default keybinding for `resource.portForwardService` (design: "id + descriptor, per kickoff").
- **Q3:** wording of disabled-row reasons, `No ports declared` and ended-state labels is proposed here, not pinned by design.
- **Q4:** no cap on ports rendered / picker length.
- **Q5 CLOSED (Opus 2026-11-17):** Open-in-browser dropped from v1 (deferred, separate Zone A change).
- **Q6 CLOSED (Opus 2026-11-17):** use a polite live region (§6).
- **Q7:** pressed-state styling for row action buttons.
- **Q8:** motion durations.
- **Q9:** `No ready endpoints` has no next-step text (design pins the exact string; a hint line in the UI frame, e.g. "Check that the Service's pods are Running and Ready", would be a UI addition needing approval).
- **Q10:** multiple forwards on one port (feature.md Q5) change the row layout; row shows the most recent forward until decided. Restart rendering is closed (feature.md Q3).
- **Q11 CLOSED (Opus 2026-11-17):** default local port = service port if >= 1024 and unused by another active forward in this window, else 0 (feature.md Q1).
