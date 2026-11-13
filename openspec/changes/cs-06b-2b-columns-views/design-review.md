# cs-06b-2b-columns-views — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `1751ad6`), against `proposal.md`/`design.md`/`tasks.md`/`specs/filter-sort-route/spec.md` and the 52 committed acceptance tests (`126998e` `[red]`, rebased on `2adb22f`; supersede S1).
Process: qwen spec review PASS (1 MINOR); the qwen designer was blocked twice by the provider content filter → docs written by a Claude Sonnet subagent; qwen design review PASS (4 MINOR). Final approval: Claude (architect), DECISIONS #28.
Zone C only (no IPC/Rust/`bindings.ts`). security-reviewer will still run before merge (closes the cs-06b-2a security follow-ups and adds an agent-reachable `route` arg).

## Assessment
- B1–B52 cover all 52 tests verbatim; B53–B60 list untested review items.
- 2a follow-ups closed: D1 merged cap counts staged rows and collapses parts to count-only placeholders (`subscriptionId: null`), UI-only; D2 `closingRef` awaited before a new run; route `q` guard rejects label flags; `L`/`sl` route params.
- Route/history: `Activity.route` stores `toRouteQuery` only (≤ 8192), re-decoded through the validating codec; deep-link errors never echo the raw route.
- Sort: `--sort-by=-<path>` descending, header click cycles none → asc → desc → none, `aria-sort` on headers, CSS-only indicator (DECISIONS #36 compliant).

## Rulings (binding)
1. Spec-review MINOR: after stripping the leading `-` of `--sort-by` there is NO re-trim (`sort.desc.test.ts` authoritative).
2. Deep-link errors may name one offending element exactly like typed input does; never the raw route string.
3. qwen MINOR: column typography is unchanged from CS-06 (token scale, tabular numerals). The reused `large-list-warning` keeps its existing `⚠` prefix until `cs-ui-q1`. `limit 50000` in the collapsed warning is frozen behaviour (liveMulti rule 3), not a proposal. `parse.ts`/`kubectl.ts` 2b contract source is design.md §parse.ts/§kubectl.ts + `sort.desc.test.ts` — implementer adds a short 2b header comment to both.
4. Existing glyphs (`large-list-warning`, `ns-failures`) are out of scope here; `cs-ui-q1` replaces them.

## Notes the implementer MUST follow
1. Implement against the frozen stub headers; do not change exported signatures, constants or tests (S1 already applied).
2. Implement B53–B60 exactly as design.md describes (reconnect re-applies the stored route with `allowLarge:false`; oversize route stored as `""`; replayed batches after collapse are dropped).
3. No new glyph text; no `console`, no `dangerouslySetInnerHTML`, no hex colours, no new dependency; Zone A/B untouched.

VERDICT: APPROVED
Reviewed-Commit: 1751ad62022aaaede1f9d672741329839e77fce5
