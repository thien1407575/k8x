# CS-06b-2c-3 — Design: filter autocomplete from cache, named-view shape, CS-20 namespace gate

- **Zone:** **C** only (`ui/**`, docs). Zone A: not touched. Zone B: not touched (no Rust, no IPC, `bindings.ts` unchanged, no dependency).
- **Implementer đề xuất:** cheap model (OpenCode/qwen) in the layer order of `tasks.md`; Claude **Sonnet** (`implementer`) for `FilterBar.tsx` / `App.tsx` if the cheap model fails twice. **`security-reviewer` before merge: required** (input handling + closes the CS-20 gate recorded in `../cs-06b-2c-2-autocomplete-views/security-review.md`).
- **Depends on:** CS-06b-2c-2 (merged, integration `5d07217`): `collectNamespaces`, `isValidNamespace`, `NamespacePicker`, `hasControlOrBidi`.
- **New deps:** none. **New registry commands:** none (the catalog pinned by `registry.test.ts` is unchanged; no `agentAllowed` decision is needed; nothing new for agents, DECISIONS #34).
- **Design gate (DECISIONS #28):** touches `ui/` -> `feature.md` + `ui-ux.md` (designer, checklist items 3, 4, 5, 8, 15) + `design-review.md` `VERDICT: APPROVED` (Claude) before code. The planner does not write them. `ui-ux.md` must cover: listbox popup placement/visibility states, highlighted-option style (token colours only, no glyph/icon), a live-region count for screen readers, truncation of long suggestions, 200 % zoom.
- **Split / size:** 41 acceptance tests (33 red, 8 guards at `[red]`), under the ~45 rule, so **named views stay in this change** (type + serialize only; no UI, no persistence).
- **Not done (ruled):** reword of the typed-filter control-char message. `CONTROL_CHARS_MESSAGE` is pinned by the merged `parse.control.test.ts:32` and by the 2c-2 spec scenario; changing it means editing a merged test (needs `integrity-ack`). Left as is; follow-up stays "one constant + its test literal".

## DECISIONS (planner rulings, binding)

### D-1 — Autocomplete is a pure function over cached sources

`lib/filter/autocomplete.ts` (stub committed). `suggest(text, sources)` looks ONLY at the trailing token of `text` (the part after the last space/tab; the caret is not used) and returns at most `MAX_SUGGESTIONS = 8`. Candidates come from `sources` only: 0 requests, no storage, no logging.

| Trailing token (previous token) | Candidates | `insert` / `replaceFrom` |
|---|---|---|
| `""` and previous token is `-n` / `--namespace` / `-l` / `--selector` | value candidates (below) | value only, `replaceFrom = text.length` |
| `""` otherwise, or text length > `MAX_FILTER_INPUT_LENGTH`, or the token contains a control/bidi char (`hasControlOrBidi`) or a quote (`'` `"`) | none | - |
| starts with `-` | `SUGGEST_FLAGS` filtered by case-sensitive prefix, token itself excluded, list order | `--x=` for valued long flags (`--namespace --selector --label-columns --output --sort-by --field-selector`), `-x ` / `--x ` for the rest; `replaceFrom` = token start |
| `[a-z]{2,}` (no operator, no `!` or `/` prefix) | `COLUMN_NAMES` + alias `ns`, prefix, `COLUMN_NAMES` order | `name:` |
| `-n`/`--namespace` value, `--namespace=`, `ns:`, `namespace:` | `sources.namespaces` filtered by prefix of the LAST comma item, excluding names already in the list and the item itself | name only; `replaceFrom` = start of the last item |
| `-l`/`--selector` value or `--selector=` (needs `sources.labels !== null`) | no `=`/`!=` in the last comma item: keys by prefix, insert `key=`; with `=` or `!=`: values of that key by prefix of the text after the operator | key + `=` / value only; `replaceFrom` = start of key / of the value |

- Candidates must be parser-valid: namespaces `isValidNamespace`; label keys/values `isValidLabelKey` / `isValidLabelValue` (**exported from `parse.ts` in the `[red]` stub commit**, `export` keyword only). So accepting a suggestion can never make the text unparseable, and never inserts whitespace, a comma, a quote or a control char. `***REDACTED***` and the `...` truncation marker fail the value rule and never appear. Empty values are not suggested.
- Fragments with `(`, `)`, `!` (other than the `!=` operator), or `==`, or a quoted token -> no suggestions (no set-based / quoted completion).
- `applySuggestion(text, s) = text.slice(0, s.replaceFrom) + s.insert`. After an accept the UI calls `suggest` again (chaining: `--namespace=` then lists namespaces).
- **Labels gate:** the App passes `labels: null` unless `needsLabels(appliedAst)` (`-L` / `--show-labels` applied). `null` -> never a label key/value (open question 1 of the proposal: confirmed).
- `collectLabelSuggestions(labels)`: scans at most `MAX_LABEL_SCAN_ROWS = 5000` entries; keeps parser-valid distinct keys (first `MAX_LABEL_SUGGEST_KEYS = 50` seen, then sorted) and per key at most `MAX_LABEL_SUGGEST_VALUES = 50` values (first seen, sorted); `undefined` entries skipped.

### D-2 — FilterBar behaviour (frozen test ids)

New optional prop `getSuggestionSources?: () => SuggestSources` (lazy; called on input change only, never per render; absent -> the feature does not exist: the input keeps no `role`, no listbox). The App passes it only to the Pods FilterBar (columns/flags are Pods grammar).

| Element | Contract |
|---|---|
| `filter-input` | with the prop: `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded` (`"true"` only while the list is shown), `aria-controls` = listbox id, `aria-activedescendant` = highlighted option id while open |
| `filter-suggestions` | `role="listbox"`, `aria-label="Filter suggestions"`, rendered only while open (>= 1 suggestion) |
| `filter-suggestion` | `role="option"`, `id="filter-suggestion-<index>"` (index, never the value), `aria-selected` on the highlighted one, text node = `label`, no HTML |

Keys (input focused): the list opens on an input CHANGE (never on mount or when `appliedText` re-syncs) and highlights option 0.
- `ArrowDown` / `ArrowUp`: move, wrap around, `preventDefault` only while open.
- `Tab`: while open -> `preventDefault`, accept the highlighted option, recompute suggestions; while closed -> untouched (focus order unchanged).
- `Enter`: **unchanged contract** - closes the list and applies the TYPED text through `parseFilter` (a suggestion is never applied without the user seeing it in the input). Accepting never calls `onApply`.
- `Esc`: while open closes only the list (text kept, `onClear` not called); closed -> today's clear + `onClear()`.
- Click on an option (`onMouseDown` prevented so focus stays): accepts it. Blur closes. An accepted value is not validated by the bar; Enter validates (`parseFilter` rejects control/bidi, 2c-2 D-1).
- Existing tests are unaffected: every old `Esc` test applies a filter with Enter first (closes the list), and `getSuggestionSources` is absent elsewhere.

### D-3 — App wiring

`getSuggestionSources` closes over the latest render: `{ namespaces: nsAvailable (the picker's list), labels: needsLabels(appliedAst) ? collectLabelSuggestions(entries.map((e) => e.labels)) : null }`. Computed lazily on change, so a large table costs nothing per render. No new request (test: `watchPods` call count unchanged while typing).

### D-4 — CS-20 gate: `workbench.switchNamespace` handler and picker seed

- Handler (`App.tsx`): when `args.namespace` is a string, accept it only if `namespace === ALL_NAMESPACES` (`"*"`, the all-namespaces sentinel the schema and `:ns *` already allow) **or** `isValidNamespace(namespace)`; otherwise return `{ ok: false, code: "failed", message: "invalid namespace" }` (fixed, never the value), before `dispatchShell`. The registry schema already rejects such values for every dispatch, so this is **defence in depth** for CS-20 callers; the test calls the handler captured through `setHandlers` directly. The non-string case (palette `:ns ` prompt) is unchanged. The security review wording "validate with `isValidNamespace`" would break `"*"`; this ruling keeps it.
- `NamespacePicker`: the seeded `checked` state (each open) is `selected` filtered by `isValidNamespace`, de-duplicated, first `MAX_PICKER_SELECTION` (6), order kept. Invalid seeded names are never rendered as options and never reach `onApply`. Trigger label behaviour is unchanged.

### D-5 — Named view shape (`lib/views.ts`, stub committed; persistence = CS-07, Zone A)

```ts
export const MAX_VIEW_NAME_LENGTH = 64;  export const MAX_VIEW_COLUMNS_LENGTH = 512;
export type NamedView = { readonly name: string; readonly query: string; readonly columns: string };
export function serializeColumns(state: PodColumnState): string;
export function parseColumns(text: string): PodColumnState | null;
export function makeView(name: string, ast: FilterAst, columns: PodColumnState): MakeViewResult;
export function readView(input: unknown): ReadViewResult;   // { ok, name, ast, columns } | { ok: false, message }
```

- `query = toRouteQuery(ast)` (so sort, `-L`, `--show-labels`, `-n a,b`, selectors, terms; `ignored` never encoded); **never `appliedText`**; exactly the keys `name`, `query`, `columns`.
- Name: trimmed, 1..64 chars, no control/bidi (`hasControlOrBidi`); fixed messages `VIEW_NAME_EMPTY_MESSAGE` / `VIEW_NAME_INVALID_MESSAGE`, never echoing it.
- `makeView` also requires `query.length <= MAX_ROUTE_QUERY_LENGTH` (8192) and `columns.length <= 512`, else `VIEW_TOO_LARGE_MESSAGE` (size is checked first); then `routeToFilter(query).ok` - a filter the route codec cannot round-trip is refused with `VIEW_INVALID_MESSAGE`.
- Column codec: `URLSearchParams` string `hide=<ids,>` then `w=<id:px,>` (ids in `POD_COLUMN_IDS` order, `hide` without `name`); empty state -> `""`. `parseColumns`: length cap 512 first (else `null`), split, width tokens must match `^\d{1,4}$`, build a plain object, then `normalizeColumnState` (drops unknown ids / `__proto__`, clamps widths to 48..640).
- `readView(input)`: untrusted. Plain object with three string fields (extra keys, e.g. `appliedText`, ignored and never read), name re-validated, `query` <= 8192 and decoded by `routeToFilter` (its control-char / `q`-flags guards apply), `columns` through `parseColumns`; any failure -> `{ ok: false, message: VIEW_INVALID_MESSAGE }` (name failures keep the name messages). No `throw`, no logging.

## Mini threat model

| Source (trust) | Threat | Mitigation / test |
|---|---|---|
| Cluster data in the cache (namespaces, label keys/values - untrusted) | Markup/script or bidi/control text in a suggestion; a suggestion that smuggles a space/comma/quote and changes the filter's structure; secret values suggested | Candidates pass the parser validators; text-node rendering; ids by index; redacted/truncation markers fail the value rule; `autocomplete.test`, `FilterBar.suggest.test` |
| Large cache / long input | CPU per keystroke | Row scan <= 5000, <= 50 keys, <= 50 values/key, input <= 8192 else none, <= 8 results |
| Accepting a suggestion | Applying something the user did not see | Accept only edits the input; Enter validates via `parseFilter`; Enter never applies a suggestion |
| Extra requests | Autocomplete as a covert listing path | Pure function over props; App test counts `watchPods` calls |
| Agent / CS-20 caller | Pass an unvalidated namespace to `switchNamespace` | Handler validates itself (D-4); no new command; context never changes |
| View import (settings, CS-07; untrusted) | `appliedText` or unknown keys steer the filter; huge/control/prototype keys | `readView` reads three typed fields only, route codec guards, `normalizeColumnState`, caps, fixed messages |
| Seeded picker state | Invalid names rendered/applied | D-4 re-validation; `NamespacePicker.seed.test` |

No `dangerouslySetInnerHTML`, no `console.*` of filter/namespace/label values, no new IPC.

## Frozen interfaces (stubs committed in `[red]`)

`ui/src/lib/filter/autocomplete.ts` (all constants real, bodies stubbed), `ui/src/lib/views.ts` (constants real, functions fail closed), `FilterBarProps.getSuggestionSources` (typed, ignored), `export` on `isValidLabelKey` / `isValidLabelValue` in `parse.ts`. See the files for signatures; do not edit them (tasks.md).

## Superseded tests

**None.** No old test exercises the new behaviour; the full suite with the stubs is old-green + 41 new (33 red, 8 guards).

## Evidence plan (docs/agent/04-evidence.md; DECISIONS #32)

- **EVD-cs-06b-2c-3-1:** screenshots (k8x-dark + k8x-light) of the suggestion list for a flag, a namespace and a label key, and keyboard-only pass - `deferred (pre-demo)`.
- **EVD-cs-06b-2c-3-2:** gate logs (`just ui-check`, `just guard`) in `evidence/`.
