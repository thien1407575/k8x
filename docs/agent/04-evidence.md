# Evidence policy for agents

Full policy (ratified): `docs/vi/PRINCIPLES.md` §C. Summary of what YOU must produce:

## What is required

| Change type | Minimum evidence |
|---|---|
| UI feature | ≥1 screenshot of the real app (window chrome visible, fixture data) |
| UI flow / interaction | video ≤ 90s (mp4/webm/gif) end-to-end |
| UI bug fix | before–after screenshot or video |
| AI-agent feature | video of full lifecycle: prompt → plan → approval → execute → verify (uncut) |
| Backend / CLI feature | terminal recording (asciinema/VHS→gif) or screenshot of output + green CI log |
| Performance claim | benchmark output (criterion/Playwright trace) + reproduce command |
| Design doc / ADR | diagram (mermaid counts) or mockup |

No evidence → CI job `evidence-check` fails → no merge. Label `evidence:n/a` requires a written reason and human approval.

> **Temporary waiver (DECISIONS #32, maintainer 2026-11-13):** until the **first demo build**, manual GUI evidence (screenshots/videos of the real app) is **not required** to merge into the integration branch `ai/cc/p1-integration`. Automated evidence (gate logs: `just check`, `just ui-check`, `just guard`, `just it` on kind) is still produced and committed. GUI EVD items are marked `deferred (pre-demo)` — not a finding, not a blocker — and are collected and captured before the demo / any PR to `main`.

## How to capture (automated first)

1. **Storybook/Playwright (preferred, reproducible):**
   - every changed component needs a Story; CI job `ui-shots` screenshots all stories of changed components and posts artifact links to the PR.
   - flows: Playwright on the `ui/` web build with `video: 'on'`; run against the fixture cluster (`just kind-up`) or `k8x-mock` data.
2. **Desktop app:** `tauri-driver` screenshots on Linux/Windows CI; macOS = manual QuickTime capture.
3. **Terminal/CLI:** `asciinema rec` or VHS script committed with the task.

## Rules

- Evidence IDs: `EVD-<change-id>-<n>`, listed in the **Evidence plan** section of `openspec/changes/<change-id>/design.md` and repeated in the PR body (PR template has an Evidence section).
- Attach to the PR/issue/release (GitHub assets). **Never commit binaries** (png/mp4/gif) to git — exception: curated images ≤500KB (WebP preferred) in `docs/assets/`.
- Redact before capture: tokens, Secret `data`, real cluster hostnames (use fixtures).
- Captions in **English**.
- Evidence complements tests, never replaces them.
- CI enforcement: `evidence-check` job (`scripts/ci/evidence-check.sh`, being added in P0 week 2) + `ui-shots` (Storybook/Playwright screenshots of changed components posted to the PR).
