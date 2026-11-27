# CS-50 — Logs UX

Phase 4 (maintainer approved 2026-11-26). Zone C, UI lane. Builds on CS-45 (merged: 24 px targets, `min-h-hit`). Sources: critique §3 "Logs" and §4; mockup `phase4-v1.html` (Logs dock; Previous container on/off).

## Why — and what is already fixed

Critique §3 "Logs" listed seven defects. Checked against the code at base `234ee9d`:

| Critique item | State today | In scope |
|---|---|---|
| No colour by level | not done (`LogsView.tsx` renders every line `mono` in `fg`) | yes (50-1/50-2) |
| Follow icon looks like a download | `follow` icon is "arrow down onto a line" (`Icon.tsx`), still download-like | yes (redraw, 50-1) |
| Cannot view previous container | **already done** (CS-15/34): `Previous container` icon toggle, disabled when `restartCount === 0`, restarts with `previous: true` | only the missing context banner (50-3) |
| "Load older" is a text button | not done (text button `logs-load-older`) | yes (50-1/50-3) |
| Raw ns timestamp | not done (`log-ts` prints the RFC 3339 ns string) | yes (50-1/50-2) |
| Labels 10.28 px | no `text-2xs` inside `LogsView`; the 2xs label is the shared tab strip (`TabStrip.tsx:397`) | LogsView gets a body-size target header; tab strip is an open question |
| Pin ◆ unclear | terminal pin, fixed by CS-51 | no |

## What changes

| # | Change | Slice |
|---|---|---|
| 1 | `detectLogLevel(text)` pure fn + `LEVEL_TAG`/`LEVEL_CLASS` (tokens `text-err/warn/info/faint`) | 50-1 |
| 2 | `formatLogTs(ts)` pure fn: UTC `HH:MM:SS.mmm`, raw value kept as tooltip | 50-1 |
| 3 | Icons: new `load-older`; `follow` redrawn as "skip to end" (play + bar) | 50-1 |
| 4 | LogsView: level tag column + coloured error message, `data-level` on rows | 50-2 |
| 5 | LogsView: readable `log-ts` with tooltip; `logs-target` header at body size | 50-2 |
| 6 | LogsView: Load older as `IconButton`; previous-container banner | 50-3 |

## Kept exactly (not reopened)

- #57 action buttons icon-only (`IconButton`, aria-label + tooltip, >= 24 px, focus ring). Follow, Load older, Previous container, Wrap, Timestamps all keep their accessible names.
- #36 no new dependency, no icon library. Colour = tokens only, no new colour in `@theme`.
- CS-15 untrusted-text contract: log text is rendered as React text children, never `innerHTML`; sanitisation, search highlight, virtualisation, `ROW_HEIGHT = 20` all unchanged.
- Existing `data-testid`s (`logs-follow`, `logs-load-older`, `log-ts`, `log-line`, …) are kept.

## Not in scope

- Level **filter** chips (in the mockup): the virtualizer, search and `scrollToIndex` are indexed by buffer position, so filtering needs an index mapping. Open question Q1 in `design.md`.
- Previous-container exit code / terminated-at: not in `PodContainers`. Open question Q2.
- Tab-strip kind label size (shared chrome). Open question Q3.
- Any Rust, IPC, `bindings.ts`, `api.ts` change.

## Open questions

See `design.md` §8.
