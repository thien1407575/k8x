# cs-h5-findings — Feature description

A hardening sweep of the CS-H4 G2 backlog; no new screen, flow, control or copy (so no `ui-ux.md` / mockup).

## Visible changes
- **Helm mutation (Rollback / Uninstall) with `KUBECONFIG` set to only separators** (`;` on Windows, `:` on macOS/Linux): k8x now uses the default kubeconfig,
  or, if none can be pinned, refuses with the existing "relative KUBECONFIG" hint. Before, helm silently fell back to its own resolution.
- **Rare, fail-closed:** a Helm confirmation being prepared in a never-reloaded window may, once, ask to "review the change again" when another window is closed for good.

## Not visible
- Memory for closed windows' Helm epochs is freed (no growth over many window open/close cycles).
- Comments corrected (`cached_program` re-check covers a removed binary only; `run_helm` check is a backstop for the preflight).
