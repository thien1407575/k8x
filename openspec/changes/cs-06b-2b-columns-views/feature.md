# cs-06b-2b-columns-views — Feature description

- Surfaces: UI only (pods view: filter bar + pods table, command registry, shell store). No CLI command. **No new IPC command, event or payload field, no Rust, no dependency; `bindings.ts` unchanged** (design.md header, §Impact).
- Depends on: CS-06b-2a (`liveMulti.ts`, `namespaces` scope, `labelColumns`/`showLabels`; merged on `ai/cc/p1-integration` @ `ace44f4`), CS-06b-1 (filter grammar, route codec, Copy as kubectl), CS-18a (shell store, tab history), CS-16a/b (command registry).
- Source of truth: `proposal.md`, `design.md` (rulings D1-D6, deviations 1-6, frozen interfaces), `tasks.md`, `specs/filter-sort-route/spec.md`; frozen stub headers (`ui/src/lib/liveMulti.ts`, `ui/src/lib/filter/{sort,route,parse,kubectl}.ts`, `ui/src/lib/shell/{shellStore,activity}.ts`, `ui/src/lib/commands/registry.ts`, `ui/src/components/PodsTable.tsx`); `docs/vi/design/ui-shell.md` §25; `openspec/changes/cs-06b-2a-ns-subset-labels/security-review.md` (follow-ups MEDIUM, LOW, INFO); DECISIONS #28 (design gate), #32 (GUI evidence deferred until the first demo), #34 (agent never changes cluster), #36 (UI quality, no glyph icons). Acceptance tests (READ-ONLY, committed in `126998e` `[red]`), 52 new UI tests + 1 superseded:
  - U1 = `ui/src/lib/filter/sort.desc.test.ts` (9 tests)
  - U2 = `ui/src/lib/filter/route.labels.test.ts` (7 tests)
  - U3 = `ui/src/lib/liveMulti.cap.test.ts` (10 tests)
  - U4 = `ui/src/lib/shell/shellStore.route.test.ts` (7 tests)
  - U5 = `ui/src/lib/commands/registry.route.test.ts` (2 tests)
  - U6 = `ui/src/components/PodsTable.sort.test.tsx` (4 tests)
  - U7 = `ui/src/App.sort.test.tsx` (4 tests)
  - U8 = `ui/src/App.route.test.tsx` (6 tests)
  - U9 = `ui/src/App.subset.close.test.tsx` (3 tests)
  - S1 (superseded, edited by the planner in `[red]`) = `ui/src/lib/filter/route.test.ts` › "empty filter encodes to an empty query; param order is fixed" (`ROUTE_PARAMS` gains `"L", "sl"` before `"q"`).

## 1. Goal

After 2a, a subset (`-n a,b`) can be loaded past the 2000-row gate with unbounded staged memory, closes of old watches are not awaited, a sort exists only as an ascending `--sort-by` typed by hand, and a filter is lost whenever the user leaves a tab. This change lets the operator (a) click a column header to sort ascending, descending or not at all; (b) get a filter back when history returns to its tab, and open "Pods with filter X" through a deep link (`view.showWorkloads {route}`) for the palette and, later, an agent; and it closes the 2a security-review follow-ups (MEDIUM merged memory bound, LOW awaited closes, INFO `q` guard).

## 2. Users & entry points

- Who: cluster operator / developer in the desktop UI; AI agent through the command registry (`agentAllowed: true`, `mutating: false`; CS-20 will route to it; no MCP tool is added here).
- Entry points (all existing surfaces):
  - Pods table header (new): the buttons `Name`, `Namespace`, `Restarts`, `Node`, `IP`, `Age` (test ids `pods-sort-<column>`).
  - Filter bar (existing): new typed/pasted spelling `--sort-by=-<path>` (k8x-only descending).
  - Tab history (existing): Alt+← / Alt+→, tab focus, resume; the tab's filter is restored.
  - Command registry (existing id, new optional arg): `view.showWorkloads {namespace?, route?}`; `when: clusterConnected`; no new command ID, keybinding or palette entry.
  - Route codec (CS-06b-1): new params `L` (= `-L`), `sl` (= `--show-labels`), `sort=-<path>`.
- IPC: none new. A deep link or restored filter flows through the existing serialized `watchPods` path.
- Not in 2b: cs-06b-2c (resize/hide columns UXR-11, autocomplete, named views, titlebar namespace multi-select picker, `labelKeys` allow-list).

## 3. Behaviour

Every acceptance test maps to at least one B-item; every B-item maps to a test or is listed in the "no dedicated test" group. Notation: `Un › describe › it`; `it(...)` names are quoted verbatim from the committed files.

**Sort grammar and header cycle (sort.ts, parse.ts, kubectl.ts)**

- B1. Given `-.metadata.name`, `-{.metadata.creationTimestamp}` or ` -status.podIP ` (surrounding spaces), when `parseSortPath` runs, then the result is the canonical path with `desc: true` (one leading `-` = descending, stripped after the trim and before the CS-06b-1 normalisation). -> U1 › "parseSortPath — descending" › "one leading '-' before any accepted spelling means descending".
- B2. An ascending spec carries **no** `desc` key (absent, never `false`). `-`, `--.metadata.name`, `-{}`, `-.status.phase` and `- .metadata.name` are errors whose message contains `.metadata.creationTimestamp` (the existing "unsupported sort path" list). After stripping the `-` there is **no re-trim**, so `- .metadata.name` is rejected (§9 ruling R9). -> U1 › "parseSortPath — descending" › "ascending specs never carry a desc key; malformed '-' forms are errors".
- B3. `sortRows` descending by `name` is the exact reverse of the ascending code-unit order. -> U1 › "sortRows — descending" › "name: reversed code-unit order".
- B4. Descending by age = newest first; a pod with unknown age (`ageSecs` null) stays last. -> U1 › "sortRows — descending" › "age descending = newest first; unknown age stays last".
- B5. Descending by restarts keeps ties in (namespace, name) **ascending** order; descending by node puts the max node first and a `null` node last. -> U1 › "sortRows — descending" › "restarts descending keeps (namespace, name) ASCENDING for ties; null node last".
- B6. `SORTABLE_COLUMNS` is `["name", "namespace", "restarts", "node", "ip", "age"]` and `sortPathOf(column)` returns the canonical path that maps back to that column. -> U1 › "header sort cycle" › "every sortable column maps back to its canonical path".
- B7. `nextHeaderSort` cycles none -> ascending -> descending -> `undefined` on one column; a click on another column starts ascending on it; ascending results have no `desc` key. -> U1 › "header sort cycle" › "none → asc → desc → none on one column; another column restarts ascending".
- B8. `--sort-by=-.metadata.creationTimestamp nginx` parses to a descending sort; its chip (key `sort`) label is `--sort-by=-.metadata.creationTimestamp`; `--sort-by=.metadata.name` stays ascending. -> U1 › "grammar + Copy as kubectl" › "--sort-by=-<path> parses to a descending sort and its chip keeps the '-'".
- B9. Copy as kubectl with a descending sort returns `ok: false` with a message containing `descending` (kubectl has no descending sort; nothing is copied); the ascending form still emits `--sort-by=.metadata.name`. -> U1 › "grammar + Copy as kubectl" › "Copy as kubectl refuses a descending sort (kubectl has none) and still prints ascending". The full refusal text is not specified by the frozen contract.

**Route codec (route.ts)**

- B10. `ROUTE_PARAMS` is `["ns", "l", "fs", "sort", "o", "L", "sl", "q"]` (L and sl after `o`, before `q`). -> U2 › "route params — labels + descending sort" › "param order puts L and sl after o, before q"; **S1** `route.test.ts` › "empty filter encodes to an empty query; param order is fixed" (the superseded old assertion of the same constant).
- B11. Encode: `-n web -L app,tier --show-labels --sort-by=-.metadata.name -o wide nginx` -> `ns=web&sort=-.metadata.name&o=wide&L=app%2Ctier&sl=1&q=nginx`; `--show-labels` alone -> `sl=1`; `-L app.kubernetes.io/name` -> `L=app.kubernetes.io%2Fname`. -> U2 › "route params — labels + descending sort" › "-L encodes as L (keys joined by ','), --show-labels as sl=1, descending sort as sort=-<path>".
- B12. Round trip: label columns, `--show-labels`, descending sorts (including a full combined filter) decode to an AST equal to the original, and the decoded text parses back to the same AST. -> U2 › "route params — labels + descending sort" › "round-trips label columns, --show-labels and descending sorts".
- B13. Decode of `sl` accepts exactly `1`: `sl=0`, `sl=true`, `sl=`, `sl=1%20` and a duplicate `sl=1&sl=1` are errors containing `sl`; `L=app&L=tier` (duplicate) is an error containing `L`; `L=bad%20key` an error containing `-L`; `L=a,,b` an error containing `empty` (the `-L` checks). -> U2 › "route params — labels + descending sort" › "sl accepts exactly '1'; L goes through the -L checks". The exact `sl` message text is not specified by the frozen contract.
- B14. The `q` guard rejects label display flags smuggled into `q` (`q=-L+app`, `q=--label-columns%3Dapp`, `q=--show-labels`, `q=nginx+--show-labels`); the error contains `q` (the existing text: ``route parameter `q` must contain local filter terms only — no flags or selectors``). -> U2 › "route params — labels + descending sort" › "the q guard rejects label display flags smuggled into q".
- B15. `canonicalFilter(ast)` equals `routeToFilter(toRouteQuery(ast))`: `nginx --sort-by=.metadata.name -L app -l app=web` -> text `-l app=web --sort-by=.metadata.name -L app nginx` (grammar order) with the matching AST; `EMPTY_FILTER` -> `{ ok: true, text: "", ast: EMPTY_FILTER }`. -> U2 › "canonicalFilter" › "is routeToFilter(toRouteQuery(ast)) — canonical text, flags in grammar order".
- B16. A pasted `kubectl get pods -n web --token=SECRET-TOKEN-1 -w --sort-by=.metadata.name` canonicalises to `-n web --sort-by=.metadata.name`; neither the token value nor the word `token` appears in the result. -> U2 › "canonicalFilter" › "drops pasted credential flags and their values (never the raw text)".

**Merged cap and collapse (liveMulti.ts, pure) - security review MEDIUM (D1)**

- B17. `partLoad(live)` = committed rows + open staging rows (0 for an initial state). -> U3 › "partLoad" › "counts committed rows plus the open staging set".
- B18. Rule 3 (memory bound, also after "Load anyway"): staged rows count; with `hardMax: 6` and 3 + 3 staged the status is `syncing` (equal is within); one more staged row -> `{ state: "tooLarge", count: 7, limit: 6 }`, before any `resyncDone`. -> U3 › "merged caps count staged rows (security review Q9)" › "hard cap: staged rows count — even after Load anyway, before any resyncDone".
- B19. On a resubscribe, stale committed rows **and** the new staging both count for the memory bound (3 + 2 stale, 3 staged, `hardMax: 7` -> count 8, limit 7). -> U3 › "merged caps count staged rows (security review Q9)" › "hard cap: stale committed rows + new staging of a resubscribe both count (memory bound)".
- B20. Rule 2 (UX threshold): the first sync's staging counts, so the view trips before `resyncDone` (2 synced + 3 staged, `threshold: 4` -> count 5, limit 4). -> U3 › "merged caps count staged rows (security review Q9)" › "UX threshold: the first sync's staging counts (trips before resyncDone)".
- B21. Rule 2 uses the projected snapshot: a resubscribe of the same 6 pods (stale rows beside new staging, `threshold: 6`) never double-counts and stays `syncing`. -> U3 › "merged caps count staged rows (security review Q9)" › "UX threshold: a resubscribe never double-counts stale rows next to the new staging".
- B22. Rule 1 (a part tripped Rust's gate) adds the other parts' staged rows: 2500 (tripped) + 4 staged -> count 2504; limit 2000 without `allowLarge`, `hardMax` with it. -> U3 › "merged caps count staged rows (security review Q9)" › "rule 1 (a part tripped Rust's gate) adds the other parts' staged rows".
- B23. `collapseMulti` returns the **same reference** while the view is not `tooLarge`. -> U3 › "collapseMulti — count-only placeholders after a merged tooLarge" › "returns the same reference while the view is not tooLarge".
- B24. On a merged `tooLarge`, every part becomes a placeholder (rows empty, `staging` null, `subscriptionId` null, `clusterId` kept; status `stopped`, or the part's own `failed`), `collapsed = { count, limit }` freezes the warning (7 / 5), the failures are kept, the view has no rows and `synced` false, the warning no longer depends on the options (`allowLarge: true` still shows 7 / 5), and a second `collapseMulti` is idempotent (same reference). -> U3 › "collapseMulti — count-only placeholders after a merged tooLarge" › "drops every part's rows and staging, keeps the warning count and the failures".
- B25. Late batches of the closed watches (an upsert, a `resyncStart` with 50 rows) return the same collapsed state reference. -> U3 › "collapseMulti — count-only placeholders after a merged tooLarge" › "late batches of the closed watches are dropped (same reference)".
- B26. A new run (`subscribeMulti`) clears `collapsed` (key absent), keeps nothing stale, and the new view is `syncing` with no rows. -> U3 › "collapseMulti — count-only placeholders after a merged tooLarge" › "a new run (subscribeMulti) clears the collapse; nothing stale is kept".

**Per-tab route (shellStore.ts) - history half**

- B27. A new activity has **no** `route` key; `setRoute` records a route without mutating its input and `""` removes the key again (result equals the original activity). -> U4 › "shellReducer setRoute (CS-06b-2b)" › "a new activity has NO route key; setRoute records and '' removes it".
- B28. `setRoute` never touches `zones`, `history`, `historyIndex`, `recency` or `focusedZone` (same references). -> U4 › "shellReducer setRoute (CS-06b-2b)" › "never touches focus, history, recency or zones".
- B29. `setRoute` returns the **same state** for an unknown id, a non-`workloads` activity, an unchanged value (including `""` when none is set) and a route longer than `MAX_ACTIVITY_ROUTE_LENGTH` = 8192. -> U4 › "shellReducer setRoute (CS-06b-2b)" › "unknown id, non-workloads kind, unchanged value or an oversize route → same state".
- B30. A stored route survives `moveTo` another zone, `focus` changes and `navigateBack`. -> U4 › "shellReducer setRoute (CS-06b-2b)" › "the route survives a move to another zone and focus changes".
- B31. `open` of a workloads tab with `route: "l=app%3Dweb"` stores it; `route: ""` or absent leaves no key. -> U4 › "shellReducer open with route (deep link)" › "a new workloads tab opened with a route carries it; '' or absent → no key".
- B32. `open` that dedupes onto an existing tab replaces its route only when one is given (no route in the request keeps `l=old`; `route: "l=new"` replaces it; no new tab; the tab is made active). -> U4 › "shellReducer open with route (deep link)" › "opening an existing tab (dedupe) replaces its route only when one is given".
- B33. A route on a non-workloads `open` is ignored (no key). -> U4 › "shellReducer open with route (deep link)" › "a route on a non-workloads open is ignored".

**Command registry (registry.ts) - deep-link argument**

- B34. `view.showWorkloads` args are exactly `["namespace", "route"]`, none required, `route` is `{ type: "string", maxLength: 8192 }` (plus the no-control-character pattern); `agentAllowed` stays `true`, `mutating` `false`. -> U5 › "view.showWorkloads route argument" › "is an optional, length-capped string without control characters".
- B35. The dispatcher validates `route` before the handler runs: `l=app%3Dweb&sort=-.metadata.name` is accepted and reaches the handler; a NUL character, 8194 characters (`q=` + 8192) and a non-string fail with `code: "invalidArgs"` and never reach the handler. -> U5 › "view.showWorkloads route argument" › "the dispatcher validates route before the handler runs".

**Pods table header sort (PodsTable.tsx)**

- B36. Without `onSort`, headers are unchanged: no `pods-sort-*` element and no `aria-sort` on any header, even when `sort` is given. -> U6 › "PodsTable header sort" › "without onSort the headers are unchanged (no buttons, no aria-sort)".
- B37. With `onSort`, the six sortable headers become `<button type="button" data-testid="pods-sort-<column>">`; the header texts are unchanged (`Status, Name, Namespace, Ready, Restarts, Node, IP, Age`); `Status` and `Ready` have no button and no `aria-sort`; `Name` has `aria-sort="none"`. -> U6 › "PodsTable header sort" › "sortable headers become buttons; text content is unchanged; others stay plain".
- B38. Clicking a sortable header calls `onSort` with its column (`age`, then `name`). -> U6 › "PodsTable header sort" › "clicking a sortable header calls onSort with its column".
- B39. `aria-sort` on the `<th>` reflects `sort`: `ascending` / `descending` on the sorted column, `none` elsewhere and when `sort` is `null`. -> U6 › "PodsTable header sort" › "aria-sort reflects the current sort and its direction".

**App: sort by header click (App.tsx)**

- B40. In the live pods view, clicking `pods-sort-restarts` sorts ascending (filter text `--sort-by=.status.containerStatuses[0].restartCount`, `aria-sort="ascending"`), a second click sorts descending (text `--sort-by=-.status.containerStatuses[0].restartCount`, the `sort` chip starts with it, `aria-sort="descending"`), a third clears the sort (empty text, store order by (namespace, name)); no resubscribe (still one watch). -> U7 › "App — sort by header click (CS-06b-2b)" › "click cycles ascending → descending → none, locally, without resubscribing".
- B41. A header click rewrites the **applied** filter to canonical text and keeps every other term: `-l app=checkout api restarts<9` + name sort -> `-l app=checkout --sort-by=.metadata.name api restarts<9`, then descending `-l app=checkout --sort-by=-.metadata.name api restarts<9`; the server key is unchanged, so exactly the 2 watches of the earlier apply exist. -> U7 › "App — sort by header click (CS-06b-2b)" › "keeps every other part of the applied filter (canonical order) and never resubscribes".
- B42. Typing `--sort-by=-.metadata.name` sorts descending and marks the Name header `descending`; clicking Age then starts ascending on Age (text `--sort-by=.metadata.creationTimestamp`); still one watch. -> U7 › "App — sort by header click (CS-06b-2b)" › "a typed --sort-by=-<path> sorts descending and marks the header".
- B43. A header click on a pasted command (`kubectl get pods --token=SECRET-TOKEN-1 -w`) replaces the text by the canonical `--sort-by=.metadata.name`; the token never reappears. -> U7 › "App — sort by header click (CS-06b-2b)" › "a header click on a pasted command drops its ignored flags from the text".

**App: per-tab route, history, deep link (App.tsx, registry handler)**

- B44. Applying `-l app=web restarts>3 --sort-by=-.metadata.name` on tab A, opening tab B (`view.showWorkloads {namespace: "web"}` from the palette; B starts with an empty filter and no `labelSelector`), then Alt+← makes A live again: one open watch with `labelSelector: "app=web"` and `allowLarge: false`, filter bar text `-l app=web --sort-by=-.metadata.name restarts>3`; Alt+→ makes B live with an empty filter again. -> U8 › "App — per-tab filter route + history (CS-06b-2b)" › "a tab's filter comes back when history returns to it; a new tab starts empty".
- B45. Esc also clears the filter stored on the tab: after `-l app=web`, Esc, switching to another tab and back, the tab is live with no `labelSelector` and an empty filter bar. -> U8 › "App — per-tab filter route + history (CS-06b-2b)" › "Esc clears the tab's stored filter too".
- B46. A pasted `kubectl get pods -n web --token=SECRET-TOKEN-1 -w` stores only `toRouteQuery(ast)`: after leaving and returning (Alt+←) the bar shows `-n web`, the watch has `namespace: "web"`, `allowLarge: false`, and the token appears nowhere in the document. -> U8 › "App — per-tab filter route + history (CS-06b-2b)" › "a pasted secret flag never reaches the stored route (only toRouteQuery is kept)".
- B47. `view.showWorkloads {namespace: "web", route: "l=app%3Dweb&sort=-.metadata.name&q=restarts%3E3"}` returns `ok`, opens a tab titled `Pods · web` (the only open watch: `clusterId: "prod-eu-west"`, `labelSelector: "app=web"`, `allowLarge: false`) and shows `-l app=web --sort-by=-.metadata.name restarts>3`. -> U8 › "App — view.showWorkloads {route} deep link (CS-06b-2b)" › "opens the Pods tab with the decoded filter (never allowLarge)".
- B48. A route for the already-live tab (`{namespace: "checkout", route: "l=app%3Dapi"}`) re-applies in place: no new tab, the previous watch is unwatched, a new watch has `labelSelector: "app=api"`, the bar shows `-l app=api`. -> U8 › "App — view.showWorkloads {route} deep link (CS-06b-2b)" › "a route for the already-live tab re-applies its filter in place (no new tab)".
- B49. An invalid route (`ns=Bad_NS`, `q=-l+app%3Dweb`, `sl=yes`, `l=a&l=b`) returns `{ ok: false, code: "failed" }` before anything changes: no new watch, no new tab. -> U8 › "App — view.showWorkloads {route} deep link (CS-06b-2b)" › "an invalid route fails before anything opens".

**App: pending closes and collapse (App.tsx) - security review LOW + MEDIUM (D2, D1)**

- B50. After a merged `tooLarge` (`-n web,api`, `api` tripped Rust's gate: warning shows `2502`), clicking `load-anyway` while the closes are still pending requests **no** watch; once the closes complete, `web` then `api` are requested with `allowLarge: true` and `closingAtOpen` 0. -> U9 › "App — pending closes are awaited before a new run (security review LOW)" › "Load anyway waits for the tooLarge closes before opening any namespace".
- B51. A close started by `stopWatch` (closing the live tab `Pods · checkout`) is awaited by the next run: opening Pods again requests no watch while that close is pending; afterwards one watch is requested with `closingAtOpen` 0. -> U9 › "App — pending closes are awaited before a new run (security review LOW)" › "a close from stopWatch (live tab closed) is awaited by the next run".
- B52. After the merged warning, in-flight batches of the closed watches (40 upserts, then a `resyncStart` with 40 rows) render no row (`pod-row-*` absent, `late-0` absent) and the warning still says `2502`. -> U9 › "App — merged tooLarge keeps no rows (security review MEDIUM)" › "late batches of the closed watches neither render rows nor change the warning".

**Behaviours without a dedicated acceptance test (stated in design.md; verified by review)**

- B53. Reconnect (`watchEpoch` bump, CS-18a B92) re-applies the tab's stored route with `allowLarge: false` instead of resetting to `EMPTY_FILTER`; Esc remains the way to clear (design.md D5, Deviation 2). No test.
- B54. Closes from **unmount** also go through `trackClose` (D2 lists three sources; U9 tests `tooLarge` and `stopWatch` only). A StrictMode cleanup -> remount must not open before the close settles. No test.
- B55. The `onBatch` replay path (batches buffered while a subset run opens and replayed after `subscribeMulti`) also collapses: the reducer `batch` action carries `view: MultiViewOptions` and returns `collapseMulti(applyMultiBatch(...), view)` (design.md "Sự thật" 4, App wiring 2). No test.
- B56. A route longer than 8192 is never stored: the App stores `""` instead, so a stale previous route is not restored (the reducer alone returns the same state, B29, which would keep the old one). No App-level test.
- B57. A deep link whose route `ns` differs from the `namespace` arg: the route `ns` is a **filter** scope only and never re-pins the tab; the tab is pinned by `namespace` or by the current rules (design.md D6, open-question default 3). No test.
- B58. Label and usage column headers are **not** sortable (no `--sort-by` path; open-question default 4); U6 asserts only that `Status` and `Ready` have no button. No test for label/usage headers.
- B59. The audit log of `view.showWorkloads` stores the validated args (the route string the caller sent, never `appliedText`); `allowLarge` is never part of a stored route. No test.
- B60. The "Staged rows trip the hard cap" and "Resubscribe does not double count" spec scenarios are proven at the pure level (B18, B19, B21) only; no App-level test drives 50 000 rows. Review item.

Test coverage check (52 new + S1): U1 9 -> B1-B9; U2 7 -> B10-B16 (B10 also covers S1); U3 10 -> B17-B26; U4 7 -> B27-B33; U5 2 -> B34-B35; U6 4 -> B36-B39; U7 4 -> B40-B43; U8 6 -> B44-B49; U9 3 -> B50-B52 (9 + 7 + 10 + 7 + 2 + 4 + 4 + 6 + 3 = 52). B53-B60 are the review-only group. Every `it` title appears verbatim in exactly one B-item above.

## 4. Flows

Main flow - header sort:
1. The operator focuses a header button (Tab) or clicks it; `onSort(column)` runs.
2. `nextHeaderSort(applied.sort, column)` gives none -> asc -> desc -> none (another column starts ascending).
3. `canonicalFilter({...applied, sort})` produces the canonical text; the same path as Enter (`handleApply(ast, text)`) applies it. The sort is local: the server key is unchanged, so no resubscribe. The tab route is stored (`setRoute`).
4. If `canonicalFilter` fails (cannot for an AST that parsed; defensive) the filter is left unchanged (not specified by the frozen contract).

History flow:
1. Every apply (Enter, Esc, header click, deep link) stores `toRouteQuery(ast)` on the live `workloads` tab (`setRoute`; `""` removes; over 8192 stores `""`).
2. When a tab becomes live (Alt+←/→, focus, resume, new tab) the App decodes its route with `routeToFilter` (failure -> empty filter) and applies it with `allowLarge: false`. A tab without a route starts empty.
3. If the restored filter is over the large-list gate, the usual `large-list-warning` + "Load anyway" appears; the gate is never lifted by a restore.
4. Reconnect re-applies the stored route (B53). Filter changes inside a tab do not push history entries (open-question default 2).

Deep link flow (`view.showWorkloads {namespace?, route?}`):
1. The dispatcher validates the args (string <= 8192, no control characters, closed schema) -> else `invalidArgs`.
2. The handler decodes `route` with `routeToFilter` **before** any state change; error -> `{ ok: false, code: "failed", message }` with the codec's message, nothing opens.
3. Otherwise `open {..., route: toRouteQuery(decoded.ast)}` opens or dedupes the Pods tab; a deduped tab that is already live re-applies in place.
4. Never `allowLarge`, never connects (`when: clusterConnected`), never another cluster (no cluster arg, DECISIONS #34).

Close/Load-anyway flow (D2): a close started outside a run joins `closingRef`; the next run, after its "superseded while queued" check, awaits every pending close (loop until empty), re-checks its token, then unwatches the previous watches and opens. Cancel: a newer filter change bumps the run token and the queued run exits without opening.

Collapse flow (D1): a batch makes the merged view `tooLarge` -> the reducer collapses every part to a count-only placeholder in the same reduction -> the App effect issues the unwatches (tracked) -> late batches are dropped (`subscriptionId: null`) -> "Load anyway" starts a new run (clears the collapse).

## 5. States & data

| State | Trigger | What the user sees | IPC error |
|---|---|---|---|
| sorted ascending | header click / `--sort-by=<path>` | rows sorted; `<th aria-sort="ascending">`; filter text `--sort-by=<path>`; chip `--sort-by=<path>` | none |
| sorted descending | second click / `--sort-by=-<path>` | rows reversed (nulls last, ties ascending); `aria-sort="descending"`; text and chip `--sort-by=-<path>` | none |
| unsorted | third click / no `--sort-by` | store order (namespace, name); `aria-sort="none"` on every sortable header | none |
| restored filter | tab becomes live with a stored route | filter bar shows the canonical text; watch re-applied with `allowLarge: false` | as the normal watch |
| stored route undecodable | corrupt/old route on restore | empty filter (no message; not specified by the frozen contract) | none |
| merged too large | merged count over 2000 (projected) or 50 000 (memory) | existing `large-list-warning` with frozen count/limit; no rows; every part a count-only placeholder | `tooLarge` status |
| deep link ok | valid route | tab `Pods · <ns>` live with the decoded filter | none |
| deep link invalid | route fails a codec check | no tab/watch change; handler result `{ ok: false, code: "failed", message }` | dispatch result, not an IpcError |
| deep link bad args | non-string / control char / > 8192 | dispatch result `code: "invalidArgs"`; handler not run | dispatch result |
| loading / empty / error | unchanged | as 2a/CS-06 (skeleton, empty state, failed view, `ns-failures`) | unchanged |

## 6. Errors & messages

Exact strings come only from the stubs and tests; everything else is "not specified by the frozen contract".

| Where | Text | Source |
|---|---|---|
| Unsupported / malformed sort path (incl. `-`, `--x`, `-{}`, `- <path>`) | `unsupported sort path — supported: <list of SORT_PATHS>` | `sort.ts`; test pins it contains `.metadata.creationTimestamp` |
| `q` carries flags/selectors/label flags | ``route parameter `q` must contain local filter terms only — no flags or selectors`` | `route.ts` `Q_LOCAL_ONLY_MESSAGE`; test pins `q` |
| Duplicate route param | ``duplicate route parameter `<key>` `` | `route.ts`; test pins `sl`, `L` |
| Route too long | `route query is too long (max N characters)` | `route.ts` |
| Invalid `sl` value | must contain `sl` | text not specified by the frozen contract |
| Invalid `L` element | contains `-L` / `empty` | text from the existing `-L` checks; not respecified |
| Copy as kubectl with a descending sort | must contain `descending`; nothing copied | full text not specified; proposal: follow the existing pattern `cannot build a kubectl command — <reason>` |
| Merged warning | `Too many pods — this scope has <count> pods, above the safe limit of <limit>.` and `Narrow it with -n <namespace>, -l <label-selector> or --field-selector … , or load everything (may be slow).`; button `Load anyway` | existing `App.tsx` (count/limit frozen after a collapse) |
| Invalid deep-link route | handler result `{ ok: false, code: "failed", message }`, `message` = the codec's message | `design.md` D6; how the palette/agent surfaces it is not specified by the frozen contract |
| Bad deep-link args | `code: "invalidArgs"` | `registry.route.test.ts` |
| Tab title | `Pods · web` | `App.route.test.tsx` |

Error text never echoes the raw route value or a pasted secret (B16, B43, B46). It may name an offending namespace or `-L` element exactly as typed input does (2a B4), because the codec re-uses the filter checks; see §9 R10.

## 7. Security & privacy notes

- **Untrusted inputs:** `view.showWorkloads {route}` is untrusted (palette now, agent later). Gates: schema (string <= 8192, `PALETTE_TEXT_PATTERN` = no control characters, closed schema), then `routeToFilter` with every CS-06/06b/2a cap (input 8192/128 tokens, selectors 4096, <= 6 namespaces, <= 10 `-L` keys, sort whitelist, `q` local-only now including label flags) **before** any state change.
- **Stored route:** only `toRouteQuery(ast)` is stored on the tab (never `appliedText`; pasted `--token=...`/`ignored` values cannot be stored, B16/B46); <= 8192 else `""`; re-decoded through `routeToFilter` on restore (defence in depth for CS-07 persistence later). `allowLarge` is never stored.
- **Resource amplification:** every restore and deep link runs `allowLarge: false` through the same serialized `startWatch`; pending closes are awaited before any open, so not-yet-closed watches cannot push the cluster past the per-cluster cap of 8 (D2).
- **Memory:** staged rows count against 50 000 (also after "Load anyway"); a merged `tooLarge` collapses all parts to count-only placeholders in the reducer and drops late batches. Residual: one in-flight batch per part between trip and close (design.md threat model). No per-namespace Rust `max_rows` (Deviation 4).
- **Agent scope:** no cluster/context argument (DECISIONS #34); the command never connects; `agentAllowed: true`, `mutating: false` unchanged; the audit stores the validated args.
- **Logging:** no `console.*` of routes or filters; no `appliedText` in route/shell/audit.
- **Rendering:** header labels are static text; sort indicator is CSS-only; all cluster text stays React text nodes (no `dangerouslySetInnerHTML`).

## 8. Out of scope

- cs-06b-2c: resize/hide columns (UXR-11), autocomplete from cache, "named view" shape, titlebar multi-select namespace picker, `labelKeys` allow-list (Zone B).
- Per-namespace Rust `max_rows` and any IPC/Rust/dependency change (Deviation 4, D1).
- External `k8x://` scheme registration (Zone A follow-up: `tauri.conf.json`, capabilities).
- Sorting by label or usage columns, `Status`, `Ready` (no `--sort-by` path).
- History entries per filter change; multi-column sort; persisting routes to disk (CS-07).
- Editing `FilterBar.tsx`, `PodsUsageTable.tsx`, `liveStore.ts`, `api.ts`, `bindings.ts`, `columns.ts`, `regex.ts`, `apply.ts` (tasks.md FORBIDDEN).
- Copy as kubectl for a descending sort (refused, not emulated).

## 9. Spec conflicts / open questions

**Blocking: none.** Everything below is RESOLVED (accepted by Claude as planner) or an informational note.

Resolved rulings (design.md; binding):
- R1 (D1). The merged cap is UI-only and counts staged rows (memory bound = committed + staging; UX threshold = projected snapshot); after a merged `tooLarge` every part collapses to a count-only placeholder with `subscriptionId: null`.
- R2 (D2). `closingRef` is awaited before any run (a ref, not `watchChain`, because a queued "Load anyway" may already sit ahead of the close).
- R3-R8 (Deviations 1-6). 1: descending grammar `--sort-by=-<path>` (k8x-only; Copy refuses). 2: CS-18a Q4 superseded for tabs that had a filter; reconnect re-applies the route. 3: route param name `L`. 4: no per-namespace Rust `max_rows`. 5: no `labelKeys` allow-list in 2b. 6: 2a rules 1-3 counts superseded (projected sum for rule 2, no uid de-duplication).
- Open-question defaults 1-5 (accepted): (1) Copy refuses a descending sort; (2) no history entry per filter change; (3) route `ns` is a filter scope, the tab is pinned by `namespace`; (4) label/usage columns are not sortable; (5) rule 3 may trip on a resubscribe with > 25 000 rows already loaded (security-first memory bound).
- R9 (spec-review MINOR). After stripping the leading `-` of `--sort-by` there is **no re-trim**; `sort.desc.test.ts` is authoritative (B2). Recorded ambiguity: the `sort.ts` stub header says the `-` is stripped "after the trim and BEFORE the CS-06b-1 normalisation", and that normalisation begins with a trim; read literally it would accept `- .metadata.name`, which the test requires to fail. Non-blocking; the implementer follows the test.
- R10 (wording gap, non-blocking). design.md D6 says the invalid-route error is "the codec's message, never the raw value", but the codec's namespace and `-L` errors name the offending element (2a B4 names `Bad_NS`). Read as: never the raw route string, may name one offending element as for typed input.

Notes (informational, non-blocking):
- The registry test pins only `invalidArgs` / `failed` codes; how the palette shows a failed deep link is not specified by the frozen contract.
- cs-06b-2c is out of scope (§8).
