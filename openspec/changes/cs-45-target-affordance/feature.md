# CS-45 — Feature summary

**User-visible:** every clickable control is at least 24×24 px; the row Logs and ⋯ buttons are always visible (⋯ slightly dimmed until you hover or focus the row); Logs and Density have clearly different icons; table text is sans except names and ids; the sidebar highlights the active kind with a neutral bar and shows group colours as small squares; the cluster name appears once.

**Not changing:** permissions, safe-cluster gating (#55), delete confirmation (#40), IPC, settings schema.

**Acceptance:** `IconButton.hit`, `RowMenu.hit`, `Icon.cs45`, `ResourceTable.font`, `Sidebar.neutral` tests; evidence deferred (#32).
