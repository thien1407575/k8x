# cs-h4-findings — UI/UX

Scope: bug-fix sweep only (slice H4-2). **No layout, component, route, keyboard or theme change; no new screen; no mockup needed.**

## Visible changes

| Finding | Where the user sees it | Before | After |
|---|---|---|---|
| H4-13 | Error line of Topology panel, Apply documents, Helm releases list/detail, Rollback dialog | raw IPC / API server text (e.g. "text too large", "no access to pods") | static copy from `design.md` section 3, as amended by G1-A2 (no `hint` appended); unknown kinds -> "Request failed." (`helm`: "Helm request failed.") |
| H4-14 | Inspector History "Copy query" | possible state update after unmount (no visible change) | none visible |
| H4-15 | Metrics history chart + legend | more than 8 series could render | at most 8 series; the existing "truncated" notice is unchanged |
| H4-16 | Metrics history chart time axis/tooltip | "Invalid Date" for an out-of-range timestamp | "—" |

Error lines keep their existing element, `data-testid`, position, colour and Retry behaviour. Copy is plain text (no HTML), English, sentence case,
ending with a period, at most one em dash. Accessibility unchanged (same roles / live regions as today).
