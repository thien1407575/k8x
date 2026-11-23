# Design review — cs-34-inspector-ux

Reviewer: maintainer, personal approval of mockup v2 (https://claude.ai/artifact/PYrusFTJz1fqmW7eHAgkfR) on 2026-11-23 ("duyệt mockup"). Not a #52 self-approval. Opus checked consistency of `feature.md`, `ui-ux.md` and `mockup.html` (jsdom smoke test 19/19, 0 JS errors).

Approved content:
- One inspector frame for Pod, Service, ConfigMap, Secret (header, summary strip, collapsible sections, one state set, 320-640 px).
- Pod Environment section (`ui-ux.md` 3.1a): resolved values per container with source; Secret-sourced values masked, per-value Reveal with CS-24 rules (30 s, audited, Copy after Reveal).
- Settings › Inspector (`ui-ux.md` §8) with defaults = recommendations: `inspector.podLayout` (sections), `inspector.rememberCollapsed` (true), `inspector.width` (400), `inspector.serviceEndpoints` (true), `inspector.sectionShortcuts` (false), `inspector.podRawJson` (false), `inspector.keepDeletedSnapshot` (true).
- Decided, not settings: OQ-34-11 masked + Reveal always (CS-24 rule); OQ-34-4 certificate summary = separate Zone A change; OQ-34-7 Logs/Shell per container yes, Pod port-forward deferred; OQ-34-8 back/forward deferred.
- CS-24 and CS-25 binding behaviour unchanged (`feature.md` §4).

Rulings for planning:
- Settings keys extend the closed `SettingKey` enum in `crates/k8x-config` → Zone A, `security-reviewer` on Fable (DECISIONS #41), pattern of CS-H10.
- Pod Environment needs ConfigMap key resolution and downward-API values (Zone B). Secret-sourced values only through the existing audited per-key reveal path; no value in list/view payloads, logs or DOM before Reveal. Any change to that path is Zone A.
- Service Endpoints needs a read-only EndpointSlice list by `kubernetes.io/service-name` (Zone B); if the generic read path already covers it, the slice is Zone C only.
- Frame and per-kind UI are Zone C slices; no new dependencies.

VERDICT: APPROVED
Reviewed-Commit: d4708c261e44ebd0109ffd3a451228325fcee6ce
