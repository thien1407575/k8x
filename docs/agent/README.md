# Agent docs index

Operational instructions for AI coding agents working on k8x.
Human docs (Vietnamese, decisions & rationale): [`../vi/`](../vi/).

| Read order | File | When |
|---|---|---|
| 1 | [`00-rules.md`](./00-rules.md) | **Always, before any work** |
| 2 | [`01-workflow.md`](./01-workflow.md) | Starting/finishing a task, opening a PR |
| 3 | [`02-conventions.md`](./02-conventions.md) | Writing any code |
| 4 | [`03-security.md`](./03-security.md) | Touching auth/policy/MCP/Tauri or any Zone A/B path |
| 5 | [`04-evidence.md`](./04-evidence.md) | Producing PR evidence (every feature PR) |
| — | [`templates/task-spec.md`](./templates/task-spec.md) | Required content for `openspec/changes/<id>/` (design.md + tasks.md) |
| — | [`config-examples/`](./config-examples/) | Sample tool configs (human copies them — agents never self-install) |

Source of truth, in priority order: `docs/vi/DECISIONS.md` (ratified decision log — wins on conflict) → `docs/vi/PRINCIPLES.md` (ratified) → `docs/vi/PLAN.md` (ADRs) → `docs/vi/ARCHITECTURE.md` / `docs/vi/design/*` → `docs/vi/DEV-WORKFLOW.md` (process). If this folder disagrees with those, follow those and report it.

Items marked **⏳ planned** describe enforcement that does not exist yet — do not assume CI will catch it; check manually.
