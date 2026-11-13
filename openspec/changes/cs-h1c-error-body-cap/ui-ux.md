# cs-h1c-error-body-cap — UI/UX

Scope of this document: **H1c-4 only** — `InspectorEvents` under React `StrictMode` (design.md §8, L3). **No visual change**: same placement, props, testids, copy, markup and keybindings as CS-08b-1/CS-H1. The fix makes the first load **always settle** (today it sticks on "Loading events…" forever under StrictMode and swallows every Refresh) while the **Refresh coalescing contract stays exactly as frozen** (at most one events request in flight; repeated Refreshes while pending ⇒ one follow-up). H1c-1..H1c-3 are Rust-only: they change string *content* (error reasons, sanitized text) that the existing frames render unchanged — see `feature.md` B1–B22.

Shell rules cited, not redefined: ui-shell.md §3 (activity model), §5.2 ("Inspector (Describe + Events)"), §6.3 (keybindings), §7 (state matrix), §9 (untrusted content), §10 (a11y), §19 (CS-08b-1 Events section). IPC: ipc-contract.md §19 (`resource_events`), §20.6 (in-flight cap), §20.7 (capped error read — content only). Visual reference: `docs/vi/design/k8x-ui-demo.html` (inspector pane, Events tab) — a draft visual direction, **not** a pixel spec and not an a11y reference (ui-shell.md §1); where it conflicts, ui-shell.md + DECISIONS win.

## 1. Placement

No new activity, view, panel, or control. The Events section lives **inside** the pod Inspector activity (`kind: "inspector"`, default zone **right** — ui-shell.md §5.2/§19), below the describe content:

- How the user gets there (unchanged): select a pod row → `Enter` (`resource.openInspector`) or `d` (`resource.describe`) (ui-shell.md §6.3/§16); the Inspector tab opens in the right sidebar, title `Inspector · pod/<name>`; reopening focuses the existing tab (dedupe, ui-shell.md §3).
- `InspectorEvents` mounts only **after the first describe snapshot is shown** — no events call while the describe is pending/failed or for an unsupported target (CS-08b-1 frozen contract, `InspectorEvents.tsx` header).
- The Inspector **Refresh** button (`inspector-refresh`, `InspectorView.tsx`) reloads **describe AND events** (bumps `reloadToken`); it is disabled only while the *describe* loads, never because of events (CS-H1 §5 frozen).

## 2. Mockup

ASCII wireframes for **every state** (regions labelled with the code component/testid names). The frame is identical in production and under StrictMode — the fix changes *when the loading state ends*, not how anything looks. Main state = populated (S2):

```
┌ RIGHT SIDEBAR (aux) ───────────────────────────────┐
│ 📌 Inspector · pod/checkout-api-7d9f8b6c4-x2k9p    │
│ ┌ InspectorView ─────────────────────────────────┐ │
│ │ checkout-api-7d9f8b6c4-x2k9p   [⟳ Refresh]     │ │  ← inspector-refresh
│ │ checkout                                       │ │     (disabled only while
│ │ Fetched 11:02:10 · source: kube API            │ │      DESCRIBE loads — CS-08a)
│ │ Status  Running   QoS  Burstable   Node  …     │ │
│ │ … describe summary / containers (unchanged) …  │ │
│ │ ┌ InspectorEvents ───────────────────────────┐ │ │
│ │ │ Events (3 · 1 warning)                     │ │ │  ← eventsHeading(data)
│ │ │ ┌────────────────────────────────────────┐ │ │ │
│ │ │ │ ⚠ Warning  BackOff  2m (x12 over 1h)   │ │ │ │  ← inspector-event-0
│ │ │ │   from kubelet, worker-2               │ │ │ │     (ul inspector-events-list,
│ │ │ │   Back-off restarting failed container │ │ │ │      wire order, newest first)
│ │ │ ├────────────────────────────────────────┤ │ │ │
│ │ │ │ Normal  Pulling  3m  from kubelet, …   │ │ │ │  ← inspector-event-1
│ │ │ │   pulling image "registry/shop:1.2"    │ │ │ │
│ │ │ ├────────────────────────────────────────┤ │ │ │
│ │ │ │ Normal  Scheduled  5m  from scheduler  │ │ │ │  ← inspector-event-2
│ │ │ │   Successfully assigned checkout/…     │ │ │ │
│ │ │ └────────────────────────────────────────┘ │ │ │
│ │ └────────────────────────────────────────────┘ │ │
│ └────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────┘
```

State variants (same placement; only the `InspectorEvents` body changes):

```
S1 — first events load pending (describe already shown)
│ ┌ InspectorEvents ─────────────────────────────┐
│ │ Events                                       │  ← heading "Events" until loaded
│ │ Loading events…                              │  ← inspector-events-loading, role=status
│ └──────────────────────────────────────────────┘
Under StrictMode this state ALWAYS settles to S2/S3/S4 (the H1c-4 fix);
today it never ends. At most 2 loadEvents calls for the double mount.

S3 — empty (load settled, 0 events)
│ ┌ InspectorEvents ─────────────────────────────┐
│ │ Events                                       │
│ │ No events found — Kubernetes keeps events    │  ← inspector-events-empty
│ │ for about 1 hour by default.                 │
│ └──────────────────────────────────────────────┘

S4 — error (load settled with an IpcError; describe stays visible above)
│ ┌ InspectorEvents ─────────────────────────────┐
│ │ Events                                       │
│ │ ┌──────────────────────────────────────────┐ │
│ │ │ ⚠ http 403 — check RBAC: your user needs │ │  ← inspector-events-error, role=alert
│ │ │ list on events in namespace `checkout` … │ │     k8s: "reason — hint" (errorText)
│ │ │                              [ Retry ]   │ │  ← inspector-events-retry (events only)
│ │ └──────────────────────────────────────────┘ │
│ └──────────────────────────────────────────────┘

S5 — populated + truncated (data.truncated = true)
│ │ Events (100 · 4 warnings)                    │
│ │ … 100 rows as S2 …                           │
│ │ Showing 100 events — more exist; the list    │  ← inspector-events-truncated, role=status
│ │ may be incomplete.                           │

S6 — reload in flight (Refresh after settle, or the coalesced follow-up)
│ │ Events (3 · 1 warning)                       │  ← previous list STAYS visible;
│ │ … previous rows unchanged …                  │     NO loading line on reload
│ └──────────────────────────────────────────────┘     (only the FIRST load shows S1)
```

StrictMode timeline (dev only — no visual difference, shown for review):

```
mount ─ effect: load(req1) ─ cleanup: supersede req1 + RELEASE in-flight lock
      ─ effect re-run: load(req2) ─ req2 resolves ─ S1 → S2/S3/S4   (≤ 2 calls)
Refresh while pending ─ no new call ─ pending settles ─ exactly 1 follow-up ─ S6 → S2
Refresh after settled ─ 1 immediate call ─ S6 → S2
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `InspectorEvents` (`ui/src/components/inspector/InspectorEvents.tsx`) — **the only file H1c-4 may edit** | props `clusterId`, `namespace`, `pod`, `loadEvents: LoadEvents`, `reloadToken` (all frozen); `loadEvents` → `commands.resourceEvents(clusterId, namespace, "Pod", pod)` = IPC `resource_events` (ipc-contract.md §19; adapter `ui/src/lib/api.ts::podEvents`, fixture mode `MOCK_POD_EVENTS`) | Fix the in-flight bookkeeping so a StrictMode cleanup cannot leave the section locked "loading" (design.md §8: option (a) reset `inFlightRef`/`pendingReloadRef`/`prevLoadRef` on unmount cleanup, or (b) track the in-flight request id instead of a boolean). Superseded/unmounted results still dropped; coalescing unchanged. Header doc updated. |
| `InspectorView` (`ui/src/components/inspector/InspectorView.tsx`) — **not modified** | provides `errorText`, `inspector-refresh`, mounts `InspectorEvents` after the first describe snapshot | unchanged (tasks.md FORBIDDEN) |
| `ui/src/lib/inspect/events.ts` — not modified | `eventsHeading`, `eventTypeText`, `eventAgeText`, `eventSourceText`, `eventMessageText`, `isWarningEvent` | unchanged copy/formatting |
| `ui/src/lib/api.ts::podEvents` — not modified | real `resource_events` invoke / mock fixtures | unchanged; `IpcError` rejects as-is |

## 4. States (each needs wireframe or exact description)

- **loading** (S1): exact text "Loading events…" (`inspector-events-loading`, `role="status"`), shown immediately on mount — no delay threshold, no spinner/skeleton (frozen CS-08b-1 copy). Only the **first** load shows it. **H1c-4 guarantee:** under `<StrictMode>` it always settles to populated/empty/error; the double mount costs ≤ 2 `loadEvents` calls. → strictmode test 1.
- **empty** (S3): exact text "No events found — Kubernetes keeps events for about 1 hour by default." (`inspector-events-empty`); heading stays "Events"; no call to action (retention is server-side). → frozen `InspectorView.events.test.tsx` "empty list shows the retention hint".
- **populated** (S2): heading `Events (<n>)` / `Events (<n> · <w> warning[s])`; `<ul inspector-events-list>` with one `<li inspector-event-<i>>` per event in wire order (newest first): type (Warning = `⚠` icon `aria-hidden` + text + warn tone — never colour alone, D3), reason, kubectl-style age (`2m (x12 over 1h)`), `from <source>`, message (`break-all`). No sorting controls; ≤ 100 events (wire cap). → frozen content tests.
- **error per IpcError kind** (S4): `inspector-events-error` (`role="alert"`), text = `errorText(err)` — k8s: `reason — hint` (e.g. `http 403 — check RBAC: …`, `request failed — cluster unreachable or request failed — …` after H1c-1/H1c-3; content changes, frame does not); other kinds: `message`; else "Unexpected error". **Retry** (`inspector-events-retry`) reloads **events only**, never the describe; an events error never hides/replaces the describe. → frozen `InspectorView.events.test.tsx` error test.
- **truncated** (S5): `inspector-events-truncated` (`role="status"`): "Showing <n> events — more exist; the list may be incomplete." only when `truncated`. → frozen tests.
- **reload in flight** (S6): previous list stays visible, no loading line; Refresh while pending starts **no** extra call and coalesces into exactly **one** follow-up after settle (ipc-contract.md §20.6, CS-H1 §5 — **unchanged by H1c-4**). → strictmode tests 2–3 + frozen `InspectorEvents.inflight.test.tsx`.
- **disconnected / context switched / permission denied**: unchanged shell behaviour — the inspector is a data kind: on window context switch the tab goes `stale — pinned <ctx> ≠ window <ctx>` (ui-shell.md §3/§7), no re-describe/re-events; a 403 arrives as the S4 error frame (`forbidden` row of ui-shell.md §7: reason + hint, nothing hidden silently). H1c-4 adds no new state here.
- **long data**: bounded at the wire (≤ 100 events; message ≤ 1024 bytes + ` …[truncated]`, reason 128, source 512, fieldPath 253 — ipc-contract.md §19; H1c-2 caps before sanitizing, same output bounds). No virtualization needed; plain `<ul>` as today.

## 5. Interaction

- Mouse: `inspector-refresh` (reloads describe + events), `inspector-events-retry` (events only). Both are real `<button type="button">` — unchanged.
- Keyboard: everything reachable as today — `Enter`/`d` open the inspector from a selected row (ui-shell.md §6.3); `Tab` reaches Refresh and Retry (native buttons, focus ring per token); `r` = `workbench.refresh` applies to `tableFocus` only, not the inspector. **No new command ID or keybinding.**
- Focus order / selection model / context menu: unchanged — the events list is a static read-only `<ul>` (no row selection, no context menu).
- StrictMode is a dev-only double invocation; production behaviour is byte-for-byte the same contract. The fix must not disable StrictMode, skip effects, or weaken the "drop superseded/unmounted results" rule.

## 6. Accessibility

No markup change, so all CS-08b-1 a11y properties hold (ui-shell.md §10): `<section data-testid="inspector-events" aria-label="Events">` + `<h3>` heading; loading `role="status"`; error `role="alert"`; truncated `role="status"`; Warning = icon (`aria-hidden`) + text + warn tone (never colour alone, D3); focus visible via design tokens; colours from `@theme` tokens in both `k8x-dark` and `k8x-light` (no hard-coded hex); text-only status (screen readers get the same words). The H1c-4 fix removes a functional a11y failure: a permanently stuck `role="status"` "Loading events…" that never announces content.

## 7. Untrusted content rendering

Unchanged (ui-shell.md §9): every cluster-sourced string renders as **text nodes only** — no `dangerouslySetInnerHTML`, no raw HTML, no remote images. Event strings arrive already sanitized from Rust (`sanitize_event_text`: control/bidi/zero-width ⇒ U+FFFD, URL userinfo masked, byte caps + ` …[truncated]`; H1c-2 makes this cap-before-sanitize with the bounded scan window — same output contract, ipc-contract.md §20.10). Reason/error text goes through `displayText`/`errorText`. Secret values never appear in the events payload. H1c-4 touches only request bookkeeping, never rendering.

## 8. Test & evidence mapping

Acceptance (committed `d348c2e`, READ-ONLY — `ui/src/components/inspector/InspectorEvents.strictmode.test.tsx`, all 3 red at `[red]`):

| State / behaviour | Test |
|---|---|
| S1 always settles → S2 (≤ 2 calls, no stuck loading) | "the first load is shown (no stuck 'Loading events…')" |
| S6 → reload after settle (+1 call) | "Refresh after the load settled reloads immediately" |
| S6 coalescing (Refresh ×3 pending ⇒ 0 extra; settle ⇒ exactly 1 follow-up, result shown) | "the in-flight cap still holds: Refresh while pending coalesces into one follow-up" |

Frozen suites that must stay green without modification (tasks.md step 10 runs the whole inspector folder): `InspectorEvents.inflight.test.tsx` (2), `InspectorView.events.test.tsx` (12), `InspectorView.test.tsx`.

Evidence (design.md §Evidence plan): **EVD-cs-h1c-3** — Inspector screenshots (mock mode, dev server with StrictMode) showing the events list **after open** and **after Refresh**, light + dark; capture S2/S3/S4/S5 variants where the fixture allows, else record "manual check needed" + the CS-08b-style procedure. The transient S1 may be captured with a deferred fixture loader. Whole-change gates: **EVD-cs-h1c-2** (`just check`, `just ui-check`, `just guard` — expected findings only: test-file `unsafe` + re-enabled ignores ⇒ `integrity-ack`), **EVD-cs-h1c-4** (kind integration of the four capped paths).

## 9. Out of scope / open questions

- No visual redesign, no new/changed copy, testid, prop, control, or keybinding; no `InspectorView.tsx` edit; no `App.tsx`/shellStore change; no wire-shape change (`bindings.ts` frozen).
- No change to the coalescing/in-flight contract itself (CS-H1 §5) — H1c-4 only makes it survive StrictMode; no live events/watch (CS-13a), no volumes/probes (CS-08b-2).
- The choice between fix option (a) and (b) (design.md §8) is the implementer's — both satisfy the frozen tests; this is explicitly allowed, not an open question.
- Open questions: **none**.
