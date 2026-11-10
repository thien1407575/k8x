# Task spec skeleton (OpenSpec change)

Planners (Claude `task-planner`) create `openspec/changes/<change-id>/` with this content split across `proposal.md`, `design.md`, `tasks.md`. Implementers: do not start unless all sections below exist.

## design.md must contain

```markdown
# <change-id> — <title>

- Zone: <A|B|C>            (per zones.toml)
- Implementer: opencode/<cheap-model> | claude/sonnet | human
- New dependencies: NONE   (if needed → stop, propose in PR)

## Context
<1–3 sentences + link to ADR in docs/vi/PLAN.md>

## Frozen interfaces (do not change signatures)
```rust
pub async fn stream_logs(client: &Client, req: LogRequest) -> Result<LogStream, KubeError>;
```

## Security acceptance (Zone A/B mandatory)
- Mini threat model: input sources, trust levels
- Tests: tokens/Secrets absent from logs/outputs

## Evidence plan (mandatory — docs/agent/04-evidence.md)
- EVD-<change-id>-1: <UI screenshot / video ≤90s / before-after / benchmark / diagram>
- EVD-<change-id>-2: ...
- Capture method: <Storybook story / Playwright flow / manual on fixture cluster>
- AI-agent features: video of full lifecycle prompt→plan→approval→execute→verify (uncut)
```

## tasks.md must contain

```markdown
## Allowed files (exact paths)
- crates/<crate>/src/<file>.rs
- crates/<crate>/tests/<file>.rs

## Verification
- cargo nextest run -p <crate> <filter>     (acceptance tests — committed first, failing)
- just check && just guard
- just it <name>                            (if kube-touching)

## Constraints
- No unwrap()/expect() in production paths; no unsafe
- No logging of bodies/tokens; redacted tracing fields only
- Buffer caps (logs: 50k lines default)

## Definition of Done
- [ ] Acceptance tests green; just check + just guard green
- [ ] No new unsafe / dependencies
- [ ] PR from template (.github/pull_request_template.md): AI disclosure + Zone + checklist + Evidence
- [ ] Evidence attached, IDs match Evidence plan
- [ ] New setting → JSON Schema entry; new action → command ID + default keybinding
```
