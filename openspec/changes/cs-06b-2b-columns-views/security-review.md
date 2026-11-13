# cs-06b-2b-columns-views — Security review (security-reviewer subagent, 2026-11-14)

Scope: `git diff 2adb22f...HEAD`. 32 files changed: zoneA=0, zoneB=0. No change to Rust, IPC, bindings or dependencies.

**SECURITY VERDICT: APPROVE.** No Critical, High or Medium findings.

## Verified as closed

**cs-06b-2a MEDIUM Q9 (memory):**
- `partLoad` (committed + staged rows) counts toward the 50 000 merged cap.
- The 2000 threshold uses the projected size.
- After a merged tooLarge, parts collapse to count-only placeholders (`subscriptionId: null`), so late or replayed batches are dropped.
- The watches are closed through `trackClose`.

**cs-06b-2a LOW (closes):**
- `closingRef` tracks closes from unmount, stopWatch and tooLarge.
- The next run awaits every pending close before it opens a watch. No orphan subscriptions.

**Route, history and deep link:**
- Only canonical `toRouteQuery` output is stored (≤ 8192 characters, otherwise "").
- On restore or reconnect the route is decoded again through the codec, with `allowLarge: false`. An agent route therefore cannot trigger "Load anyway" or switch the cluster or context, because the cluster always comes from the window pin (#34).
- The namespace (ns) value is validated as DNS-1123 and capped at 6.
- `sl` accepts only `1`.
- The `q` guard rejects label flags.

**Sort:**
- Path allow-list, no regex; `toKubectl` refuses a descending sort.
- The sort indicator is CSS-only; `aria-sort` is set.

**Hygiene:** no console calls, no `dangerouslySetInnerHTML`, no storage. Raw filter text is never stored.

## LOW follow-ups (tracked in cs-06b-2c; L2 and L4 must land before CS-20 exposes the registry to agents)

- **L1:** batches buffered while a subset run is still opening (`App.tsx:859`, `multiPendingRef`) are not counted against the merged cap until replay.
  - Fix: sum the buffered rows and collapse early.
- **L2:** percent-encoded C0/C1 control characters and bidi characters pass `PALETTE_TEXT_PATTERN` on `view.showWorkloads.args.route` and decode into filter values.
  - Fix: after decoding in `routeToFilter`, reject code units ≤0x1f, 0x7f–0x9f, U+202A–202E and U+2066–2069; return a fixed message; add a test.
- **L3:** some parser errors (`parse.ts:243`, `:510`) echo decoded values back to the agent.
  - Fix: covered by L2, or map to a generic "invalid route: <param>".
- **L4:** `showWorkloads` returns `ok: true` even when the canonical route is longer than 8192 characters, and `setRoute` then silently does nothing.
  - Fix: return `ok: false` or store "".

**Info:**
- The `closingRef` wait has no timeout: a hung `unwatch` blocks later runs (self-DoS only).
- Use `Object.hasOwn` for `HEADER_SORT_COLUMN`.
- Missing tests: close on unmount; an agent route with more than 6 namespaces; a route with control characters.
- CS-07 must review the persisted `Activity.route`.
