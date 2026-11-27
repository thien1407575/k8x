# CS-50 — G2 review (whole change)

**Verdict: CHANGES_REQUESTED** (one HIGH, mechanical: apply the pre-approved integrity-ack edit; everything else is clean)

Reviewed commit: 81505fd8 (branch `ai/cc/cs-50-logs-ux`, p1-integration merged). Diff: `git diff ai/cc/p1-integration...HEAD` (17 files).

## Checks run
- `just ui-check`: 465/466 files passed, 4772/4773 tests passed, 1 failed (tsc and eslint passed; only vitest failed). Failure: `LogsView.test.tsx:144` (`log-ts` expected raw `2026-11-12T09:00:00Z`, got `09:00:00.000`).
- `just guard` (vs `origin/main`): zone-guard lists 1265 changed files and test-integrity flags manifests because p1-integration is not on origin/main. This is noise, not CS-50. Re-run against `ai/cc/p1-integration`: zone-guard `changed=17 zoneA=0 zoneB=0` OK; test-integrity OK.
- Scope: only allowed files (level.ts, timestamp.ts, Icon.tsx, LogsView.tsx) plus the 3 new tests and openspec docs. No new dependency, no Rust, no IPC, no `unsafe`/`unwrap`. No pre-existing test file modified in the diff.
- Conformance: design §2-§6 and tasks 1.1-3.3 implemented as specified (level column and tag, `text-err` on error message, short ts with `title`, `logs-target` header, no `text-2xs`, Load older IconButton, previous banner, `load-older` and redrawn `follow` icons). Libraries are linear-regex, bounded to 256 chars, no `Date`.

## Findings
- HIGH — `ui/src/components/logs/LogsView.test.tsx:144` still asserts the raw timestamp, so `ui-check` is red. Per tasks.md this is the one allowed Integrity-ack (the implementer may not edit it). Action: Opus commits `[integrity-ack]` changing the expectation to `09:00:00.000`. After that the change is APPROVED (no other failure exists).
- `Icon.cs38.test.tsx`: no edit needed. It already uses `arrayContaining` (ack I-4), so the expected ack for `load-older` is not required.
- NIT -> CS-H2: banner text reads "restarted 1 times" (`LogsView.tsx` ~line 462); singular/plural not handled.
- NIT -> CS-H2: `formatLogTs(line.ts)` is called twice per row render (short and title); compute once.
- LOW -> CS-H2: tasks 3.2 says Follow pressed state is visible via toggle style, but design §6 (G1 fix) drops the tint; only `aria-pressed` and the glyph show state. Accepted deviation (Q6 shared-chrome follow-up).
- LOW -> CS-H2: `ss > 60` accepts seconds 60 (leap second) and prints `:60`; harmless.

## Fix round (Opus, 2026-11-27)
- HIGH closed: pre-approved integrity-ack applied — `LogsView.test.tsx:144` expects short form `09:00:00.000` (design §64 / tasks.md:39). `vitest src/components/logs/` 30/30 pass; rest of ui-check unchanged from review run (4772 pass, only this test failed).
- **Verdict: APPROVED** (MED/LOW/NIT -> CS-H2).
