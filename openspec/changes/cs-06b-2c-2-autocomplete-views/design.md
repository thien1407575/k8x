# CS-06b-2c-2 — Design: LOW-1/LOW-2 carry-overs + type scale / numeric columns + titlebar namespace picker

- **Zone:** **C** only (`ui/**`, docs). Zone A: not touched. Zone B: not touched (no Rust, no IPC, `bindings.ts` unchanged, no dependency).
- **Implementer đề xuất:** cheap model (OpenCode/qwen) in layer order of `tasks.md`; Claude **Sonnet** (`implementer`) for `App.tsx` wiring and `NamespacePicker.tsx` if the cheap model fails twice. **`security-reviewer` before merge: required** (closes LOW-1/LOW-2 of the cs-06b-2c-1 review; `parse.ts` and the Copy-as-kubectl path are input-validation code).
- **Phụ thuộc:** CS-06b-2c-1 (merged, integration `cff0c61`), CS-06b-2a (`-n a,b`, `handleApply`), CS-16a/b (registry, `workbench.switchNamespace`).
- **Deps mới:** none. **New registry commands:** none.
- **Design gate (DECISIONS #28):** touches `ui/` → `feature.md` + `ui-ux.md` (designer) + `design-review.md` `VERDICT: APPROVED` (Claude) before code. The planner does not write them. `ui-ux.md` must cover (checklist items 4, 5, 8, 11): picker popover (focus target, portal, every state, disabled reason), type scale table, numeric alignment.
- **Split:** autocomplete + named-view shape → `../cs-06b-2c-3-autocomplete-views/` (proposal-only). 60 acceptance tests here (41 red / 19 guards at `[red]`); the draft with autocomplete/views would have been ~80.
- **Supersedes:** `../cs-ui-q2-type-scale/proposal.md` (folded in; that file carries a pointer).

## DECISIONS (planner rulings, binding)

### D-1 — LOW-1: `parseFilter` rejects control / bidi characters

- One predicate: `hasControlOrBidi(value)` (U+0000–U+001F, U+007F–U+009F, U+202A–U+202E, U+2066–U+2069), **moved** to `parse.ts` and exported; `route.ts` imports it (route.ts already imports parse.ts — the other direction would be a cycle). Done in the `[red]` stub commit (behaviour-preserving move).
- One fixed message: `CONTROL_CHARS_MESSAGE = "route contains control or bidirectional characters"` (exported from `parse.ts`; `ROUTE_CONTROL_CHARS_MESSAGE` is an alias). **Ruling:** a typed filter reuses the route wording verbatim (maintainer instruction: same predicate and fixed message); rewording later is a one-constant change that also updates the tests' literal.
- `parseFilter`: right after the `MAX_FILTER_INPUT_LENGTH` check and **before** `tokenize`, scan the input; on the first offending code unit return `{ ok: false, error: { message: CONTROL_CHARS_MESSAGE, start: i, end: i + 1 } }` (never the value). Applies to paste mode too.
- Consequence (accepted): Tab / newline pasted into the filter are rejected, not treated as whitespace. Every AST `parseFilter` accepts now round-trips through `routeToFilter(toRouteQuery(ast))`; the "Deviation 5" exception in the `route.ts` header comment is obsolete (implementer edits that comment).
- `toKubectl` is unchanged (it already refuses C0/DEL/C1/LRM/RLM/LS/PS/bidi in every emitted value; the broader set stays). `kubectl.control.test.ts` pins it.

### D-2 — Copy as kubectl never falls back to a broader command

`FilterBar` today parses `appliedText`; on failure it uses `EMPTY_FILTER`, so `toKubectl` emits the pin-scope command and **drops the user's selector** (verified at `[red]`: `appliedText = "-l app=a\u0007b"` copies `kubectl get pods --context … -n …`). New rule: `appliedText !== ""` and `parseFilter` fails → status (`copy-kubectl-status`) shows an error message that **starts with** `cannot build a kubectl command` (suggested: `cannot build a kubectl command — the applied filter is not valid`), `copyText` is not called, the value is never echoed. `appliedText === ""` keeps copying the pinned scope. Chips/ignored-notice behaviour unchanged.

### D-3 — LOW-2: additive batch-count cap

`MAX_PENDING_BATCHES = 10_000` and a 4th parameter `maxBatches` of `bufferPending(buf, batch, hardMax = MERGED_HARD_MAX_ROWS, maxBatches = MAX_PENDING_BATCHES)`. Storing one more batch when `buf.batches.length >= maxBatches` → `{ batches: [], rows: Math.max(rows, hardMax + 1), overflow: true }` (so the warning count always exceeds the limit, even if no upsert was seen); an overflowed buffer is returned as is. The upsert cap and the meaning of `rows` (upserts) are unchanged. App call sites keep the default arguments — no `App.tsx` change. **Rejected:** counting every delta in `rows` (changes the meaning pinned by `liveMulti.pending.test.ts` / `App.close.test.tsx`).

### D-4 — Type scale (cs-ui-q2)

Tailwind v4: the `--text-*` namespace inside `@theme` **is** the font-size scale, so redefining `--text-xs`/`--text-sm` resizes every existing `text-xs`/`text-sm`. Accepted compact-density deltas: `text-xs` 12 → 11.56 px, `text-sm` 14 → 13 px (= body). Only the five steps below are (re)defined; larger Tailwind defaults (`text-2xl` …) stay.

| Token | Value | Line-height token | Replaces |
|---|---|---|---|
| `--text-2xs` | `0.6425rem` (10.3 px) | `--text-2xs--line-height: 1.4` | `text-[10px]` (7 uses) |
| `--text-xs` | `0.7225rem` (11.6 px) | `--text-xs--line-height: 1.4` | `text-[11px]` (3 uses), existing `text-xs` |
| `--text-sm` | `0.8125rem` (13 px) | `--text-sm--line-height: 1.45` | `body { font-size: 13px }` → `var(--text-sm)`, existing `text-sm` |
| `--text-base` | `0.9141rem` (14.6 px) | `--text-base--line-height: 1.5` | — |
| `--text-lg` | `1.0283rem` (16.5 px) | `--text-lg--line-height: 1.5` | — |

Ratio 1.125 (test accepts 1.10–1.20). `colorTokensOf` reads `--color-*` only, so the contrast tests in `index.css.test.ts` (untouched) are unaffected. `text-[10px]`/`text-[11px]` in `App.tsx`, `FilterBar.tsx`, `CheatSheet.tsx`, `CommandPalette.tsx`, `TabStrip.tsx` become `text-2xs` / `text-xs`. The scan test forbids `text-[<n>px|rem|em]` and inline `fontSize: <n>` in every production `.tsx`.

### D-5 — Numeric columns (cs-ui-q2)

- Pods table: `NUMERIC_POD_COLUMNS = restarts, cpu, mem, age` (`podColumns.ts`, committed). `ready` ("1/2"), `status`, `name`, `namespace`, `node`, `ip`, label columns and the actions column stay left.
- Server table: a column is numeric when `isNumericColumnType(column.type)` (`integer` | `number`, case-sensitive).
- DOM: numeric `<th>` and every `<td>` of that column get the class `text-right` (the header `<tr>` is `text-left`, so the th needs it explicitly). Alignment follows the column id, not the position (hidden columns, usage columns). Sort button / resize handle inside the `<th>` keep working; tabular numerals already come from `index.css`.

### D-6 — Namespace picker (UXR-12 GUI half, UXR-3)

- **Source = cache only.** `collectNamespaces(rows, pins)` — rows already in the live store (single or merged subset rows) + the `namespace` of every activity of the connected cluster (`"*"` ignored); unique, DNS-1123 valid, sorted, ≤ 200 (`MAX_NAMESPACE_SOURCES`), pins win the cap. Opening the picker issues **no** request (test: `watchPods` call count unchanged). Reused by the 2c-3 autocomplete.
- **Selection:** ordered, ≤ 6 (`MAX_PICKER_SELECTION` = `MAX_NAMESPACE_SUBSET`); manual entry is trimmed and must satisfy `isValidNamespace` (DNS-1123 label, ≤ 63; the length is checked before any scan). The panel starts from `selected` on every open.
- **Initial `selected`** (App): applied scope `namespaces` → those; `namespace` → that one; `all` → none; no scope → the live activity's pin unless `"*"`.
- **Apply (App):**
  - exactly 1 name → today's pin path: `registry.dispatch({ id: "workbench.switchNamespace", args: { namespace }, source: "menu" }, ctx)` — opens/dedupes a Pods tab pinned there; the current tab's filter is **not** touched (pre-existing behaviour of that command, also when the filter already has `-n`/`-A`);
  - 2..6 names → `withNamespaceScope(appliedAstRef.current, names)` → `canonicalFilter` → `handleApply(canonical.ast, canonical.text)` (same template as `handleHeaderSort`): replaces any `-n`/`-A`, keeps selectors/sort/terms, resubscribes through the 2a subset path. A `null` (cannot happen from the UI) or a failed canonicalisation changes nothing.
- **Placement / a11y:** in the titlebar's right cell, **after** `ContextPicker` (so the context picker stays the first focusable of that cell); rendered only while a cluster is connected (`contexts` settled and `pinned !== null`); disabled with a visible reason when there is no live Pods activity (`Open a Pods tab to filter by namespace`). Trigger text only (no icon — `ICON_NAMES` is asserted with `toEqual`; no glyph chevron, DECISIONS #36). Popover, not a modal; focus moves into the panel on open and returns to the trigger on Esc/Apply; the designer decides portal vs inline (checklist item 4) — tests do not pin it. The implementer must run the `App.shell*`/`App.*` suites for tab-order regressions.
- **Agents (DECISIONS #34):** no new command id (the catalog is pinned by `registry.test.ts`); `workbench.switchNamespace` keeps its existing descriptor (`agentAllowed: true`, args = one namespace — unchanged); the picker dispatches it as `menu`. No path accepts a namespace *list* or a context (`App.nspicker.test.tsx` asserts no descriptor has a `namespaces` arg; the picker never calls `selectContext`).

## Mini threat model

| Source (trust) | Threat | Mitigation / test |
|---|---|---|
| Typed / pasted filter text (user, clipboard — untrusted) | Hidden bidi / control chars disguise a selector or smuggle a newline into a shell line | D-1 reject at parse; D-2 no scope-only fallback; `toKubectl` refusal kept; `parse.control`, `FilterBar.copy`, `kubectl.control` tests |
| Route (deep link, agent — untrusted) | Same chars via route | already rejected (2c-1); now also by `parseFilter`; round-trip test |
| Watch batches while a subset opens (cluster — untrusted volume) | Webview memory growth with delete-only/empty batches | D-3 `MAX_PENDING_BATCHES`; `liveMulti.pending.batches` |
| Namespace names from rows / pins (cluster — untrusted) | HTML/escape injection in the picker, unbounded list | text-only rendering, validity filter, ≤ 200 rows; `NamespacePicker`/`namespaces` tests |
| Manual namespace entry (user) | Huge paste, control chars, wildcard / comma injection into `-n` | O(1) length check, DNS-1123 label rule, fixed error text; `parseManualNamespace` tests |
| Agent | Switching context / pushing a namespace list | no new command; `agentAllowed` untouched; guard test |

No logging of filter/route/namespace values; no `dangerouslySetInnerHTML`; no new IPC; fixed error messages never echo input.

## Frozen interfaces (stubs committed in `[red]`)

```ts
// ui/src/lib/filter/parse.ts   (moved/added; parseFilter behaviour = D-1, implementer)
export function hasControlOrBidi(value: string): boolean;
export const CONTROL_CHARS_MESSAGE: string;
export function isValidNamespace(ns: string): boolean;            // now exported
// ui/src/lib/filter/route.ts
export const ROUTE_CONTROL_CHARS_MESSAGE: string;                 // = CONTROL_CHARS_MESSAGE
// ui/src/lib/liveMulti.ts
export const MAX_PENDING_BATCHES = 10_000;
export function bufferPending(buf: PendingBuffer, batch: WatchBatch, hardMax?: number, maxBatches?: number): PendingBuffer;
// ui/src/lib/namespaces.ts   (all bodies stubbed)
export const MAX_NAMESPACE_SOURCES = 200;  export const MAX_PICKER_SELECTION: number;
export const NAMESPACE_EMPTY_MESSAGE, NAMESPACE_INVALID_MESSAGE, NAMESPACE_LIMIT_MESSAGE: string;
export function collectNamespaces(rows: ReadonlyArray<{ readonly namespace: string | null }>, pins: readonly string[]): string[];
export type ManualNamespace = { ok: true; namespace: string } | { ok: false; message: string };
export function parseManualNamespace(text: string): ManualNamespace;
export function toggleNamespace(selected: readonly string[], ns: string): readonly string[];
export function withNamespaceScope(ast: FilterAst, namespaces: readonly string[]): FilterAst | null;
// ui/src/lib/table/numeric.ts
export function isNumericColumnType(type: string): boolean;
// ui/src/lib/table/podColumns.ts
export const NUMERIC_POD_COLUMNS: readonly PodColumnId[];         // committed: restarts, cpu, mem, age
// ui/src/components/NamespacePicker.tsx
export type NamespacePickerProps = { available: readonly string[]; selected: readonly string[];
  onApply: (namespaces: readonly string[]) => void; disabledReason?: string | null };
export default function NamespacePicker(props: NamespacePickerProps): JSX.Element | null;
```

### `NamespacePicker` DOM contract (test ids frozen)

| Element | Contract |
|---|---|
| `ns-picker-trigger` | `<button>`; text `Namespaces` or `Namespaces (N)` when `selected` is non-empty; `aria-expanded`; `disabled` when `disabledReason` is set |
| `ns-picker-reason` | text of `disabledReason` (present only then) |
| `ns-picker-panel` | rendered only when open; focus moves inside on open; Esc (keydown inside) closes without applying and refocuses the trigger |
| `ns-picker-option-<ns>` | `<input type="checkbox">` per name = `available` ∪ `selected` ∪ manually added, first 200 only; initial `checked` = in `selected`; unchecked ones `disabled` while 6 are checked |
| `ns-picker-limit` | `role="status"` note while 6 are checked, text contains `6` |
| `ns-picker-manual` / `ns-picker-add` | text input (`aria-label` "Namespace name") + button; Enter in the input = add; valid → appended **checked** and input cleared; at 6 → error `NAMESPACE_LIMIT_MESSAGE` |
| `ns-picker-error` | `role="alert"` with exactly `NAMESPACE_EMPTY_MESSAGE` / `NAMESPACE_INVALID_MESSAGE` / `NAMESPACE_LIMIT_MESSAGE`; the input gets `aria-invalid="true"` |
| `ns-picker-apply` | `<button>` disabled with 0 checked; click → `onApply(checked names in checking order)`, close, refocus trigger |

## Superseded tests

**None.** A static scan of `*.test.ts(x)` found no test feeding control/bidi characters to `parseFilter`, and the full suite with the `[red]` stubs is 1268 old tests green + 60 new (41 red, 19 guards). If an old test breaks during implementation it is a real regression, not a superseded test — escalate, do not edit it. Doc-only: the `route.ts` header comment about "Deviation 5" becomes obsolete (implementer updates the comment); `../cs-ui-q2-type-scale/proposal.md` is superseded by this change.

## Evidence plan (docs/agent/04-evidence.md; DECISIONS #32)

- **EVD-cs-06b-2c-2-1:** screenshots (k8x-dark + k8x-light): picker open with 2 checked + manual entry, `-n a,b` applied in the bar; pods table with right-aligned Restarts/Age/CPU/MEM; titlebar at 200 % zoom — `deferred (pre-demo)`.
- **EVD-cs-06b-2c-2-2:** gate logs (`just ui-check`, `BASE_REF=cff0c61 just guard`) in `evidence/`.
