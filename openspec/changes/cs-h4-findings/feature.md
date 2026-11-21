# cs-h4-findings — Feature description

A hardening sweep; no new screen, flow or control (so no `ui-ux.md` / mockup). The only user-visible differences are error copy and edge-case behaviour.

## Visible changes
- **Error messages (topology, multi-document apply, Helm releases / detail / rollback):** a failed request now shows a short fixed sentence chosen by the kind of failure
  ("Access denied — check your permissions.", "Not found.", "The request timed out.", "The cluster is not connected.", "Request failed.", Helm: "Helm request failed."),
  never text sent back by the cluster or the host process. Existing Retry / Back behaviour is unchanged. Exact table: `design.md` section 3.
- **Multi-document apply after a CRD changed scope:** a document that can no longer be resolved is listed as failed ("unresolved") instead of being applied into the `default` namespace.
- **Helm mutation (Rollback / Uninstall):**
  - if helm is missing / unsupported or `KUBECONFIG` has a relative path, the dialog reports the failure and **the confirmation stays valid** (no need to re-open the dialog);
    a relative `KUBECONFIG` now says what to fix;
  - a window reloaded while a plan was being prepared never ends up with a usable confirmation ("window reloaded — review again");
  - a finished mutation is reported as succeeded even if helm left a pipe open; on Windows no console window flashes.
- **Metrics history (inspector):** "Copied" never appears after the panel closed; at most 8 series are drawn; an invalid time label shows `—`.

## States / errors
Unchanged states (loading, available, unavailable, error). Error strings are static; `unavailable` hints from Rust stay as they are (pinned static).

## Out of scope
New reasons or wire fields, a retry/debounce policy for the history chips (R7), Windows `HOME` handling (R6), anything in `docs/vi/*` or Zone A.
