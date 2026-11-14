# cs-06b-2c-3-autocomplete-views — Feature description

- Surfaces: UI (Zone C only; no CLI, no IPC, no Rust)
- Depends on: `cs-06b-2c-2-autocomplete-views` (merged, `5d07217`): `collectNamespaces`, `isValidNamespace`, `NamespacePicker`, `hasControlOrBidi`
- Source of truth: `proposal.md`, `design.md` (D-1…D-5, frozen interfaces), `tasks.md`, `specs/filter-autocomplete-views/spec.md`; tests: `ui/src/lib/filter/autocomplete.test.ts` (14), `ui/src/lib/views.test.ts` (9), `ui/src/components/FilterBar.suggest.test.tsx` (10), `ui/src/components/NamespacePicker.seed.test.tsx` (3), `ui/src/App.suggest.test.tsx` (5) = 41.
- Spec-owner rulings applied (review round): Tab accepts the **highlighted** option (option 0 by default, like VS Code); a polite live region announces the suggestion count; the list renders **inline, no portal** (as cs-06b-2c-1 R2); `switchNamespace` keeps `"*"` valid (design.md D-4); named views are type + serialize only — **no UI**.

## 1. Goal

While typing in the Pods filter bar, the user gets up to 8 plain-text completions for column names, flags, namespaces and (once a label column is on) label keys/values, taken only from data already in the app — no new request. Behind the scenes the change also closes the CS-20 gate (`workbench.switchNamespace` validates its argument; the namespace picker re-validates its seed) and fixes the shape of a "named view" for CS-07 to persist later.

## 2. Users & entry points

- Who: cluster operator / developer typing a kubectl-style filter. AI agents get **no** new command (design.md header; DECISIONS #34) — only the handler gate (B16) touches their path.
- Entry points: the existing `filter-input` of the Pods `FilterBar` (opened with `/` in the table — ui-shell §5.3). Keys: `ArrowDown`/`ArrowUp`/`Tab`/`Enter`/`Esc`, mouse click on an option. No new command id, no new keybinding, no new IPC (design.md D-2/D-3).
- Only the Pods `FilterBar` gets `getSuggestionSources` (D-2); other kinds' bars are unchanged.

## 3. Behaviour (numbered, testable)

Notation: tests are `file › title` (abbreviated; files under `ui/src/`).

**Autocomplete engine (pure, `lib/filter/autocomplete.ts`, D-1)**

B1. Given the trailing token is a plain lowercase word of ≥ 2 chars, when suggesting, then column names (+ alias `ns`) matching by case-sensitive prefix are offered in `COLUMN_NAMES` order as `name:`; accepting replaces only the trailing token.  → `autocomplete.test` › "completes a column name to `name:` and applySuggestion replaces only the trailing token"; "keeps COLUMN_NAMES order and needs at least 2 characters of a plain lowercase word"
B2. Given the trailing token starts with `-`, then flags from `SUGGEST_FLAGS` matching by prefix are offered (token itself excluded); valued long flags insert `--x=`, others `-x ` / `--x `; a bare `-` lists the first 8 flags in list order.  → "completes flags: valued long flags get `=`, switches a trailing space; an exact match is not suggested"; "a bare dash lists the first 8 flags in SUGGEST_FLAGS order"
B3. Given empty text, trailing whitespace without a value flag, text longer than `MAX_FILTER_INPUT_LENGTH`, or a token with control/bidi/quote chars, then nothing is suggested.  → "returns nothing for empty text, trailing whitespace without a value flag, and oversize / control-char input"
B4. Given `-n `, `--namespace=` or `ns:`/`namespace:`, then namespaces from `sources.namespaces` are offered by prefix of the last comma item, excluding names already listed and the item itself; only `isValidNamespace` names; at most 8.  → "completes the value after `-n`, `--namespace=` and `ns:`, with the right replaceFrom"; "completes the last item of a comma list and skips names already listed"; "never offers more than 8, and drops names the parser would reject (control, bidi, markup, case)"
B5. Given `sources.labels === null` (no `-L`/`--show-labels` applied), then no label key or value is ever suggested.  → "never suggests label keys or values when labels are not enabled (sources.labels === null)"; `App.suggest.test` › "does not suggest label keys while labels are not enabled, even if rows in the cache carry labels"
B6. Given labels are enabled and the text is after `-l`/`--selector`/`--selector=` (or a comma), then keys are offered as `key=`, and after `=`/`!=` the values of that key; an unknown key has none; set-based (`in (`), `!`, `==`, parenthesised or quoted fragments give nothing.  → "completes keys to `key=` after -l / --selector= and after a comma"; "completes values of the key before `=` / `!=`; an unknown key has none"; "gives up on set-based, quoted or otherwise complex selector fragments"
B7. Given cached label maps, `collectLabelSuggestions` keeps only parser-valid distinct keys/values (sorted), skips redacted/empty/spaced/control values, and is bounded (5000 rows, 50 keys, 50 values/key).  → "keeps only parser-valid, distinct keys/values (sorted); skips redacted, empty, spaced and control values"; "bounds keys (50), values per key (50) and scanned rows (5000)"

**FilterBar UI (`components/FilterBar.tsx`, D-2)**

B8. Given `getSuggestionSources` is absent, the input is a plain textbox (no `role`, no listbox). Given it is present, the input is a combobox (`aria-autocomplete="list"`, `aria-expanded`, `aria-controls`, `aria-activedescendant` while open) controlling a `role="listbox"` (`aria-label="Filter suggestions"`) that exists only while ≥ 1 suggestion is shown; options have `id="filter-suggestion-<index>"`, `aria-selected` on the highlighted one, and a plain text label. The list opens on input **change** only (not on mount or `appliedText` re-sync) with option 0 highlighted.  → `FilterBar.suggest.test` › "without `getSuggestionSources` nothing changes: still a plain textbox, no listbox while typing"; "typing opens a listbox; the input is a combobox wired to it with the first option highlighted"; "renders suggestions as text only and ids by index, never by value"
B9. Given the list is open, `ArrowDown`/`ArrowUp` move the highlight with wrap-around, keep `aria-activedescendant` in sync, and `preventDefault` only while open.  → "ArrowDown / ArrowUp move the highlight, wrap around, and keep aria-activedescendant in sync"
B10. Given the list is open, `Tab` is prevented and accepts the **highlighted** option (option 0 by default) into the input **without applying** the filter, then suggestions are recomputed (chaining, e.g. `--na` → `--namespace=` → namespaces listed); the list closes when nothing is left to complete. Given the list is closed, `Tab` is untouched (focus order unchanged).  → "Tab accepts the highlighted option without applying, and the list closes when nothing is left to complete"; "Tab accepts the first option by default and chains: accepting `--namespace=` lists namespaces next"; "Tab with the list closed is left to the browser (not prevented, text unchanged)"
B11. Given a suggestion is highlighted, `Enter` still applies the **typed** text through `parseFilter` (never the highlighted suggestion) and closes the list. Accepting a suggestion never calls `onApply`.  → "Enter applies the TYPED text through parseFilter (never the highlighted suggestion) and closes the list"
B12. Given the list is open, `Esc` closes only the list (text kept, `onClear` not called); with the list closed `Esc` clears as before and calls `onClear()`.  → "Esc closes only the list (text kept, onClear not called); a second Esc clears as before"
B13. Given the list is open, clicking an option accepts it and keeps focus in the input (`mousedown` default-prevented); `getSuggestionSources` is called on change only (never on mount/render); blur closes the list.  → "clicking an option accepts it and keeps focus in the input; sources are read on change only; blur closes"
B14. **Live region (spec-owner ruling; not pinned by any test).** Given the list opens or its content changes, a polite live region announces the suggestion count ("1 suggestion", "3 suggestions"); with 0 suggestions it announces nothing.  → manual: EVD-cs-06b-2c-3-1 (screen-reader / DOM check). *Test gap noted in §9 Q1.*

**App wiring (`App.tsx`, D-3)**

B15. Given a Pods tab is open and the user types `-n `, then cached namespaces (the same list the picker uses) are suggested and no new watch starts (`watchPods` call count unchanged). Given `--show-labels` is applied, label keys from cached `entry.labels` are suggested, again with no new request.  → `App.suggest.test` › "suggests cached namespaces after `-n` and typing sends no request"; "suggests label keys only once labels are enabled (`--show-labels` applied), still with no new request"

**CS-20 gate (D-4)**

B16. Given `workbench.switchNamespace` receives a string namespace that is neither `*` nor a valid DNS-1123 label, then the handler returns `{ ok: false, code: "failed", message: "invalid namespace" }` (never the value), opens no tab, sends no request. Valid names and `*` still work. The non-string case (palette `:ns ` prompt) is unchanged.  → `App.suggest.test` › "rejects an invalid namespace with a fixed message that never echoes it; no tab, no request"; "still accepts a valid name and the all-namespaces sentinel `*`"
B17. Given a seeded selection, the `NamespacePicker` drops invalid names, de-duplicates, keeps at most 6 in order; invalid names are never rendered or applied; a seed of only invalid names behaves as empty (Apply disabled).  → `NamespacePicker.seed.test` › "drops invalid seeded names: no option is rendered and none is ever applied"; "de-duplicates the seed and keeps at most 6, in order"; "a seed with only invalid names behaves as empty: Apply is disabled"

**Named view shape (`lib/views.ts`, D-5 — type/serialize only, no UI, no persistence)**

B18. `serializeColumns` writes a canonical string (`hide=` then `w=`, ids in `POD_COLUMN_IDS` order; empty state → `""`); `parseColumns` round-trips through `normalizeColumnState`, drops garbage/unknown ids/`name` in hide, refuses > 512 chars.  → `views.test` › "writes a canonical string (hide, then widths, ids in POD_COLUMN_IDS order) and the empty state as empty text"; "round-trips through normalizeColumnState; garbage, unknown ids and `name` in hide are dropped, oversize is refused"
B19. `makeView(name, ast, columns)` stores exactly `name`, route `query` and `columns` — never `appliedText`; rejects empty / > 64 / control-bidi names and over-cap queries with fixed messages that never echo input.  → "stores exactly name, route query and column params — never the applied text"; "rejects empty, over-64-character and control/bidi names with fixed messages that never echo the name"; "refuses a filter whose route query exceeds the route cap, with a fixed message"
B20. `readView(input)` treats input as untrusted: round-trips a made view; ignores extra keys (`appliedText` never read); re-validates the name; rejects non-objects, wrong types, bad queries, oversize fields with one fixed message; is not fooled by prototype keys.  → "round-trips a made view back to the same AST and column state"; "ignores extra keys (an `appliedText` is never read) and re-validates the name"; "rejects non-objects, wrong types, bad route queries and oversize fields with one fixed message"; "is not fooled by prototype keys on the view object"

**Evidence-only**

B21. Visual and keyboard-only pass of the suggestion list (flag, namespace, label key) in k8x-dark and k8x-light, incl. long suggestion truncation and 200 % zoom.  → manual: EVD-cs-06b-2c-3-1 (`deferred (pre-demo)`, DECISIONS #32); gate logs EVD-cs-06b-2c-3-2.

Coverage check: autocomplete 14 (B1–B7), views 9 (B18–B20), FilterBar 10 (B8 ×3, B9, B10 ×3, B11, B12, B13), picker 3 (B17), App 5 (B15 ×2, B5 ×1, B16 ×2) = 41. B14 and B21 are evidence-only.

## 4. Flows

Main flow (keyboard):
1. User focuses `filter-input`, types `-n ` → `getSuggestionSources()` is called once → list opens, option 0 highlighted.
2. `ArrowDown` moves the highlight; `Tab` accepts it (`-n kube-system`), suggestions recomputed (none → list closes).
3. `Enter` applies the typed text via `parseFilter`; on success the chip row updates, on failure `filter-error` shows (existing behaviour).

Alternatives:
- Chaining: `--na` + `Tab` → `--namespace=` → namespaces listed → `Tab` accepts the first.
- `Esc` #1 closes the list (text kept); `Esc` #2 clears + `onClear()`.
- Mouse: click an option → accepted, focus stays; blur closes the list.
- Tab with list closed → normal focus move.
- Cancel/retry/reconnect: not applicable (pure local function; no I/O).

## 5. States & data

| State | Trigger | What user sees | Error |
|---|---|---|---|
| closed / idle | mount, `appliedText` re-sync, no candidate, Enter, Esc, blur | plain input; no listbox; live region empty | none |
| open | input change with ≥ 1 candidate | listbox of ≤ 8 options, option 0 highlighted; count announced | none |
| empty (0 candidates) | e.g. oversize/control/quoted input, labels off, unknown key | list not rendered (no "no results" row; nothing announced) | none |
| loading | — | not applicable: sources are in-memory, computed synchronously on change | none |
| error | typed text invalid on Enter | existing `filter-error` below the input (unchanged) | `parseFilter` message |
| view import invalid | `readView` failure | returns `{ ok: false, message }`; no UI in this change | fixed messages |

## 6. Errors & messages

- `workbench.switchNamespace` gate: exactly `invalid namespace` (`code: "failed"`), never the value (design.md D-4).
- Named views: `VIEW_NAME_EMPTY_MESSAGE`, `VIEW_NAME_INVALID_MESSAGE`, `VIEW_TOO_LARGE_MESSAGE`, `VIEW_INVALID_MESSAGE` — constants frozen in `lib/views.ts`; never echo input. No UI shows them yet.
- Typed-filter control-char message (`CONTROL_CHARS_MESSAGE`) is **not reworded** (design.md "Not done (ruled)").
- Autocomplete itself raises no error message.

## 7. Security & privacy notes

- Cluster-sourced strings (namespaces, label keys/values) are untrusted: candidates must pass `isValidNamespace` / `isValidLabelKey` / `isValidLabelValue`, so accepting one cannot inject whitespace/comma/quote/control chars; redaction and truncation markers fail the value rule.
- Rendered as text nodes; option ids by index; no `dangerouslySetInnerHTML`; no `console.*` of values; no new request, storage or logging.
- Limits: ≤ 8 suggestions, ≤ 5000 rows scanned, ≤ 50 keys, ≤ 50 values/key, input ≤ `MAX_FILTER_INPUT_LENGTH`.
- Accepting never applies; Enter validates through `parseFilter`.
- Agents: no new command; `switchNamespace` argument validated in the handler; context never changes (DECISIONS #34). `security-reviewer` required before merge (design.md header).

## 8. Out of scope

- UI for named views (list, save, pin, apply), persistence (CS-07, Zone A).
- Allow-list `labelKeys` on `WatchPodsRequest` (Zone B).
- Autocomplete in non-Pods filter bars; field-path completion; set-based/quoted completion.
- Rewording `CONTROL_CHARS_MESSAGE`; new registry commands; new IPC; new dependencies.
- Changing `parse.ts` grammar, `namespaces.ts`, `table/**`, `index.css`, icons.

## 9. Spec conflicts / open questions

- Q1 (test gap, not a conflict): B14 (live-region count) is a spec-owner ruling with no acceptance test. Designer proposes covering it with EVD-cs-06b-2c-3-1; the implementer must not add or edit tests inside this change (tasks.md READ-ONLY). Claude to decide whether a follow-up test is wanted.
- Q2: `proposal.md` scope says "~20–25 test"; actual is 41 (design.md: still under the ~45 rule). Informational.
- No contradiction found between proposal, design, spec and the 41 tests; Tab-accepts-highlighted (ruling) agrees with `design.md` D-2 and the test "Tab accepts the highlighted option…".
