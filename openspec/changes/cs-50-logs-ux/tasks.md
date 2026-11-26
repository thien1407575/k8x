# CS-50 — Tasks: Logs UX

Spec: `proposal.md`, `design.md` (frozen), `specs/logs-ux/spec.md`, `ui-ux.md`, `feature.md`. Branch per slice from `ai/cc/cs-50-logs-ux`. Acceptance tests are planner-owned and **READ-ONLY**; escalate after 2 CI failures. No new dependencies, no IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test goes to Integrity-ack, reported with file:line, not edited. Zone C throughout; reviewer: Claude (no `security-reviewer`: no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, lockfiles, `crates/**`, `ui/src/App.tsx`, `ui/src/components/shell/TabStrip.tsx`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 50-1 pure libs + icons | C | ui | Sonnet | red `level.test.ts`, `timestamp.test.ts` | Claude |
| 50-2 level + timestamp + target header | C | ui | Sonnet | 50-1; red `LogsView.cs50.test.tsx` (level, timestamp, target groups) | Claude |
| 50-3 Load older icon + Follow + previous banner | C | ui | Sonnet | 50-2; same red file (Load older, Follow, banner groups) | Claude |

## 50-1 — Level, timestamp, icons

Allowed files:
- `ui/src/lib/logs/level.ts` (NEW)
- `ui/src/lib/logs/timestamp.ts` (NEW)
- `ui/src/components/icons/Icon.tsx` (add `load-older`; redraw `follow`; nothing else)

Tasks:
- [x] 1.1 `detectLogLevel`, `LEVEL_TAG`, `LEVEL_CLASS` per design §2 (bounded to 256 chars, linear regexes).
- [x] 1.2 `formatLogTs` per design §3 (regex parse, truncate ms, offset → UTC, raw fallback).
- [x] 1.3 `load-older` icon + redrawn `follow` per design §5.

Checks: `just ui-check` (`level.test.ts`, `timestamp.test.ts` green), `just guard`. Integrity-ack expected (exact): `components/icons/Icon.cs38.test.tsx` (pinned name set gains `load-older`).

## 50-2 — LogsView rows and header

Allowed files:
- `ui/src/components/logs/LogsView.tsx`

Tasks:
- [x] 2.1 Level column: `data-level`, `log-level` tag (text + token class), error message `text-err`, reserved column for unlevelled lines (design §4).
- [x] 2.2 `log-ts` shows `formatLogTs().short` with `title = full`.
- [x] 2.3 `logs-target` header at `text-xs`; no `text-2xs` in the view.

Checks: as above. Integrity-ack expected (exact): `components/logs/LogsView.test.tsx:144` (raw timestamp text).

## 50-3 — Toolbar

Allowed files:
- `ui/src/components/logs/LogsView.tsx`

Tasks:
- [x] 3.1 Load older → `IconButton icon="load-older" label="Load older lines"`, testid and behaviour unchanged.
- [x] 3.2 Follow keeps label `Follow` + `aria-pressed`; pressed state visible through the toggle style (design §6).
- [x] 3.3 `logs-previous-banner` while `previous` is on (container + restart count).

Checks: as above. No Integrity-ack expected.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/logs/level.test.ts` | 50-1 | `./level` does not exist |
| `ui/src/lib/logs/timestamp.test.ts` | 50-1 | `./timestamp` does not exist |
| `ui/src/components/logs/LogsView.cs50.test.tsx` | 50-2/50-3 | no `data-level`/`log-level`/`log-msg`; `log-ts` prints the raw ns string with no tooltip; no `logs-target`; `logs-load-older` is text with no `load-older` glyph; no `logs-previous-banner`. (Its Follow test already passes — it pins the icon-only contract against regression.) |

Note: the red tests were written without being run (no `node_modules` in this worktree); the first implementer run must confirm each fails for the reason above before coding.
