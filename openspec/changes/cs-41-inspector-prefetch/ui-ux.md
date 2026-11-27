# CS-41 — UI/UX notes

The UI is unchanged; no mockup. Only loading behaviour differs.

## Loading states of the Inspector

| Case | Render |
|---|---|
| Fresh cache hit | Content on the FIRST render. No skeleton. `inspector-fetched` shows the cached time. |
| Revalidation pending (after a hit) | Same content, nothing changes visually: no spinner, no dimming, no banner. |
| Revalidation lands | Data and the `Fetched` time swap in place. Same DOM structure ⇒ no layout jump (sections keep open/closed state, scroll position, focus). |
| In-flight hit | Skeleton as today until the joined request settles (shorter, since it started earlier). |
| Miss | Today's skeleton → content. |
| Revalidation 404 | Existing CS-34 "deleted" banner over the dimmed snapshot (not the error frame). |
| Revalidation other error | Existing error frame (same as a failed manual Refresh). |

## Stale-then-fresh swap

- The cached snapshot is at most 30 s old, labelled honestly by its own fetch time (DECISIONS #30).
- A swap that changes values (e.g. restart count) updates text nodes only; no section re-mount, so open sections, expanded Environment values and the jump bar are untouched.

## Accessibility

- No `aria-live` announcement, toast or status text for the background refresh, and no new `role="status"` element.
- Focus: the existing `d` focus behaviour on the root region is unchanged and works from the first render (the region exists in the seeded state too).
- Reduced motion: nothing animates.
- Prefetch failures are invisible by design (no toast); the user only ever sees the normal load/error states when they open the pod.
