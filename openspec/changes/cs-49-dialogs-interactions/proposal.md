# CS-49 — Dialogs & interactions

Phase 4 (maintainer approved 2026-11-26). Zone C, UI lane. Sources: critique §3 "Tương tác / dialog"; mockup `phase4-v1.html` (Dialog = Scale / Restart / Delete ns / Desktop-only error; row ⋯ menu).

## Why

The critique found these interaction defects on the success-less demo and in code:

1. Row ⋯ menu is incomplete (no Edit YAML, Port-forward, Evict, Describe), Shell is disabled without a reason, Delete looks like any other item.
2. Mutation dialog backdrop is `bg-bg/70` — the page colour — so on the dark app it dims nothing visible. Settings/Palette/Drain/Rollback use the same class.
3. Scale has an input step; Restart jumps straight to a dry-run (and in the browser demo straight to an error).
4. A non-retryable error ("needs the desktop app") still offers "Review again".
5. Scale input is `type=text`; the subtitle prints the lowercase plural resource ("deployments api").
6. The port-forward popover is clipped by the inspector and covers its header; there are two ways to start a forward from the same place (chip "→|" quick-forward and the icon/dialog).

## What changes

| # | Change | Slice |
|---|---|---|
| 1 | `--color-scrim` token in `@theme`; every modal backdrop uses `bg-scrim/50` (hex token, alpha via modifier) | 49-1 |
| 2 | Restart gets step 1 (explain) → Review (dry-run) → Confirm, same shell as Scale | 49-1 |
| 3 | Replicas = `type=number` + stepper; subtitle uses the singular Kind label | 49-1 |
| 4 | `isRetryableError`; Retry only when it can succeed | 49-1 |
| 5 | Row menu: Open, Describe, Edit YAML, [Port-forward], [Restart, Scale], [Cordon…], [Evict], Copy name, —, Delete (destructive, last); `blocked` reasons | 49-2 |
| 6 | One port-forward item per pod row (no quick-port submenu) | 49-2 |
| 7 | `placePopover` + portal/fixed popover | 49-3 |
| 8 | Pod Inspector: port text is info only; the icon button is the single start control | 49-3 |

## Kept exactly (not reopened)

- #40: delete = type `delete`; force delete = type `force delete`; Scale and Restart Confirm-only after dry-run.
- #51: protected namespace / cluster objects → Delete disabled with a reason.
- #55: safe cluster → every write disabled with a reason; shell/terminal blocked.
- #57: action buttons icon-only (`<Icon>`, aria-label + tooltip, ≥ 24 px, focus ring); text stays on dialog confirm/cancel and destructive buttons. The stepper buttons are icon-only.
- #36: no new dependency, no icon library, no UI kit. #34: nothing here touches cluster/context switching.

## Not in scope / already fixed

- Evict has **no backend command** (only Drain evicts). The menu slot and `onAction("evict")` are specified; the App enables it only when a command exists (design §6 Q1).
- Inspector ⋯ menu (`ResourceActions`) belongs to the inspector CSs.
- Hit-target token work is CS-43. New controls here use `min-h-6 min-w-6`.
- Already fine in code, so not in scope: heading `Scale Workload`, focus trap, Escape, typed `delete` phrase, protected-refusal variant C.

## Open questions

See `design.md` §6.
