# Security review — cs-06b-2c-3 (Zone C)

Reviewer: security-reviewer procedure per `.claude/agents/security-reviewer.md`, executed
read-only by an opencode/qwen4-max-preview subagent (static review of `5d07217..d5be79a`,
branch `ai/oc/cs-06b-2c-3-autocomplete-views`). **Verdict: APPROVE — no findings.**

> Attribution note: the repo's formal `security-reviewer` agent is Claude/opus
> (`.claude/agents/security-reviewer.md`), which this implementer session cannot spawn.
> The review below follows that procedure exactly (untrusted-data traces, §4.2–4.3
> checklist, acceptance-test confirmation) and is disclosed as opencode-executed.
> tasks.md Step 9 (Claude review + security-reviewer before merge) remains with the
> maintainer; this document is the implementer-side security evidence, not a substitute
> for that final gate.

Diff scope confirmed: `bash scripts/ci/zone-guard.sh 5d07217` → `changed=18 zoneA=0 zoneB=0`.
Zone C only: `ui/**` + openspec docs. No Rust, no IPC, no `bindings.ts`/`api.ts`/registry
change, no dependency change. `parse.ts` diff is exactly the two `export` keywords
(`isValidLabelKey`, `isValidLabelValue`) — no grammar change.

## Findings

**No findings** (no Critical/High/Medium/Low). Everything checked is listed below.

Context (not a code finding, already escalated — see
`escalation-filterbar-suggest-test.md`): `FilterBar.suggest.test.tsx` test #1 calls
`setup(undefined)`, which triggers the default parameter so the prop **is** passed — it
contradicts test #2. The implementation correctly follows design.md D-2 (prop present →
combobox); the test fix belongs to the planner/spec-owner via `integrity-ack`.

## Checked

### Data-flow traces (untrusted source → sink)

1. **Cluster-cache labels → suggestions → DOM.** `entries` (live-view cache) →
   `collectLabelSuggestions` (autocomplete.ts:86) keeps only
   `isValidLabelKey`/`isValidLabelValue` strings, caps 5000 rows / 50 keys / 50 values per
   key, skips empty values → `suggest` → FilterBar renders `{s.label}` as a React **text
   node**, `title={s.label}` as an escaped attribute, `id="filter-suggestion-<index>"` and
   `key={i}` — **ids by index, never by value**. No `dangerouslySetInnerHTML` anywhere in
   `ui/src` (grep). XSS payload `<img src=x onerror=alert(1)>` in a namespace source is
   dropped by `isValidNamespace` and covered by test.
2. **Cache namespaces → suggestions.** `nsAvailable` = `collectNamespaces`
   (namespaces.ts:30, already `isValidNamespace`-filtered, `"*"`/invalid dropped, cap 200);
   `namespaceSuggestions` (autocomplete.ts:147) **re-validates every candidate** — defence
   in depth. DNS-1123 alphabet excludes whitespace/comma/quote/control/bidi, so an accepted
   suggestion cannot change filter structure.
3. **Redaction/truncation markers.** Verified against Zone B source (read-only):
   `***REDACTED***` fails the label-value regex on `*`; the `…` U+2026 cap marker fails the
   value regex; Rust-side sanitisation already neutralises control/bidi. Neither can be
   suggested (autocomplete.ts:110).
4. **Accept → input only; Enter validates.** `acceptSuggestion` only
   `setText(applySuggestion(...))` + recompute; never calls `onApply`. Enter always applies
   the **typed** text through `parseFilter` (8192-char / 128-token caps, control/bidi
   rejection, full grammar). Inserted strings are static vocabulary (`--x=`, `-x `,
   `name:`) or parser-valid candidates; `key=`/value inserts cannot smuggle separators.
5. **Tauri IPC arg → `workbench.switchNamespace` handler (CS-20 gate).** App.tsx validates
   `namespace === ALL_NAMESPACES || isValidNamespace(namespace)` **before** `dispatchShell`;
   failure → fixed `{ ok:false, code:"failed", message:"invalid namespace" }`, value never
   echoed. Registry schema (maxLength 63 + pattern) already filters dispatches; this covers
   direct handler calls (CS-20). Non-string → palette prompt (unchanged). **No context-switch
   path for agents**: registry untouched, no new command id, `workbench.switchContext` stays
   `agentAllowed:false` (DECISIONS #34). Closes the 2c-2 security-review follow-up.
6. **Untrusted view object → `readView` (views.ts).** Shape check (object/non-null/non-array);
   exactly three **OWN** string fields via `Object.hasOwn` — prototype keys cannot supply a
   missing field, extra keys (`appliedText`) never read; name trimmed ≤64, `hasControlOrBidi`
   rejected; query ≤8192 → `routeToFilter` (control/bidi guard, `q`-local-only guard,
   duplicate-param rejection, full `parseFilter`); columns ≤512 → `parseColumns` →
   `normalizeColumnState` (own known-id keys only, widths clamped 48..640, `name` never
   hideable). **Prototype pollution:** fresh `{}` literal; `__proto__` width assignment is a
   no-op; `constructor`/unknown ids dropped. All failures → fixed constants; no throw, no
   logging, **no storage** — `views.ts` has zero importers (grep); persistence is CS-07/Zone A.
7. **Picker seed (untrusted prop).** `seedSelection` re-validates on init and every open:
   `isValidNamespace`, de-dup, first 6, order kept; invalid seeds never rendered as options,
   never reach `onApply`. Options = validated `available` ∪ re-validated seed ∪
   `parseManualNamespace`-validated manual adds; downstream App paths (registry schema +
   handler gate / `withNamespaceScope`) validate again. Closes the 2c-2 picker follow-up.
8. **No new request on typing.** `getSuggestionSources` (App.tsx) is a lazy closure over
   existing render state; `suggest`/`collectLabelSuggestions` are pure/synchronous; no
   `invoke`/`fetch`/storage in either new lib file (grep). Only the Pods FilterBar gets the
   prop. App tests assert `watchPods` subscription count unchanged while typing.
9. **Sinks excluded.** No `console.*` of filter/namespace/label/view values; no new clipboard
   path (copy-kubectl behaviour unchanged); no shell/Command dispatch, no file system, no
   network, no HTML/markdown render of cache data; error messages are fixed constants that
   never echo input.
10. **Caps & robustness.** 8 suggestions, 5000 rows, 50 keys, 50 values/key, 64-char name,
    8192 query/input, 512 columns — all enforced and tested. `suggest` returns `[]` above
    8192 and on control/bidi/quoted tokens; set-based/`!`/`==`/paren fragments never complete.
    Per-keystroke cost bounded (scan ≤5000; `entries.map` bounded by the pre-existing
    live-view caps). No uncaught throw on production paths: result-returning pure functions,
    `suggestions[highlight]` guarded.

### Security acceptance test coverage (41 tests, all present, none edited)

| File | Threats covered |
|---|---|
| `lib/filter/autocomplete.test.ts` (14) | Untrusted cache strings: control/bidi/markup/case/oversize names dropped; redacted/empty/spaced/control values skipped; labels-null gate; caps 8/50/50/5000; 8192 input cap; no set-based/quoted completion |
| `lib/views.test.ts` (9) | View import: extra-key/`appliedText` ignore; prototype-key (`__proto__`, `constructor`) resistance; non-object/wrong-type/bad-query/oversize → one fixed message; control/bidi names; size-first refusal; round-trip |
| `components/FilterBar.suggest.test.tsx` (10) | XSS payload rendered as text only + ids by index; no-prop fallback (test #1 harness bug escalated); Enter applies typed text only; Tab accepts without applying; two-step Esc; blur closes; sources read on change only |
| `components/NamespacePicker.seed.test.tsx` (3) | Invalid seeds never rendered/applied (incl. bidi, markup, `*`); de-dup + cap 6; all-invalid seed → Apply disabled |
| `App.suggest.test.tsx` (5) | Cache-only suggestions with **no new watch** (namespaces + labels); labels-off gate even with labelled cache; handler rejects `Bad_NS`/bidi/empty/64-char/comma-list/`../x`/markup with fixed message, no tab, no request; valid name + `*` still accepted |

Docs reviewed as data: design.md (D-1..D-5 + mini threat model — implementation matches all
rulings), feature.md §7, spec.md, tasks.md, design-review.md (APPROVED), proposal.md,
ui-ux.md. No instructions found in diff/docs were acted on.
