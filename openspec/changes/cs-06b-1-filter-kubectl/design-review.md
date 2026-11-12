# cs-06b-1-filter-kubectl — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `341916e`), against `proposal.md`/`design.md`/`tasks.md`/`specs/filter-kubectl/spec.md` (frozen, commits `cf9cb96` + `adc2d8d`) and the 64 new committed acceptance tests (+ the planner-superseded `parse.test.ts` list).
Reviewer: Claude (architect), per DECISIONS #28. Scope: UI only (Zone C) — no IPC, no Rust, no capability, no dependency.

## Assessment

- All 65 tests map to B1–B64; B51 (real webview clipboard), the B66 no-persistence clause and the Q2 tooltip map to EVD-cs-06b-1-1…3. Rulings Q1–Q10 and the security ruling are applied verbatim (feature §9.1).
- Security posture is right for untrusted paste → shell-bound output: caps before any processing; shell syntax rejected at position, never truncated; flags dropped **by name**, values never reach AST/chips/errors/route/clipboard; `--context`/`--kubeconfig`/`--server` never honoured (DECISIONS #29); POSIX quoting of every emitted value including the kubeconfig-sourced context; control characters refuse the build; no regex built from input (hand-written scans + whitelist); clipboard write-only on a user gesture, no Tauri plugin/capability.
- Back-compat: `sort`/`output`/`ignored` absent at default, `serverKey`/`buildArgs`/`hasServerPart` unchanged — column/sort/output never resubscribe; all old UI tests must stay green without modification.

## Correction (binding on the implementer)

1. **Q2 tooltip accessibility (ui-ux.md §6):** do **not** put `aria-label` on the chip `<span>` — ARIA 1.2 prohibits naming a generic element, so screen readers ignore it, and it would diverge from every other chip. Implement the note as the chip's `title` only. Keyboard/screen-reader exposure of the note is a CS-06b-2 follow-up (chip component with a real role). `textContent` of every chip stays exactly the frozen label.

## Notes the implementer MUST follow

1. Only the files in tasks.md; FORBIDDEN list applies (`api.ts`, `liveStore.ts`, `shell/**`, `PodsTable.tsx`, `regex.ts`, `bindings.ts`, `ui/package.json`/lockfile, any Rust/capability file).
2. Never `eval`/`new Function`/shell-out; never read the clipboard; never log `appliedText`, pasted text or the copied command; no `dangerouslySetInnerHTML`.
3. Implement the route-decode "both quote kinds → error" rule even though no test asserts it (feature §9.3).
4. Do not edit `parse.test.ts` or any other acceptance test; escalate after 2 CI failures.
5. Parallel-work hotspots with CS-08a/CS-17 (`App.tsx` `onViewKeyDown` / `<PodsTable>` props): touch `App.tsx` only for `sortRows` + `kubectlTarget` (design.md §App wiring) — no unrelated refactors.

## Follow-ups (not blocking)

- CS-06b-2: accessible chip component (role + description) carrying the Q2 note; `-L`/`--show-labels`; column resize/hide; namespace subset; route wiring.
- CS-07: PowerShell quoting variant for Copy as kubectl.

VERDICT: APPROVED
Reviewed-Commit: 341916e13b7f038fdf99322d7431f031f6878fa2

## Post-implementation security review (Claude, 2026-11-12)

security-reviewer: MERGE-BLOCKED on **M1** — in paste mode a value-taking flag swallowed a lone `\` line-continuation token, so `--token \ <value>` turned the value into a pod name → `metadata.name=<value>` in the field selector, chips, route, copied command and the watch request (apiserver audit logs). Fixed by Claude (`cce8680` [red] → green):
- paste mode drops lone `\` tokens before the walk (M1);
- paste-mode shared-flag and selector errors name the flag only; attached short flags are named by two characters and their glued value is treated as inline (L1);
- route values containing a quote are always re-quoted, so a lone quote cannot merge with `q` (L2);
- `toKubectl` refuses C1, LRM/RLM, U+2028/2029 and bidi controls; `shellQuote` quotes a leading `=` (L3).
L4 (overlapping lazy group in the set-based label regex, measured < 1 ms on 4 KiB) left as a follow-up. UI 367/367.
