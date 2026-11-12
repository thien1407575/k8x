# cs-15-logs-viewer — UI/UX

Companion to `feature.md` (behaviour B1–B14, exact copy, test index, architect rulings Q1–Q7 in its §9 — not repeated here). Foundation docs are cited, not restated: `docs/vi/design/ui-shell.md` §2.1/§3 (layout, activity model), §5.2 row Logs + §14 (CS-15 pin), §6.3 (keybindings), §7 (state matrix), §9 (untrusted), §10 (a11y); `docs/vi/design/ipc-contract.md` §6.3/§7.2/§15 (commands/Channel/credit). Visual reference: `docs/vi/design/k8x-ui-demo.html` (inspector `t-logs` panel, bottom-zone placement; the demo is a visual draft, not an a11y or pixel spec — ui-shell.md §1). Frozen identifiers/copy come from `design.md` §"LogsView contract" and the committed tests; anything marked **proposed** below is this doc's design decision on the unpinned surface (the stub `LogsView.tsx` header explicitly defers layout/copy to this doc).

## 1. Placement

- Activity `logs` (closed enum, CS-18a) in the **bottom zone** (ui-shell.md §2.1 mockup, §14.1; ruling Q6). Tab title `Logs · pod/<name>` with the CS-18a pinned-context label when it differs from the window context; never stale (ui-shell.md §3, §14.3).
- Click path: connect context → Workloads/pods view (main) → row's **Logs** button (last cell, `Actions` column) → logs tab opens focused in bottom; the pods view stays live in main (feature.md B1). Same pod again → focus existing tab (CS-18a dedupe).
- The `l` key (`resource.logs`, ui-shell.md §6.3) is **not** bound in CS-15; CS-08 will call the same `openLogs(pod)` and the tab still opens in bottom (ruling Q6). No new global keybindings; in-view keys are local to the logs view (ui-shell.md §14.5, §5 below).
- The tab is movable between zones via the CS-18a tab context menu (Move to); the view renders in any zone and the session keeps streaming while hidden (ui-shell.md §14.3; feature.md B14).
- IPC used (ipc-contract.md §15): `resource_pod_containers`, `logs_start` + Channel `LogEvent`, `logs_ack`, `logs_stop`. No other commands/events are introduced.

## 2. Mockup

ASCII wireframes for every state. Region labels are the code components: `TabStrip` (CS-18a, unchanged), `LogsView` toolbar / search bar / `logs-lines` / status row (`ui/src/components/logs/LogsView.tsx` + children), confirm dialog rendered by `App.tsx`. `[x]` = pressed toggle (`aria-pressed="true"`), `[ ]` = unpressed. Timestamps are OFF by default (shown only when `Show timestamps` is pressed — then each line gets a `log-ts` prefix).

### S1 — live, following (main populated state; phase `live`)

```
┌─ zone-bottom · TabStrip (CS-18a) ────────────────────────────────────────────┐
│ [▤ Logs · pod/checkout-api-7d9f8b6c4-x2k9p ✕] [+]                            │
├─ LogsView · toolbar ─────────────────────────────────────────────────────────┤
│ Container [api ▾]  [Previous container]  Tail [500 ▾]  Since [All time ▾]    │
│ [Wrap lines] [Show timestamps] [Follow]                        [Load older]  │
├─ LogsView · search bar ──────────────────────────────────────────────────────┤
│ [Search logs…_______________] [.*] [Previous match] [Next match]             │
├─ logs-lines · role="log" tabIndex=0 data-wrap="false" (virtualized) ─────────┤
│ INFO checkout-api request id=req-1011 path=/api/checkout status=200 dur=23ms │
│ ERROR payment gateway timeout after 3000ms (order=ord-1042)                  │
│ INFO checkout-api request id=req-1013 path=/api/checkout status=200 dur=25ms │
│ INFO checkout-api request id=req-1014 path=/api/checkout status=200 dur=26ms │
│ ▌ (auto-scrolls to the newest line while follow is on)                       │
├─ LogsView · status row ──────────────────────────────────────────────────────┤
│ Showing 40 lines from 2026-11-12T09:00:00.000000000Z                         │
└──────────────────────────────────────────────────────────────────────────────┘
```

With `Show timestamps` pressed, each line is prefixed by its `log-ts` span, e.g. `2026-11-12T09:00:12.000000000Z ERROR payment gateway …` (display-only, no restart — feature.md B9). With `Wrap lines` pressed, `data-wrap="true"` and long lines wrap instead of horizontal scroll. Fixture line 27 demonstrates bidi sanitization: `WARN user-agent=<FFFD>txt.exe slow request path=/api/cart`, where `<FFFD>` is the visible U+FFFD replacement for the stripped U+202E override (mock-data.ts; feature.md B12).

### S2 — loading (containers pending, or `starting` with 0 lines)

```
├─ LogsView · toolbar (visible, controls enabled as data allows) ──────────────┤
│ Container [loading… ▾]  [Previous container]  Tail [500 ▾]  Since [All time ▾]│
├─ logs-lines ─────────────────────────────────────────────────────────────────┤
│ ┌ logs-skeleton ──────────────────────────────────────────────────────────┐  │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │  │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │  │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒  (proposed: 6 shimmer rows)        │  │
│ └─────────────────────────────────────────────────────────────────────────┘  │
├─ status row ─────────────────────────────────────────────────────────────────┤
│ Showing 0 lines                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

`logs-lines` is rendered from mount in every state; `logs-skeleton` lives inside it and shows **only** in these two phases — never for `ended`/`failed`, even at 0 lines (design.md contract; feature.md B13). Proposed: skeleton appears immediately (no ms threshold is pinned in any source) and respects `prefers-reduced-motion` (ui-shell.md §10).

### S3 — empty (stream ended with 0 lines)

```
├─ logs-lines ─────────────────────────────────────────────────────────────────┤
│ (no skeleton — phase is ended)                                               │
├─ logs-ended ─────────────────────────────────────────────────────────────────┤
│ Stream ended                                        [Restart]                │
├─ status row ─────────────────────────────────────────────────────────────────┤
│ Showing 0 lines                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

Exact text `Showing 0 lines`; no call-to-action beyond Restart (the pod simply produced no lines for the chosen options). `Stream stopped` variant is identical with that text (S8).

### S4 — paused, new lines arriving (follow off)

```
├─ LogsView · toolbar ─────────────────────────────────────────────────────────┤
│ … [Follow] unpressed (aria-pressed="false") …                                │
├─ logs-lines (view stays in place; ring keeps appending) ─────────────────────┤
│ INFO checkout-api request id=req-1011 …                                      │
│ ERROR payment gateway timeout after 3000ms …                                 │
│                                                                              │
│              ┌ logs-new-lines (button, proposed: bottom overlay) ┐           │
│              │ 3 new lines                                       │           │
│              └───────────────────────────────────────────────────┘           │
├─ status row ─────────────────────────────────────────────────────────────────┤
│ Showing 43 lines from 2026-11-12T09:00:00.000000000Z                         │
└──────────────────────────────────────────────────────────────────────────────┘
```

Chip shows only while paused with new lines; text `<n> new line(s)`; pressing it turns follow on and scrolls to the end (feature.md B10). Placement as a bottom-centered overlay inside `logs-lines` is **proposed** (only testid/text/behaviour are pinned).

### S5 — search active (literal, hits highlighted)

```
├─ LogsView · search bar ──────────────────────────────────────────────────────┤
│ [timeout____________________] [.*] [Previous match] [Next match]  1/2        │
├─ logs-lines ─────────────────────────────────────────────────────────────────┤
│ GET /a 200                                                                   │
│ gateway <TIMEOUT> after 3s                                        ← <mark>   │
│ GET /b 200                                                                   │
│ retry <timeout> again                                             ← <mark>   │
├─ status row ─────────────────────────────────────────────────────────────────┤
│ Showing 4 lines                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

`<…>` marks `<mark>` hit segments (not colour-only); the example mirrors the spec.md "Step through matches" scenario (case-insensitive literal). Counter `logs-match-count` = `1/2`; `0/0` when nothing matches; absent when the query is empty. Jumping to a match pauses follow (S4 state follows). Regex mode: `[.*]` pressed (`Regular expression`, `aria-pressed`).

### S6 — search error (rejected regex)

```
├─ LogsView · search bar ──────────────────────────────────────────────────────┤
│ [(a+)+$_____________________] [.*] [Previous match] [Next match]             │
│ logs-search-error: <compileSafeRegex message, verbatim>                      │
├─ logs-lines (no highlights, no search runs) ─────────────────────────────────┤
│ …lines unchanged…                                                            │
└──────────────────────────────────────────────────────────────────────────────┘
```

Inline error directly under the search bar (**proposed** position; testid pinned). No filter-only mode exists — search never hides non-matching lines (ruling Q3).

### S7 — failed (start failure or mid-stream break; lines kept when present)

```
├─ logs-error ─────────────────────────────────────────────────────────────────┤
│ Forbidden — missing pods/log in ns "checkout" — ask admin for RBAC           │
│ (k8s: reason + hint · other kinds: message)          [Restart]               │
├─ logs-lines (lines received before the break stay visible) ──────────────────┤
│ INFO checkout-api request id=req-1012 …                                      │
├─ status row ─────────────────────────────────────────────────────────────────┤
│ Showing 1 line from 2026-11-12T09:00:00.000000000Z                           │
└──────────────────────────────────────────────────────────────────────────────┘
```

No skeleton in `failed`. No auto-reconnect: the banner persists until Restart (ruling Q2). Restart re-runs the same options (or retries the container load when that was the failing step — feature.md B13). Mid-stream transport breaks carry reason `log stream interrupted: …`.

### S8 — ended (eof / stopped) with lines

```
├─ logs-ended ─────────────────────────────────────────────────────────────────┤
│ Stream ended   (or: Stream stopped)                  [Restart]               │
├─ logs-lines (buffer kept, scrollable, search still works) ───────────────────┤
│ …received lines…                                                             │
├─ status row ─────────────────────────────────────────────────────────────────┤
│ Showing 50,000 lines from 2026-11-12T09:00:00Z · 1,234 older lines dropped (buffer limit) │
└──────────────────────────────────────────────────────────────────────────────┘
```

The status row example shows the eviction accounting (UXR-6 "never cut silently"); the dropped suffix appears whenever `dropped > 0`, in any phase.

### S9 — close confirm (live tab; rendered by App.tsx over the shell)

```
┌─ confirm-stop-session · role="alertdialog" aria-modal, labelled ─────────────┐
│ Stop log stream?                                                             │
│ Closing this tab stops the log stream for                                    │
│ pod/checkout-api-7d9f8b6c4-x2k9p.                                            │
│                                        [Cancel]        [Stop and close]      │
└──────────────────────────────────────────────────────────────────────────────┘
```

Pinned: testids `confirm-stop-session` / `confirm-stop` / `confirm-cancel`, button texts `Stop and close` / `Cancel`, dialog text contains the pod name, Escape = Cancel (design.md §"App wiring" 4; App.logs.test.tsx). Heading/body wording and initial focus on `Cancel` (safe default) are **proposed**. Ended tabs close without this dialog; Close all keeps live tabs (feature.md B14; ruling Q7 — window-scoped lifetime until W7/Sessions panel).

### S10 — toolbar variant: non-preset tail after Load older

```
│ Container [api ▾]  [Previous container]  Tail [2000 ▾]  Since [All time ▾]   │
│   Tail options: 100 · 500 · 1000 · 5000 · All · 2000 (selected, last)        │
```

After Load older (500 → 2000 → 8000 → 32000 → 50000 cap), exactly one extra option `value=String(n)` labelled `n` is appended and selected; it disappears when a preset is re-selected. Load older is hidden when tail is All (design.md contract; feature.md B9).

### S11 — hidden tab / window context switched (TabStrip variant)

```
┌─ zone-bottom · TabStrip ─────────────────────────────────────────────────────┐
│ window context: kind-k8x-test                                                │
│ [▤ Logs · pod/checkout-api-…-x2k9p · prod-eu-west ✕]   ← tab-context label   │
│   (no tab-stale marker; stream keeps running on the pinned cluster)          │
└──────────────────────────────────────────────────────────────────────────────┘
```

Session-kind tabs are never marked stale on context switch (CS-18a `activity.ts`, frozen); focusing the tab again shows the same buffer, no restart (feature.md B14; App.logs.test.tsx A7).

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ui/src/components/PodsTable.tsx` (additive) | `onOpenLogs?: (pod: PodRow) => void`; rows from CS-06 watch | With prop: `Actions` columnheader (visually hidden, still named) + one `Logs` button per row in the last cell; without prop: unchanged CS-06 table (feature.md B1) |
| `ui/src/components/logs/LogsView.tsx` (+ new child files under `components/logs/` if needed) | `{ activity, sessions, loadContainers?, viewportHeight? }`; snapshot via `useSyncExternalStore`; containers via `api.podContainers` → `resource_pod_containers` | Toolbar, search bar, virtualized `logs-lines` (`@tanstack/react-virtual`, `LOGS_VIEWPORT_HEIGHT = 400` jsdom seam), status row, error/ended banners; starts a session on first mount only; unmount never stops (feature.md B2–B13) |
| `ui/src/lib/logs/sessions.ts` | `LogSessions(startLogs, onSessionChange?)`, keyed by `activity.id` | Owns every log session of the window: phases, ring buffers, supersede/stop/dispose; survives view unmount and zone moves (feature.md B3, B14) |
| `ui/src/lib/logs/{ring,text,search}.ts` | pure | Bounded ring + sanitize-once; `formatShowing`/`isAtBottom`; literal/regex search + highlight segments (feature.md B10–B12) |
| `ui/src/lib/api.ts` (additive) | `startLogs(args, onEvent)` → `logs_start` + ONE `Channel<LogEvent>`; acks via `logs_ack`; `stop()` → `logs_stop`; `podContainers(...)` | Only module touching Tauri besides generated `bindings.ts` (DECISIONS #14); mock mode fixtures, no network (feature.md B8) |
| `ui/src/lib/shell/shellStore.ts` (additive) | action `setSession {id, sessionId \| null}` | Records/clears the live session id so `closeRequiresConfirm` (frozen `activity.ts`) reflects stream state; no focus/history/recency effects (feature.md B14) |
| `ui/src/App.tsx` | one `LogSessions` per App; `onSessionChange` → `setSession` | `openLogs(pod)` wiring (bottom zone, dedupe), `renderTabBody` for kind `logs` in any zone, close-confirm dialog (S9), dispose-then-close (feature.md B1, B14) |
| `ui/src/index.css` | design tokens only | New token values only if needed — no hard-coded hex (ui-shell.md §8) |

## 4. States

Wireframes S1–S11 above cover every state; exact copy and the error-kind table live in feature.md §5–§6 (not repeated). Per ui-shell.md §7 matrix:

- **loading** — S2. Skeleton inside `logs-lines`, shown immediately while containers load or `starting` with 0 lines (no delay threshold is pinned; immediate is this doc's proposal). Shape-of-content rows, never a full-screen spinner (ui-shell.md §7 `loading`).
- **empty** — S3. `Showing 0 lines`; ended/failed at 0 lines show their banner instead of a skeleton. No separate "no objects" CTA applies (the pod exists; the options produced no lines) — Restart is the action.
- **populated** — S1. Monospace text rows, line number optional gutter (**proposed**, not pinned); truncation only for >16 KiB physical lines (chunk suffix ` …[truncated]`, feature.md B6); numbers in the status line use en-US grouping (`50,000`); timestamps shown verbatim as apiserver RFC3339 strings when toggled on.
- **error per IpcError kind** — S7. `k8s` → reason + hint (403 shows the missing `pods/log` RBAC hint — spec.md scenario); `auth`/`config`/`notFound`/`invalid` → message; unknown kinds → default branch (ipc-contract.md §3.5). Retry = Restart (same options; container-load failure retries the load). Cap errors name the cap (feature.md B7).
- **disconnected / context switched** — disconnect/reconnect-replace stops the cluster's sessions → S8 `Stream stopped` + Restart (Restart while disconnected → `notFound`, no auto-connect). Window context switch → S11: pinned label, never stale, stream continues. Window reload → sessions stopped silently; the reloaded tab starts fresh (feature.md B14).
- **permission denied** — 403 on start or mid-stream → S7 with reason + RBAC hint; per-view state, not a banner state (ui-shell.md §4.2/§7 `forbidden`).
- **long data** — virtualized rows (`@tanstack/react-virtual`); ring caps 50 000 lines / 16 Mi chars with visible dropped count (S8); search caps 10 000 matches / 100 ranges per line; no pagination (ui-shell.md §5.3).

## 5. Interaction

Mouse: click `Logs` row button → open/focus tab; all toolbar controls are native `<select>`/`<button>`; click the new-lines chip to resume; scroll the line region; native text selection of log lines is allowed (no row-selection model, no context menu inside `logs-lines`; the tab context menu stays CS-18a: Move to / Pin / Close / Close all).

Keyboard (all actions reachable; in-view keys are local — ui-shell.md §14.5; no global bindings added):

| Key | Where | Action | Pinned by |
|---|---|---|---|
| `Tab` | whole view | native focus order: toolbar → search bar → `logs-lines` → status row (**proposed** order) | native elements |
| `/` | focus in `logs-lines` | focus the search box | LogsView.test.tsx V14 |
| `Enter` / `Shift+Enter` | search input | next / previous match (wrap); pauses follow | V11 |
| `Esc` | search input | clear query (highlights + counter removed) | V12 |
| `End` | `logs-lines` | scroll to end + follow on | design.md contract; EVD-cs-15-2 (no jsdom test) |
| scroll up | `logs-lines` | auto-pause follow beyond 4 px slack (`AT_BOTTOM_SLACK_PX`); scroll back to bottom re-enables | design.md; text.test.ts T12; EVD-cs-15-2 |
| `Escape` | confirm dialog (S9) | Cancel — tab and stream stay | App.logs.test.tsx A4 |

Tab close uses the frozen CS-18a `Close <title>` button / tab actions menu; live tabs route through S9 (feature.md B14). The `l` key on a selected pods row arrives with CS-08 and calls the same `openLogs(pod)` (ruling Q6). Command-registry registration of the in-view keys happens in CS-16 (ui-shell.md §14.5).

## 6. Accessibility

- Pinned roles/labels (design.md contract; tests): `logs-lines` `role="log"` + `tabIndex=0` + `data-wrap`; `<select aria-label="Container" | "Tail lines" | "Since">`; buttons `aria-label="Previous container" | "Wrap lines" | "Show timestamps" | "Regular expression" | "Previous match" | "Next match"` with `aria-pressed` where toggle; `<input type="search" aria-label="Search logs">`; row buttons `aria-label="Logs for <pod>"`; `Actions` columnheader present but visually hidden; confirm `role="alertdialog"` + `aria-modal` + label.
- **Proposed** (unpinned): follow button visible text + `aria-label` `Follow`; regex toggle glyph `.*` with the pinned aria-label; match-step buttons may use glyph + title alongside the pinned aria-labels; confirm dialog heading/body per S9 with initial focus on Cancel and focus returned to the tab strip on close.
- Status is never colour-only (ui-shell.md §10, D3): phases are announced by text banners (`Stream ended/stopped`, error reason+hint), hits use `<mark>` (semantic, not just colour), the new-lines chip is text. `role="log"` gives a polite live region; with virtualization only rendered rows exist in the DOM — screen-reader users also have the always-present `Showing N lines …` accounting (feature.md B10).
- Disabled `Previous container` carries a `title` explaining why (never restarted) — disabled-with-reason, not hidden (ui-shell.md §5.3, D6).
- Focus ring via design tokens; all colours from `ui/src/index.css` tokens (no hex in components) so light + dark themes both meet contrast (ui-shell.md §8); skeleton shimmer respects `prefers-reduced-motion` (ui-shell.md §10).

## 7. Untrusted content rendering

Per ui-shell.md §9 and feature.md §7/B12 (details not repeated): log text is sanitized once in the ring (`sanitizeLogText`: ANSI/OSC stripped, `\r` dropped, C0/C1/bidi → U+FFFD) and rendered exclusively as React text children with `<mark>` hit segments — never `innerHTML`/`dangerouslySetInnerHTML`, no remote images. Timestamps come from `split_timestamp`'s restricted charset (`[0-9TZ:.+-]`), container names are DNS-1123-filtered, error hints are sanitized by the CS-04 mapping (no apiserver bodies), and pod env/image/Secret values are never fetched by this feature. Log content is data, never instructions (docs/agent/00-rules.md); it is never written to application logs.

## 8. Test & evidence mapping

Full per-test index: feature.md §3.1. State → acceptance tests (file keys as in feature.md; describe-level) → evidence:

| State (wireframe) | UI acceptance tests | Evidence (design.md §"Evidence plan") |
|---|---|---|
| S1 live | V "start & render" (V2, V3), A1 | EVD-cs-15-1 (toolbar, `Showing N lines from T`, timestamps on, search highlight + `i/n`) |
| S2 loading | V2 (skeleton assertion), V18 | EVD-cs-15-1 |
| S3 empty / S8 ended | V17, A5 | EVD-cs-15-3 (ended tab closes directly) |
| S4 paused | V10; scroll/`End` behaviour: no jsdom test | EVD-cs-15-2 (video: follow → scroll-up pause → `N new lines` → resume) |
| S5 search / S6 regex error | V11–V14, Q suite | EVD-cs-15-1 |
| S7 failed | V15, V16, V18 | EVD-cs-15-2 (container switch, previous on restarted container) |
| S9 confirm | A3, A4 | EVD-cs-15-3 (confirm screenshot) |
| S10 non-preset tail | V9 | EVD-cs-15-1 |
| S11 hidden/context-switch | V4, A7, H suite | EVD-cs-15-4 (reload cleanup, tracing ids/counters) |
| backpressure / caps (not a visual state) | C/R/U suites (Rust/adapter) | EVD-cs-15-4 (`just check`, `just ui-check`, `BASE_REF=d6e4169 just guard`, `just it log_stream`; RSS before/after 2 min follow of a ~1000 lines/s pod while UI paused) |

Evidence capture: fixture/kind cluster only, masked per design.md; EVD-cs-15-1 should be captured in **both themes** (light + dark) per the ui-ux template — the design evidence plan pins content, theme coverage is this doc's addition. Screenshots/video land in `openspec/changes/cs-15-logs-viewer/evidence/` (tasks.md step 12).

## 9. Out of scope / open questions

- Out of scope (UI): see feature.md §8 — no ANSI colour rendering (Q4), no filter-only toggle (Q3), no auto-reconnect UI (Q2), no multi-pod logs (Q5), no `l` binding (CS-08, Q6), no Sessions panel/detach (W7/CS-10, Q7), no settings persistence for logs options (CS-07), no demo v0.4 changes here (owner: Claude, ui-shell.md §13.8).
- Open questions: **none remaining** — architect rulings Q1–Q7 are recorded verbatim in feature.md §9.1; the tasks.md test-count discrepancy (feature.md §9.2) is a planner correction, not a UI decision.
- Proposed (unpinned) decisions for the reviewer, all collected here: toolbar/search-bar arrangement and Load older placement (§2 S1); skeleton shown immediately, 6 shimmer rows (S2); new-lines chip as bottom overlay (S4); search error directly under the search bar (S6); confirm heading/body copy + initial focus on Cancel (S9); follow button label `Follow`, regex glyph `.*` (§6); optional line-number gutter (§4); EVD-1 in both themes (§8). None of these changes a pinned testid, label, copy or behaviour.
