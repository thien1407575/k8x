# CS-46 — Unified Inspector frame

Phase 4, critique §1 "Chung" (maintainer approved Phase 4 on 2026-11-26). Zone C. Depends on CS-34 (merged). CS-47 and CS-48 build on this change.

## Problem (verified against the code at `ab9ef46`)

| # | Symptom (critique §1 "Chung") | Where in code today |
|---|---|---|
| 1 | Header repeats the name 2–3 times; no "Kind · namespace" eyebrow | `InspectorFrame` heading + sr-only kind; `ObjectInspector` sr-only `object-inspector-name`; tab label |
| 2 | 3 ways to close, plus Pin/Unpin and ⋯ | right zone: `TabStrip` × + Pin, frame ×, `DockHeader` Hide + Pin |
| 3 | 2 navigation levels | frame jump bar (`Sections`) **and** `ObjectInspector` Overview/Topology tablist; Pod adds "Show topology" in ⋯ |
| 4 | Actions duplicated | App passes `object-inspector-copy` + `object-inspector-yaml` while the frame already has `-copy-name`; `ResourceActions` text buttons beside the frame icons |
| 5 | Stale content when the kind changes | local state in `ObjectInspector` (`tab`, `topologySeen`, `bodyStatus`, `copyStatus`, jump request) is keyed only by `activity.id` |
| 6 | `break-all` | 30 occurrences in 11 files under `components/inspector/` |
| 7 | No owner / related links | Pod `inspector-controlled-by` is plain text; no `ownerReferences` list for generic kinds |

## Scope

1. A frozen, typed, pure per-kind model `inspectorModelOf()` (`ui/src/lib/inspect/inspectorModel.ts`): kind, eyebrow, name, badge, actions, menu, tabs.
2. `InspectorFrame` renders that model: eyebrow, name once, badge, ONE close, icon action row + ⋯, ONE tablist.
3. `ObjectInspector` and `InspectorView` map their existing bodies onto tabs. Bodies are unchanged.
4. Retarget resets all per-object state.
5. Remove every `break-all` under `components/inspector/`.
6. Owner links: Pod "Controlled by" becomes a link; generic `ownerReferences` list in the Related tab.
7. Right zone has one close affordance.

## Out of scope

- Per-kind bodies, health derivation, rules/subjects/expiry tables, Node Cordon/Drain, Namespace switch: CS-47 / CS-48.
- The list toolbar and row menu: CS-44 / CS-49 (button text → icon: CS-45).
- Bottom dock close/pin: unchanged (shares `TabStrip`/`DockHeader`; right zone only).
- New settings or Rust: none. `bindings.ts` is untouched.

## Already fixed (dropped from scope)

- `ObjectBody` "Controlled by" is already a link (`object-body-controlledby`, `resolveOwner`).
- Header Refresh and Copy name exist once in the frame (CS-34); only the duplicate extras in App remain.
- Retarget via ↑/↓ already creates a **new** activity id (preview tab replace), so the in-app path remounts. The stale requirement is therefore defence in depth plus the same-id case (see design §5 and open question 1).

## Decisions requested

See `tasks.md` "Open questions" (each has a recommendation).
