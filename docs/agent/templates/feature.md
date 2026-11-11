# Feature description template — `openspec/changes/<change-id>/feature.md`

Written by the designer agent (docs only). Reviewed and approved by Claude (`design-review.md`) **before any code**.
Ground every statement in `proposal.md`, `design.md`, `tasks.md` and the committed acceptance tests. If they disagree, do not pick a side: list it under "Spec conflicts".

```markdown
# <change-id> — Feature description

- Surfaces: CLI | UI | both
- Depends on: <change-ids already merged/stacked>
- Source of truth: proposal.md, design.md (frozen interfaces), tests: <paths>

## 1. Goal (1–3 sentences)
What the user can do after this change that they could not before.

## 2. Users & entry points
- Who: <cluster operator / developer / AI agent via MCP>
- Entry points: <CLI command + flags | UI activity/button/keybinding | IPC command>

## 3. Behaviour (numbered, testable)
B1. Given <state>, when <action>, then <observable result>.   → test: <test name or "manual: EVD-…">
B2. ...
Every acceptance test maps to at least one B-item; every B-item maps to a test or an evidence item.

## 4. Flows
Main flow + alternative flows (mermaid sequence or numbered steps). Include cancel/Ctrl+C, retry, reconnect.

## 5. States & data
| State | Trigger | What user sees / CLI prints | Exit code / IPC error |
|---|---|---|---|
| loading | | | |
| empty | | | |
| ok | | | |
| error: unreachable / auth / forbidden / not found / invalid input | | | |

## 6. Errors & messages
Exact user-facing wording (English UI strings / CLI stderr), mapping from K8xError/IpcError kind. Never echo secrets, tokens, request bodies, or untrusted cluster text into error messages.

## 7. Security & privacy notes
Untrusted inputs (cluster output, names, logs), validation, redaction, limits (buffer caps, timeouts).

## 8. Out of scope
Explicit list — implementer must not build these.

## 9. Spec conflicts / open questions
Contradictions between proposal/design/tests, or gaps. Empty if none. A non-empty list blocks approval until replanned.
```
