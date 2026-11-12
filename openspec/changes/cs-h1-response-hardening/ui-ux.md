# cs-h1-response-hardening — UI/UX

Scope of this document: **H1b UI-visible behaviour only** — (1) U+FFFD rendering of invisible/smuggling characters in untrusted text (`ui/src/lib/logs/text.ts::sanitizeLogText`, consumed by the logs viewer and the Inspector), and (2) events Refresh coalescing in `InspectorEvents` (at most one in-flight request). **No new controls, no layout change, no new keybindings, no wire-shape change** (proposal.md §What Changes; design.md gate note; review ruling). H1a is Rust-only (error reasons, decode caps, docs) — it changes string *content* that existing frames render unchanged; see feature.md B1–B17.

Shell rules cited, not redefined (ui-shell.md §13 constraint): activity model §3, table/filter §5.3, keybindings §6.3, state matrix §7, untrusted content §9, logs viewer §14. IPC payloads: ipc-contract.md §17 (metrics), §19 (`resource_events`), §20 (CS-H1 content rules). Visual reference: `docs/vi/design/k8x-ui-demo.html` — a draft visual direction, **not** a pixel spec and not an a11y reference (ui-shell.md §1); where it conflicts, ui-shell.md + DECISIONS win.

## 1. Placement

No new activity, view, or panel. Three existing surfaces are touched:

| Surface | Shell placement | How the user gets there (unchanged) |
|---|---|---|
| Logs viewer text | activity `kind: "logs"`, zone **bottom** (ui-shell.md §5.2, §14.1) | row "Logs" button / `l` (`resource.logs`, ui-shell.md §6.3); tab `Logs · pod/<name>` |
| Pod Inspector — Events section + describe text | activity `kind: "inspector"`, default zone **right** (ui-shell.md §5.2 "Inspector (Describe + Events)") | `Enter` (`resource.openInspector`) / `d` (`resource.describe`) on a selected row; Inspector tab in the right sidebar |
| Metrics usage cells + polling | pods table CPU/MEM columns + Inspector usage (CS-17, ui-shell.md §5.2/§5.3) | existing table/Inspector; `RefreshGate` is internal pacing — **no visible change** (B25 only fixes a non-finite constructor floor; no production caller passes one today) |

`InspectorEvents` mounts inside the describe content — only after the first describe snapshot is shown (no events call while describe is pending/failed or for an unsupported target; `InspectorEvents.tsx` header contract, CS-08b-1 frozen).

## 2. Mockup

ASCII wireframes for every state (regions labelled with the code component names). `<FFFD>` below is ASCII notation for the literal U+FFFD replacement glyph (one visible character per neutralized code point; notation per cs-08b-inspector-events/ui-ux.md). Main frame = right-sidebar Inspector, populated, with a hostile event message (state S3 — the H1b visible change):

```
┌ RIGHT SIDEBAR (aux) ───────────────────────────────┐
│ 📌 Inspector · pod/checkout-api-7d9f8b6c4-x2k9p    │
│ ┌ InspectorView ─────────────────────────────────┐ │
│ │ checkout-api-7d9f8b6c4-x2k9p   [⟳ Refresh]     │ │  ← inspector-refresh
│ │ checkout                                       │ │     (disabled only while
│ │ Fetched 11:02:10 · source: kube API            │ │      DESCRIBE loads — CS-08a)
│ │ Status  Running   QoS  Burstable   Node  …     │ │
│ │ … summary / containers (unchanged) …           │ │
│ │ ┌ InspectorEvents ───────────────────────────┐ │ │
│ │ │ Events (3 · 1 warning)                     │ │ │  ← eventsHeading(data)
│ │ │ ┌────────────────────────────────────────┐ │ │ │
│ │ │ │ ⚠ Warning  BackOff  2m (x12 over 1h)   │ │ │ │  ← inspector-event-0
│ │ │ │   from kubelet, worker-2               │ │ │ │
│ │ │ │   Back-off restarting failed container │ │ │ │
│ │ │ ├────────────────────────────────────────┤ │ │ │
│ │ │ │ Normal  Pulling  3m  from kubelet, …   │ │ │ │  ← inspector-event-1
│ │ │ │  pulling image "registry/shop:1.2"     │ │ │ │     raw message contained
│ │ │ │  <FFFD><FFFD><FFFD>                    │ │ │ │     U+200B + tag run "hi"
│ │ │ │                                        │ │ │ │     → each char now <FFFD>
│ │ │ ├────────────────────────────────────────┤ │ │ │
│ │ │ │ Normal  Scheduled  5m  from scheduler  │ │ │ │  ← inspector-event-2
│ │ │ │   Successfully assigned checkout/…     │ │ │ │
│ │ │ └────────────────────────────────────────┘ │ │ │
│ │ └────────────────────────────────────────────┘ │ │
│ └────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────┘
```

State variants (same placement; only the `InspectorEvents` body or the labelled region changes):

```
S1 — first events load pending (describe already shown)
│ ┌ InspectorEvents ─────────────────────────────┐
│ │ Events                                       │  ← heading "Events" until loaded
│ │ Loading events…                              │  ← inspector-events-loading, role=status
│ └──────────────────────────────────────────────┘
(No skeleton/spinner for events reloads — on reload the previous list stays visible.)

S2 — populated, clean data: identical to the main frame without the `<FFFD>` glyphs
(all copy/spacing frozen CS-08b-1; nothing in this state changes visually).

S4 — Refresh coalescing (NO new indicator — decided: keep the CS-08a button)
 S4a: click Refresh while events load #1 is pending; describe reloads now:
│ │ checkout-api-…                [⟳ Refreshing…] │  ← button disabled (describe loading)
│ │ Events (3 · 1 warning)                        │
│ │ … previous events list stays visible …        │  ← NO events spinner, NO queue badge
 S4b: describe settled, events load #1 STILL pending; user clicked 5× total:
│ │ checkout-api-…                    [⟳ Refresh] │  ← button enabled again (CS-08a)
│ │ Events (3 · 1 warning)                        │
│ │ … same list, unchanged …                      │  ← still only 1 events request in flight
 → when load #1 settles: exactly ONE follow-up load runs (5 clicks coalesced);
   its result replaces the list. Visually indistinguishable from a normal reload.

S5 — events error (describe content stays visible above)
│ ┌ InspectorEvents ─────────────────────────────┐
│ │ Events                                       │
│ │ ┌ inspector-events-error (role=alert) ─────┐ │
│ │ │ ⚠ http 403 — check RBAC: your user needs │ │  ← k8s: "reason — hint"
│ │ │   `list` on `events` in namespace        │ │     (reason content now per §20.1:
│ │ │   `checkout` — verify with …             │ │      token | http <code> | static)
│ │ │                              [ Retry ]   │ │  ← inspector-events-retry
│ │ └──────────────────────────────────────────┘ │
│ └──────────────────────────────────────────────┘
(Retry reloads EVENTS only; `load` clears the error so the button disappears.
 Other IpcError kinds: `message`; unknown: "Unexpected error" — frozen copy.)

S6 — empty
│ │ Events                                       │
│ │ No events found — Kubernetes keeps events    │  ← inspector-events-empty
│ │ for about 1 hour by default.                 │

S7 — truncated (list as S2, plus one line below it)
│ │ Showing 100 events — more exist; the list    │  ← inspector-events-truncated,
│ │ may be incomplete.                           │     role=status, warn tone

S8 — logs viewer (BOTTOM panel, Logs tab) — same character policy
┌ BOTTOM PANEL ──────────────────────────────────────────────────────┐
│ [🖥 TERMINAL] [▤ LOGS] [⚠ PROBLEMS]                                │
│ ▤ Logs · pod/checkout-api-…            [search /]  [Follow ✓]      │
│ 11:02:01 pulling image<FFFD> "registry/shop:1.2"                   │ ← raw line had U+200B
│ 11:02:02 user=txt.exe <FFFD> started                               │ ← raw had U+202E (bidi)
│ 11:02:03 family emoji: 👨<FFFD>👩<FFFD>👧 ok                          │ ← raw had ZWJ joins (accepted cost)
│ Showing 3 lines from 11:02:01                                      │
└────────────────────────────────────────────────────────────────────┘
(ANSI sequences still REMOVED, \r still removed, TAB still kept — unchanged CS-15 behaviour.)

S9 — metrics cell, new invalidResponse triggers (copy UNCHANGED)
│ NAME          READY  …  CPU    MEM   │
│ checkout-api  1/1    …  —      —     │  ← usageCell: "—", never 0 (UXR-30 #5)
 tooltip: "invalid metrics response — <static hint>"  (reasonLabel, usage.ts)
 new triggers: sample > 256 containers, or > 300 s in the future (feature.md B7/B11);
 available samples show normalized UTC time in the existing sampleLabel tooltip.
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/inspector/InspectorEvents.tsx` (edit: coalescing only) | props `{clusterId, namespace, pod, loadEvents, reloadToken}`; `loadEvents` → `resource_events(clusterId, namespace, kind="Pod", name)` (ipc-contract.md §19, frozen) | **H1b:** at most one events request in flight; `reloadToken` changes while pending are remembered → exactly one coalesced follow-up after settle. Render states/testids/copy frozen (CS-08b-1). Props, testids, copy unchanged (tasks.md H1b allowed files) |
| `ui/src/components/inspector/InspectorView.tsx` (**must NOT be edited** — tasks.md FORBIDDEN) | `loadDescribe` → `resource_describe_pod`; owns `reloadToken` (`loadTick`) | Refresh button `inspector-refresh`, disabled only while describe loads (CS-08a frozen, `InspectorView.test.tsx`); unchanged |
| `ui/src/lib/logs/text.ts` (edit: `isReplacedControl` + scan loop + header doc) | pure, no IPC | **H1b:** shared character policy, UI variant (§7); surrogate pair → exactly one U+FFFD; exports unchanged |
| `ui/src/lib/logs/ring.ts` (unchanged consumer) | log lines from `logs_start` stream (ipc-contract.md §6.3) | sanitizes each appended line once via `sanitizeLogText` |
| `ui/src/lib/inspect/inspect.ts::displayText`, `ui/src/lib/inspect/events.ts` (unchanged consumers) | describe/events DTOs | defence in depth: re-sanitize every displayed string (`null`/`""` → `—`); event formatting helpers frozen |
| `ui/src/lib/metrics/usage.ts` (edit: `RefreshGate` constructor + header doc only) | pure; guards polling of `resource_pod_usage` / `resource_pod_usage_list` (ipc-contract.md §17) | **H1b:** non-finite floor → `USAGE_REFRESH_FLOOR_MS` (15 s). No visual change; formatting/`reasonLabel`/`usageCell` frozen |

## 4. States (each needs wireframe or exact description)

Per ui-shell.md §7 (cited). All frames/copy below are frozen CS-08a/CS-08b-1/CS-15 unless marked **H1b**; wireframes in §2.

- **loading** — describe: skeleton (CS-08a, unchanged). Events: `Loading events…` (`inspector-events-loading`, `role="status"`) **only while the FIRST load is pending**; on reload the previous list stays visible. No ms-threshold or spinner change. **H1b:** while a load is pending, Refresh adds no visual state at all (S4).
- **empty** — exact text: `No events found — Kubernetes keeps events for about 1 hour by default.` (`inspector-events-empty`); heading stays `Events`. No call to action (frozen).
- **populated** — heading `Events (<n>)` / `Events (<n> · <w> warning[s])`; `<ul inspector-events-list>`, one `<li inspector-event-<i>>` per event in wire order (newest first, ≤ 100); row = type (`⚠` icon aria-hidden + `Warning`/`Normal`/`Other` text + warn tone — never colour alone, D3), reason, age `2m (x12 over 1h)` (`eventAgeText`), `from <source>`, message (`break-all`). Rust-side byte caps: reason 128 / message 1024 / source 512 / fieldPath 253 + ` …[truncated]` (ipc-contract.md §19.3). **H1b visible change:** invisible/bidi/tag/VS characters in any of these strings render as `<FFFD>` (U+FFFD); astral smuggled chars render as exactly one `<FFFD>` each; ordinary emoji/CJK/accents unchanged (§7).
- **error per IpcError kind** — `inspector-events-error` (`role="alert"`): `k8s` → `reason — hint`; other kinds → `message`; else `Unexpected error`; **Retry** (`inspector-events-retry`) reloads events only. An events error never hides/replaces describe content. **H1b content rules** flow through the same frame: reason is now a valid token, `http <code>`, `Expired` (410), or static `invalid response` (feature.md B1–B4); not-connected errors show the escaped id (B21/B22). Retry behaviour unchanged.
- **disconnected / context switched / permission denied** — unchanged: activity pins `clusterId` + `namespace` (ui-shell.md §3); no auto-connect on `notFound`; 403 renders as the error state above with the RBAC hint (ui-shell.md §7 `forbidden`). The only content delta is the escaped, ≤64-char cluster id in "not connected" messages.
- **long data** — events: ≤ 100 kept of ≤ 500 fetched; when more exist, `Showing <n> events — more exist; the list may be incomplete.` (`inspector-events-truncated`, `role="status"`, warn tone). No virtualization needed at ≤ 100 rows. Logs ring buffer + "Showing N lines / load older" unchanged (ui-shell.md §14). Generic-table virtual scroll belongs to CS-13a-2 (not wired yet — out of scope).
- **metrics-unavailable** (ui-shell.md §7 row) — `—` + reason + fix, never `0`; copy unchanged (`invalid metrics response` for `invalidResponse`); new triggers are Rust-side (> 256 containers, > 300 s future — feature.md B7/B11). `RefreshGate` floor fix (B25) has **no visible state** — automatic polling simply keeps its 15 s floor.

## 5. Interaction

- **Mouse:** `inspector-refresh` button (click) — unchanged target/position; events **Retry** button in the error frame. No new buttons, menus, or toggles.
- **Keyboard:** everything remains reachable as today — Refresh and Retry are native `<button>`s (Tab focus, Enter/Space activate); `Enter`/`d` open the Inspector, `l` opens logs, `r` = `workbench.refresh` when `tableFocus` (ui-shell.md §6.3 — **no binding added or changed**). Focus order unchanged; no new focus trap.
- **Coalescing semantics (H1b, invisible):** while an events load is pending, each Refresh still reloads the **describe** immediately (CS-08a) and bumps `reloadToken`, but `InspectorEvents` starts **no** second `loadEvents`; it remembers the request and runs **exactly one** follow-up when the pending load settles (5 clicks → 1 follow-up; test `InspectorEvents.inflight.test.tsx`). A Refresh after settle reloads immediately (unchanged). The Refresh button is **never disabled because of events** — only while the describe loads (frozen `InspectorView.test.tsx`). Decision per design.md gate note ("có hiển thị gì khi Refresh bị gộp — khuyến nghị: không"): **no queue badge, no spinner, no toast**; the list simply updates once when the coalesced load lands.
- Selection model / context menu: unchanged (ui-shell.md §3/§5.3).

## 6. Accessibility

Unchanged from the frozen CS-08a/CS-08b-1/CS-15 implementation (no new a11y surface):

- `<section data-testid="inspector-events" aria-label="Events">` + `<h3>` heading; loading and truncated lines `role="status"`; error frame `role="alert"`; Retry is a real button.
- Warning = `⚠` icon (aria-hidden) + text + warn tone — never colour alone (D3; ui-shell.md §10).
- **H1b:** U+FFFD is a visible, inert glyph — screen readers encounter the replacement character instead of an invisible code point; hidden smuggled text can no longer be read aloud invisibly nor copied unseen. No colour, contrast, motion, or focus change; design tokens only (ui-shell.md §8/§10). Light + dark themes render `<FFFD>` identically (it is text, token-coloured like its neighbours).

## 7. Untrusted content rendering

Cluster/log strings are DATA (ui-shell.md §9; docs/agent/00-rules.md). Text nodes only — `dangerouslySetInnerHTML` forbidden (ESLint-enforced). Defence in depth: Rust sanitizes first (`sanitize_event_text`/`sanitize_text`, feature.md B18/B19), the UI re-sanitizes every displayed string via `displayText` → `sanitizeLogText` (`inspect.ts` header; `events.ts` header).

**H1b UI character policy** (`text.ts`, same set as Rust `sanitize.rs` with the UI line-break convention — design.md §3, accepted deviation; frozen by `text.invisible.test.ts`):

| Input | Output |
|---|---|
| ANSI CSI/OSC/2-byte escapes, 8-bit CSI | removed (unchanged CS-15) |
| `\r` | removed (unchanged); TAB kept (unchanged) |
| C0 (except TAB/CR), DEL, C1, bidi (U+202A–202E, U+2066–2069) | U+FFFD (unchanged) |
| **New:** U+00AD, U+034F, U+061C, U+115F, U+1160, U+180E, U+200B–200D, U+200E/200F, U+2060–2064, U+206A–206F, U+3164, U+FEFF, U+FFA0 | U+FFFD |
| **New:** variation selectors U+FE00–FE0F and supplement U+E0100–E01EF; tag chars U+E0000–E007F | U+FFFD — astral ones arrive as a surrogate **pair** → exactly **one** U+FFFD, never a lone surrogate |
| U+2028 / U+2029 (line/paragraph separator) | U+FFFD (UI turns line breaks into U+FFFD — Rust uses space; each side self-consistent) |
| Ordinary astral emoji (🚀 😀), CJK, accents, neighbours (U+2027, U+202F, U+2070, U+FE10, U+E0080, U+E01F0) | kept verbatim |
| Lone surrogate already in the input | untouched (unchanged behaviour — the sanitizer never creates one) |

Accepted UX cost (design.md §3): VS16 emoji (❤️ → ❤<FFFD>), ZWJ sequences (👨‍👩‍👧 → 👨<FFFD>👩<FFFD>👧), ZWNJ in Persian/Indic text show U+FFFD; display safety wins. Possible future emoji allowlist = out of scope. Secret masking unchanged (ui-shell.md §9.4, Zone A helpers untouched); URL userinfo in events stays masked Rust-side (ipc-contract.md §19.3). No remote images; CSP unchanged (ui-shell.md §9.2).

## 8. Test & evidence mapping

| State / behaviour | Acceptance tests (vitest / Testing Library) |
|---|---|
| S1 loading, S2 populated, S5 error+Retry, S6 empty, S7 truncated (frames frozen) | `ui/src/components/inspector/InspectorView.events.test.tsx` (CS-08b-1, unchanged); `InspectorEvents.inflight.test.tsx` finds `inspector-events-loading` / `inspector-events-list` |
| S3/S8 U+FFFD rendering (logs + Inspector text) | `ui/src/lib/logs/text.invisible.test.ts` — 29 BMP "replaces U+XXXX with U+FFFD", 7 astral "replaces the surrogate pair … exactly one U+FFFD", "neutralizes an ASCII-smuggling tag run character by character" (37 red) + "keeps emoji, CJK, accents and neighbouring code points", "does not touch a lone surrogate it did not create" (2 regression); frozen `text.test.ts`, `events.test.ts` stay green |
| S4 coalescing | `InspectorEvents.inflight.test.tsx` — "Refresh while the first events load is pending starts no second call; one follow-up after it settles" (red); "a Refresh after the load settled reloads immediately (unchanged)" (regression); frozen `InspectorView.test.tsx` (Refresh disabled only while describe loads) |
| S9 metrics pacing (no visual delta) | `ui/src/lib/metrics/usage.hardening.test.ts` — NaN / Infinity (red), -Infinity (regression); frozen `usage.test.ts` stays green |
| Rust-side content feeding these frames | `crates/k8x-kube/tests/response_hardening.rs`, `crates/k8x-core/tests/echo.rs` (feature.md §3) |

Evidence IDs (tasks.md step 16; `docs/agent/04-evidence.md` — IDs `EVD-<change-id>-<n>`, files `openspec/changes/cs-h1-response-hardening/evidence/EVD-cs-h1-*.txt`, binaries never committed):

- **EVD-cs-h1-1** — real gate logs, both steps: `just check`, `just ui-check`, `BASE_REF=ai/cc/p1-integration just guard`, nextest filters, vitest, `just kind-up && just it …` (tasks.md steps 8/14; shows the 4 `error_body_cap.rs` tests still ignored).
- **EVD-cs-h1-2** — screenshot, real desktop app, **dark + light**: pod Inspector Events section with a mock event whose message contains tag characters / ZWJ → visible U+FFFD (S3), Refresh coalescing exercised (S4). If the sandbox has no GUI capture tooling: `STATUS: MANUAL CHECK NEEDED` + capture script, same precedent as `EVD-cs-08b-1-1.txt` (tasks.md step 16 explicitly allows this).
- **EVD-cs-h1-3** — screenshot, **dark + light**: logs viewer line with invisible/bidi characters rendered as U+FFFD (S8), same capture procedure as EVD-cs-h1-2.
- **EVD-cs-h1-4** — review/grep checklist for surfaces without test targets: `k8x-app` echo call sites (`git grep "is not connected"` → doc comments only), logs 401/403 branch, discovery throttle wiring, 6B comment fixes (tasks.md step 7 grep), no-`Value` DoD grep, no new dependencies, `bindings.ts` no-drift.

## 9. Out of scope / open questions

- No new controls, indicators, badges, toasts, or layout/keybinding/theme changes — coalescing is deliberately invisible (design.md gate note; frozen `InspectorView.test.tsx`).
- No edit to `InspectorView.tsx` (tasks.md FORBIDDEN); no disabling Refresh because of events.
- No new IPC commands/fields, no `bindings.ts` change; no settings.
- Emoji allowlist (VS16/ZWJ) follow-up; CS-17 Step B / CS-13a-2 UI callers; variant 6A (pending maintainer — feature.md B27, no UI impact).
- Open questions: **none blocking.** Q1–Q5 ruled by the architect (feature.md §9); the only pending item (6A dependency) is deferred and outside this document's scope.
