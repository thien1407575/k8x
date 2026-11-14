# cs-06b-2c-3-autocomplete-views — UI/UX

Sources: `proposal.md`, `design.md` (D-1…D-5), `tasks.md`, `feature.md` (B-items), `docs/vi/design/ui-shell.md` §5.3 (filter bar), `ui/src/components/FilterBar.tsx` (existing test ids/classes). `docs/vi/design/ipc-contract.md` is not consulted: this change adds **no IPC** (design.md header). Named views have **no UI** (type/serialize only — spec-owner ruling).

## 1. Placement

- The suggestion list belongs to the existing Pods `FilterBar` (ui-shell §5.3), opened with `/` when the table is focused; it appears directly under `filter-input`, over the content below.
- Reached only by typing in `filter-input`. **No command id, no default keybinding, no new activity/panel** is added (registry catalog is pinned — design.md header).
- Only the Pods `FilterBar` receives `getSuggestionSources`; other kinds' bars look and behave as today.
- Rendering: **inline in the FilterBar subtree, no portal** (spec-owner ruling, as cs-06b-2c-1 R2).

## 2. Mockup

### State A — closed (default; also no `getSuggestionSources`)

```
┌ FilterBar ────────────────────────────────────────────────────────┐
│ ┌ filter-input (plain textbox when prop absent) ───┐ [Copy as     │
│ │ /  sta                                           │  kubectl]    │
│ └──────────────────────────────────────────────────┘              │
│ (filter-chip row, filter-error etc. as today)                     │
└───────────────────────────────────────────────────────────────────┘
```
With the prop present the input is `role="combobox"`, `aria-expanded="false"`; no listbox in the DOM; live region empty.

### State B — open, columns / flags (option 0 highlighted)

```
│ ┌ filter-input  role=combobox aria-expanded=true ──┐              │
│ │ /  --                                            │              │
│ └──────────────────────────────────────────────────┘              │
│ ┌ filter-suggestions  role=listbox "Filter suggestions" ─────┐    │
│ │▌-n                                    (option 0, highlight)│    │
│ │ -A                          each = filter-suggestion-<i>   │    │
│ │ -l                          ≤ 8 rows, mono text only       │    │
│ │ -L                                                         │    │
│ └────────────────────────────────────────────────────────────┘    │
│ (sr-only polite live region: "4 suggestions")                     │
```
`▌` above only marks the highlighted row in this wireframe; the real highlight is a **background/token colour change, no glyph or icon** (design.md:7).

### State C — open, namespaces after `-n `

```
│ │ /  -n                                            │              │
│ ┌ filter-suggestions ────────────────────────────┐                │
│ │ checkout   (highlighted)                       │                │
│ │ kube-system                                    │                │
│ │ payments                                       │                │
│ └────────────────────────────────────────────────┘                │
│ live region: "3 suggestions"                                      │
```

### State D — open, label key / value (only when `-L` / `--show-labels` applied)

```
│ │ /  --show-labels -l app=                          │             │
│ ┌ filter-suggestions ────────────────────────────┐                │
│ │ checkout     (value of key `app`)              │                │
│ │ web                                            │                │
│ └────────────────────────────────────────────────┘                │
│ live region: "2 suggestions"                                      │
```
Labels not applied → State A (nothing opens), live region silent.

### State E — single suggestion

```
│ ┌ filter-suggestions ──────────┐                                  │
│ │ name:   (highlighted)        │      live region: "1 suggestion" │
│ └──────────────────────────────┘                                  │
```

### State F — long suggestion (truncated)

```
│ ┌ filter-suggestions ──────────────────────────────┐              │
│ │ very-long-label-value-that-does-not-fit-in-the-ro…│  CSS ellipsis;│
│ └──────────────────────────────────────────────────┘  title = full│
```

### State G — accepted (after Tab / click)

```
│ │ /  -n kube-system                                │   list closed (nothing left to
│ └──────────────────────────────────────────────────┘   complete) or re-opened with the
                                                          next candidates (chaining)
```

### State H — closed by Esc (text kept)

```
│ │ /  -n                                            │   no listbox; 2nd Esc clears + onClear()
```

### State I — typed text invalid on Enter (unchanged)

```
│ │ /  -n Bad_NS                                     │
│ ⚠ filter-error: <existing parseFilter message>                    │
```
The list is closed by Enter; error rendering is the existing one (not changed here).

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `FilterBar` (`ui/src/components/FilterBar.tsx`) | existing props + optional `getSuggestionSources?: () => SuggestSources` (lazy, called on input change only) | combobox + listbox, keys, highlight, live-region count |
| `filter-input` | — | `role="combobox"` + ARIA only when the prop is present |
| `filter-suggestions` | state: suggestions[], highlighted index | `role="listbox"`, `aria-label="Filter suggestions"`, rendered only while open |
| `filter-suggestion` | `Suggestion.label` | `role="option"`, `id="filter-suggestion-<index>"`, `aria-selected` on highlighted, text node only |
| `suggest` / `applySuggestion` / `collectLabelSuggestions` (`lib/filter/autocomplete.ts`) | `SuggestSources` (no IPC) | pure engine (D-1) |
| `App` (`ui/src/App.tsx`) | namespaces list (picker's), `appliedAst`, entry labels | builds `getSuggestionSources` for the Pods bar; `switchNamespace` gate (D-4) |
| `NamespacePicker` (`ui/src/components/NamespacePicker.tsx`) | `selected` seed | re-validates seed (no visual change) |
| live region (inside `FilterBar`) | suggestion count | polite announcement; **no test id pinned** (see §9 Q2) |

No new icon, no new component file, no new IPC command.

## 4. States

- **loading:** not applicable — suggestions are computed synchronously from in-memory data on each change (D-1). No skeleton, no spinner, no delay.
- **empty (no candidates):** the listbox is **not rendered** (no "no results" row). Next action is simply to keep typing or press Enter; the existing filter chips/errors carry feedback. Live region says nothing.
- **populated:** ≤ 8 options (`MAX_SUGGESTIONS`), source order (columns in `COLUMN_NAMES` order, flags in `SUGGEST_FLAGS` order, namespaces/keys/values as the engine returns them); option text is the `label`, mono (names/identifiers); no number columns here.
- **truncation:** an option wider than the list truncates with CSS ellipsis (single line); the full value is the option's `title` (see §9 Q3). Labels are bounded by the grammar (DNS-1123 ≤ 63 for namespaces; label key/value parser limits), so no unbounded string.
- **error per IpcError kind:** none — autocomplete does no IPC. Filter syntax error on Enter = existing `filter-error`.
- **disconnected / context switched / permission denied:** sources are whatever is cached; nothing extra is fetched, so no state of its own. After a context/tab change the next input change reads fresh sources (lazy).
- **long data:** label scan ≤ 5000 rows, ≤ 50 keys, ≤ 50 values/key, input ≤ `MAX_FILTER_INPUT_LENGTH`, ≤ 8 options — no virtualization needed.

## 5. Interaction

| Input | Result (D-2) |
|---|---|
| typing (input change) | recompute; open if ≥ 1 candidate; highlight option 0 |
| `ArrowDown` / `ArrowUp` | move highlight, wrap; `preventDefault` only while open |
| `Tab` (open) | prevent default; accept **highlighted** option (option 0 by default) into the input; recompute (chaining); never applies |
| `Tab` (closed) | untouched — normal focus order |
| `Enter` | closes list, applies the **typed** text via `parseFilter`; never applies a suggestion |
| `Esc` (open) | closes list only, text kept, `onClear` not called |
| `Esc` (closed) | clear + `onClear()` as today |
| click option | `mousedown` prevented (focus stays in input); accepts it |
| blur | closes list |

- All actions are keyboard-reachable; the only pointer-only action (click) has the keyboard equivalent Arrow + Tab.
- Focus never leaves `filter-input`; options are not in the tab order (`aria-activedescendant` pattern). Mounting or `appliedText` re-sync never opens the list.
- Option states (checklist 5): default = neutral token text; hover = hover background token; highlighted/selected = selected background token (`aria-selected="true"`); focus-visible = N/A (DOM focus stays on the input, whose existing `focus-within` border applies); active (mousedown) = same as highlighted; disabled = N/A (no disabled options exist).

## 6. Accessibility

- Combobox pattern: input `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded`, `aria-controls`=listbox id, `aria-activedescendant`=highlighted option id while open; listbox `aria-label="Filter suggestions"`; options `role="option"` with `aria-selected`.
- **Live region (spec-owner ruling):** one polite (`aria-live="polite"`), visually hidden element inside `FilterBar`, text "1 suggestion" / "N suggestions" when the list opens or its content changes, empty at 0. Rendered whenever the prop is present so that the first announcement is reliable.
- Highlight is communicated by `aria-selected` for assistive tech; visually by token background only (no glyph per design.md:7). Contrast ≥ 4.5:1 text / 3:1 UI parts in k8x-dark and k8x-light is a code/EVD check (§8).
- No colour-only status: the listbox conveys selection, not status; the count is also available as text through the live region.

## 7. Untrusted content rendering

- Namespaces, label keys and label values come from the cluster cache (untrusted). They are rendered **as React text nodes only** — no `dangerouslySetInnerHTML`, no HTML parsing; option ids use the index, never the value (design.md D-2, mini threat model).
- Only parser-valid candidates are ever shown (`isValidNamespace`, `isValidLabelKey`, `isValidLabelValue`): redaction and truncation markers, empty values, values with whitespace/comma/quote/control/bidi chars never appear. Secret values are therefore never suggested.
- Option text is selectable/copyable (no `user-select: none` on the list). Accepting inserts the label verbatim into the input; Enter validates it.

## 8. Test & evidence mapping

| State / behaviour | Acceptance test (vitest) | B |
|---|---|---|
| A (closed, no prop) | `FilterBar.suggest.test` › "without `getSuggestionSources` nothing changes…" | B8 |
| B/C (open, combobox wiring, highlight 0) | "typing opens a listbox; the input is a combobox wired to it…" | B8 |
| text-only, id by index | "renders suggestions as text only and ids by index, never by value" | B8 |
| Arrow keys | "ArrowDown / ArrowUp move the highlight, wrap around…" | B9 |
| G (Tab accept, chaining, closed Tab) | "Tab accepts the highlighted option without applying…"; "Tab accepts the first option by default and chains…"; "Tab with the list closed is left to the browser…" | B10 |
| Enter | "Enter applies the TYPED text through parseFilter…" | B11 |
| H (Esc) | "Esc closes only the list…" | B12 |
| click / blur / lazy sources | "clicking an option accepts it and keeps focus in the input…" | B13 |
| D (labels on/off) | `autocomplete.test` label cases; `App.suggest.test` › label tests | B5–B7, B15 |
| C (namespaces, no request) | `App.suggest.test` › "suggests cached namespaces after `-n`…" | B4, B15 |
| engine states (columns/flags/none) | `autocomplete.test` (14) | B1–B7 |
| live region count | none (spec-owner ruling) | B14 → EVD |
| E, F, truncation, 200 % zoom, contrast, caret/focus ring theming, keyboard-only pass | none | B21 → EVD |

Evidence (deferred pre-demo, DECISIONS #32): **EVD-cs-06b-2c-3-1** screenshots in k8x-dark and k8x-light of States B (flag), C (namespace), D (label key), F (truncation), plus a keyboard-only pass and a screen-reader/DOM check of the live region; **EVD-cs-06b-2c-3-2** gate logs.

## 9. Out of scope / open questions

Out of scope: UI for named views (save/list/pin/apply), persistence (CS-07), autocomplete in non-Pods bars, field-path or set-based completion, new commands/keybindings/IPC.

Self-check against `docs/agent/ui-quality-checklist.md` `[doc]` items 1–11:

| # | Result |
|---|---|
| 1 truncation + full value | Partly: truncation with ellipsis + `title`. Copy of the full value is by selecting the input text after accept; no dedicated copy control (not needed — value is inserted in the input). See Q3 |
| 2 accent only for primary/selection/focus/state | OK — highlight uses selection style, rest neutral |
| 3 reuse affordances | OK — reuses FilterBar input styling and existing tokens; the listbox is a new pattern, justified (no existing popup list for text input; NamespacePicker panel is a different widget) |
| 4 modal last resort; popovers name focus target and render via portal | **Deviation:** the list renders **inline (no portal)** per spec-owner ruling (cs-06b-2c-1 R2). Focus target: never moves, stays in `filter-input` (`aria-activedescendant`). See Q4 |
| 5 interactive states listed | OK (§5); disabled N/A, focus-visible delegated to the input |
| 6 skeleton/empty names next action | N/A for loading; empty state = no list (no CTA row) — see Q5 |
| 7 motion | OK — no animation specified; instant open/close |
| 8 token type scale, mono only for names | OK — tokens only, no `text-[Npx]` (tasks.md:11); options mono (identifiers) |
| 9 selectable text | OK |
| 10 buttons name action; errors say what/why/next | N/A — no button; Enter errors unchanged |
| 11 no glyph as icon | OK — no icon or glyph; highlight by background |

Open questions for Claude:
- Q1 (placement detail, designer proposal): the list is an absolutely-positioned overlay under the input row, inside the FilterBar's positioned wrapper, above the table (not in flow). Overlay clipping by an ancestor `overflow` and stacking against the table cannot be verified from docs — check in EVD-1; alternative is an in-flow list that pushes content down.
- Q2: the live-region element has no pinned test id or markup; designer proposes a visually-hidden `aria-live="polite"` node with `data-testid="filter-suggestion-count"` (not frozen, not in design.md). Claude to confirm the id or drop it.
- Q3: design.md D-2 pins "text node = label, no HTML" but says nothing about a `title` tooltip; the `title={label}` for truncated options (checklist item 1) is a designer addition and must not break "renders suggestions as text only".
- Q4: checklist item 4 (portal) deviates by ruling; recorded here as requested.
- Q5: empty state shows no row ("no suggestions") — consistent with the tests (listbox exists only while ≥ 1) and with silence in the live region; checklist item 6 CTA not applicable.
- Q6 (checklist 15, `[code/EVD]` but noted): the highlighted option is distinguished by background colour only (no icon/text, per design.md:7). In high-contrast mode the highlight must stay visible — verify in EVD-1; `aria-selected` covers assistive tech.
