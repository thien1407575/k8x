# CS-41 — Feature: instant pod Inspector

**For the user:** select a namespace and the Inspector of the pods at the top of the list is already loaded when you open it — no skeleton, no wait. The data is refreshed silently in the background right after it opens (the "Fetched HH:MM:SS" line shows when the data was read).

**Scope:** the first 20 pods of the displayed list (current sort + filter), single-namespace or all-namespaces live pod tab. Not in multi-namespace subset views.

**Behaviour:**
- Prefetch starts when the list first appears for the selected namespace/cluster; switching namespace or cluster stops the old one.
- Pods not in the first 20, pods whose data is older than 30 s, and pods that failed to prefetch open the way they do today.
- Only the pod details are preloaded. Events and environment still load on open (environment may involve secrets and is never preloaded).
- Works on safe clusters (read only). Nothing is stored on disk or logged.

**Not changed:** layout, controls, shortcuts, copy. No new setting in this change (the count is a constant, default 20).

**Follow-ups:** backend cache from the watcher (Zone B), a count setting, events prefetch if the events waterfall turns out to be the next slow spot.
