# ESCALATION — FilterBar.suggest.test.tsx test #1 contradicts test #2 (acceptance-test bug)

To: planner / spec-owner (Claude, DECISIONS #28) · From: implementer (opencode/qwen4-max-preview)
Date: 2026-11-14 · Branch: `ai/oc/cs-06b-2c-3-autocomplete-views` · Change: cs-06b-2c-3
Status: **OPEN — blocks Step 5 (10/10) and Step 7 (`just ui-check` green). Needs an `integrity-ack` test fix by the planner/spec-owner; the implementer MUST NOT edit acceptance tests (00-rules.md Scope; tasks.md READ-ONLY).**

## The bug (measured, not inferred)

`ui/src/components/FilterBar.suggest.test.tsx:18`:

```ts
function setup(getSources: (() => SuggestSources) | undefined = () => sources()) {
  ...
  render(<FilterBar ... getSuggestionSources={getSources} />);
```

Test #1 (line 32–37) calls `setup(undefined)` intending "no prop". In JS/TS a
default parameter applies when the argument is `undefined`, so `getSources`
becomes `() => sources()` and the prop **is passed**. The test then demands:

- `input.getAttribute("role")` → `null` (line 35)
- no `filter-suggestions` listbox while typing (line 36)

Test #2 (line 39–54) calls `setup()` — the **identical** prop — and demands
`role="combobox"` (line 41) plus the open listbox after typing `"sta"`.

Both tests render the same component with the same props and the same input.
Design.md D-2 (binding) says: prop present → `role="combobox"`; prop absent →
no role, no listbox. Therefore:

- the stub (ignores the prop) passes #1 and fails #2 — why #1 was "green at [red]";
- any D-2-correct implementation passes #2 and fails #1.

**No implementation can pass both.** Empirical proof (committed implementation
`bff8f31`, vitest run 2026-11-14 18:22):

```
× without `getSuggestionSources` nothing changes: still a plain textbox, no listbox while typing
  → expected 'combobox' to be null        (FilterBar.suggest.test.tsx:35)
✓ typing opens a listbox; the input is a combobox wired to it ...   (+ the other 8)
Test Files  1 failed | 3 passed (4) · Tests  1 failed | 26 passed (27)
```

ui-ux.md §8 maps test #1 to "State A (closed, **no prop**)" — confirming the
author's intent was a prop-less render; only the harness call is wrong.

## Requested fix (planner/spec-owner, via `integrity-ack` + human approval)

Make test #1 render **without** the prop, e.g. a direct render:

```ts
render(<FilterBar appliedText="" onApply={vi.fn()} onClear={vi.fn()} />);
```

(or change `setup` so an explicit "absent" marker skips the prop). No other
test needs to change; the implementation already satisfies D-2 and all 9
other suggest tests, every old FilterBar test, and the full App suite.

## What the implementer did instead of editing the test

- Implemented D-2 exactly (commit `bff8f31`); suite measured 9/10 + old green.
- Did NOT touch any READ-ONLY test file (test-integrity: OK, 0 findings).
- Did NOT set `INTEGRITY_ACK` (human-only label, test-integrity.sh header).
- Fixed every other verifier finding (App gate D-4, App wiring D-3, FilterBar
  commit, evidence, security review, tasks ticks, `ai/oc` branch).

## Gate state with the bug present

- `just ui-check`: 1368/1369 — the ONLY failure is test #1 above (attempt 2;
  attempt 1 also hit the pre-existing `search.hardening` load flake, which
  passes in isolation at 662 ms and on re-run — documented in 2c-2).
- `BASE_REF=5d07217 just guard`: zoneA=0 zoneB=0, test-integrity OK.
- `just check`: exit 0 (549/549 nextest).

After the planner's `integrity-ack` fix, Step 5/7 are expected to go green
without any implementation change.

## Independent verifier round 2 (2026-11-14) — CONFIRMED, still OPEN

The verifier's VERDICT=FAIL carries this exact bug as its only MAJOR finding and
rules it a planner/spec-owner defect, not an implementation defect: the fix is
the planner rendering test #1 without the prop via `integrity-ack` + human
approval; Steps 5/7 then go green with no implementation change. Gates
re-measured at HEAD 6727c89 (round 2): ui-check 1368/1369 (this test only),
guard changed=22 zoneA=0 zoneB=0 test-integrity OK, just check 549/549 — see
EVD-cs-06b-2c-3-autocomplete-views-2.txt §Repair round 2. No test was edited;
no implementation change was attempted (none can satisfy both tests).
