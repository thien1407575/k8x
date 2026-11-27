# CS-47 — UI/UX

Visual references: `docs/vi/design/mockups/phase4-v1.html` (ignore the "Mockup controls" bar and the "Notes" drawer; fixture data illustrative) and this change's `mockup.html` for the kinds v1 does not cover. Tokens: `ui/src/index.css` `@theme`; type scale only; no new colours. The frame (eyebrow, name, badge, icon row, ⋯, one tablist) is CS-46's and is not respecified.

## States to look at

| Mockup state | Look at |
|---|---|
| phase4-v1 Inspector=Deployment `payments-gateway`, tab Overview | badge Degraded, warn banner with the events link, Replicas row with `2 unavailable` in warn, Pods and ReplicaSets mini tables with `1/3 ready` |
| phase4-v1 Inspector=Deployment, tab Topology | border colour = health; Deployment node `Degraded 1/3` |
| phase4-v1 list Deployments | Health column (chip) |
| mockup.html Inspector=DaemonSet | Degraded 1/2, per-node pods |
| mockup.html Inspector=StatefulSet | Warnings banner, Claims table, Pods |
| mockup.html Inspector=Job / Job failed | Conditions table, pods + Logs icon |
| mockup.html Inspector=CronJob | schedule + next run, child Jobs |
| mockup.html List=Workloads | Health chips across kinds |

## Layout (Overview tabpanel, top to bottom)

1. **Banner** (only warn/err): icon + bold reason + one-line detail + link button `View N warning events` (switches to Events). Existing `warn`/`err` tokens. Absent when Healthy.
2. **Summary**: label/value rows (kind facts, design §8). A bad count uses the warn/err text colour *with* the word (`2 unavailable`), never colour alone.
3. **Owned lists** as `InspectorSection`s with count + ready summary in the title: Pods (Name link · Status chip · Restarts · Node · Logs icon), ReplicaSets (Name link · Revision/age · Ready), Jobs (Name link · Status chip · Started · Duration), Claims (Template · PVC name · Status chip). Max 10 rows then a `Show all N` link. Row target ≥ 24 px.
4. **Conditions** table: Condition · State chip · Reason · Since (relative, ISO in tooltip). The message wraps below the row in muted text.
5. Existing Overview sections (Metadata etc.) unchanged.

CronJob Summary shows `Schedule` (mono), `Next run` (`2026-11-27 00:00 UTC · in 11h`), `Last schedule`, `Concurrency`, `Suspend`. Suspended = muted "Suspended — no next run"; unsupported zone / invalid = muted sentence, raw schedule stays.

## States of each section

loading (≤ 3 skeleton rows, no layout jump) · empty (`No pods match this selector`, `No jobs yet`, `No selector`) · error (`Can't list pods (403)`, muted + warn icon, other sections unaffected) · loaded. Hidden when the kind has no such list.

## Health chip and badge

Icon + label + tone from the shared `TONE_VIEW`. Labels: Healthy, Degraded, Unavailable, Updating, Warnings, Scaled to 0, No nodes, Complete, Failed, Retrying, Running, Pending, Suspended, Active, Last run failed. Tooltip = reasons joined ("Warning events in the last hour"). No new tab stops except links and Logs icons in the body.

## Topology

Node border/glyph already encode health (shape + colour); the overlay only changes the value. Node `aria-label` already says `health <label>`; the legend is unchanged.

## Accessibility and text

Logs icon: `aria-label="Logs for <pod>"`, tooltip, ≥ 24 px, focus ring (#57). Real `<table>` with `<th scope>`. Banner `role="status"` (not a transient error). Words wrap at boundaries (`break-words` + `min-w-0`); pod/PVC names are single tokens (`[overflow-wrap:anywhere]`). Never `break-all`.

## Retarget

Selecting another workload resets the lists to loading; the previous object's pods are never shown, not even for one frame (identity-keyed, CS-46 §5).
