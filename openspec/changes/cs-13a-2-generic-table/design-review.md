# cs-13a-2-generic-table — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `17489ad`), against `proposal.md`/`design.md`/`tasks.md`/`specs/resource-table/spec.md` and the 55 committed acceptance tests (`e7eb0fe` `[red]`).
Reviewer: Claude (architect), per DECISIONS #28. Zone C only (no Rust/IPC/`bindings.ts`/dependency) — no security-reviewer needed unless the diff leaves Zone C.

## Assessment

- B1–B34 cover every committed test (view 25, ResourceTable 26, App 4); B33/B34 are backed by unchanged tests + EVD (GUI `deferred (pre-demo)`, DECISIONS #32).
- Entry is the CS-16a palette only (`view.showResource`); `v1/pods` stays on the workloads branch; `resources` branch sits after the stale branch (no cross-cluster IPC).
- Request discipline is explicit: ≤ 1 in flight, generation token, auto-page to 2 000 then 1 page per click, no `discover` on mount, discover once only from "Refresh resource list".
- Error mapping never reads `Error.message`; all cluster text renders as text only; 24 states have wireframes with exact strings.
- Deviations R1 (CRD field selector limited to `metadata.name`/`metadata.namespace`) and R2 (no temporary entry point) are approved; Q1–Q7 follow the `design.md` defaults.

## Notes the implementer MUST follow

1. Implement only against the frozen stub headers of `view.ts` and `ResourceTable.tsx`; do not change any exported signature, constant or test.
2. `FilterBar.tsx`: additive optional `ariaLabel` prop only (default `"Filter pods"`); no other FilterBar change; no `kubectlTarget` on the generic table.
3. `App.tsx`: one import + one branch `activity.kind === "resources"` → `<ResourceTable key={activity.id} activity={activity} />`, placed after the stale branch.
4. Plan check order: sort → column comparison → CRD field selector; first failure wins; 0 requests on error; previous filter stays.
5. No `console`, no `dangerouslySetInnerHTML`, no `eslint-disable`, no hex colours (tokens only), no `throw` out of render/effect/handler, no new dependency. The 795 old UI tests must stay green unmodified.

## Follow-ups (not blocking)

- Generic describe/YAML/events (Zone B IPC + Secret masking UXR-21) — separate change (Q1).
- CRD `selectableFields` (K8s ≥ 1.31) field selectors (Q4); `tableFocus` + cheat-sheet Table section for the generic grid (Q5); wire `workbench.refresh` to the generic table when CS-20 needs it (Q7).
- FilterBar placeholder keeps the pods example text on the generic table — acceptable for P1; revisit with the CS-07 views work.

VERDICT: APPROVED
Reviewed-Commit: 17489adb1ac245a012a71a0f42191704edd0bf84
