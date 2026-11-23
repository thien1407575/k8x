# CS-34 — Inspector UX: information layout & interaction (Pod, Service, ConfigMap, Secret)

> Maintainer request (2026-11-23, verbatim): "plan phase 3 giúp tao mục tiêu nâng cao chất lượng ui/ux đặt biết thiết kế của inspector các bố trí thông tin, tương tác với user thực hiện research phần bố trí hiển thị thông tin trong inspector từ freelens. áp dụng các skill mới để tiến hành thiết kế có các bản mockup để tao duyệt đặc biết với inspector của pod, service, config, secret".
> Base: `ai/cc/p1-integration` (`6c35982`). Status: DESIGN (research + mockup). **Maintainer approves the mockup personally** — Opus self-approval (DECISIONS #52) does not apply to this change.

## Why

The Inspector grew slice by slice (CS-08a/08b, CS-17, CS-21, CS-24, CS-25). Each section was approved on its own; nobody designed the panel as a whole. The Pod inspector (`InspectorView`) and the generic object inspector (`ObjectInspector`/`ObjectBody`) use different section styles, ordering and action placement. This change redesigns the information hierarchy and interactions of the four most-used kinds as one system, using the design process adopted in DECISIONS #53 (ui-quality §2.9: token plan → ASCII wireframe → consistency review → self-critique; checklist items 16–21).

## What changes (design phase)

1. Research gaps in FreeLens's details drawer for the four kinds → `docs/vi/research/freelens-ui.md` §8 (patterns only, `[MEM]` for unverified).
2. Current-state audit of the k8x Inspector → `current-state.md` (today vs proposed baseline; binding decisions from CS-21/24/25).
3. `feature.md` + `ui-ux.md` (§2.9 sequence written before any HTML) + `mockup.html` (single file, real tokens from `ui/src/index.css`, fake data, kind/theme/state switchers; Pod layout A/B).
4. After maintainer approval: `design-review.md`, then task-planner splits Zone C implementation slices with red tests.

## Non-goals

New backend data or IPC (unless an open question is answered "yes"); other kinds (Deployment, Node, CR) — they inherit the shared frame later; any change to Secret reveal/audit rules from CS-24 without an explicit maintainer answer; editing ConfigMap/Secret values in place.

## Open questions

Listed in `ui-ux.md` "Open questions" with a recommendation each; answers recorded here under "Decided (date)".
