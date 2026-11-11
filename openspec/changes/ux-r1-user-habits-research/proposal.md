# UX-R1 — User habits research (input for UI/UX revision)

## Why

The UI/UX drafts (demo v0.3, `ui-shell.md`, per-change `ui-ux.md`) are built from product decisions and competitor feature lists (`docs/vi/research/ui-ux.md` covers frameworks, not people). PLAN §1.4 names the target users (DevOps/SRE, platform engineer, backend dev, AI-agent users) but nothing describes **how they actually work**: which tasks they repeat daily, keyboard vs mouse, how they switch context/namespace, how they read logs, what makes them leave Lens/Freelens/Headlamp for kubectl/k9s, and which mistakes hurt them (wrong-cluster actions). Under the design gate (DECISIONS #28) every UI decision must be defensible; this research supplies the evidence.

## What

- Desk research (public sources only — no contact with real users by agents): CNCF/Kubernetes surveys, GitHub issues & discussions of Lens/Freelens/Headlamp/k9s/Kubernetes Dashboard/Aptakube/Seabird, r/kubernetes & Hacker News threads, Stack Overflow tags, vendor UX write-ups.
- Output `docs/vi/research/user-habits.md` (Vietnamese, technical terms English):
  1. Personas (4) with context, goals, environment (OS, #clusters, prod access), skill level.
  2. Top tasks frequency matrix (task × persona × daily/weekly/incident) — evidence-linked.
  3. Habits: keyboard vs mouse, kubectl/k9s muscle memory (aliases, `:pods`, `/` filter), multi-cluster & namespace switching, log reading (follow, grep, multi-pod), incident flow, AI assistant use.
  4. Pain points & failure modes (wrong context, stale data, slow large lists, lost terminal sessions, secret exposure) with source links.
  5. **Implications for k8x UI/UX:** numbered requirements `UXR-n` mapped to `ui-shell.md` sections, demo screens and CS-05..CS-14; flag conflicts with current DECISIONS/drafts.
  6. Validation kit for the maintainer: interview guide (10–12 questions) + short survey, to confirm/refute top assumptions with real users later.
- Each claim cites a source URL or is labelled `assumption`.

## Impact

- Docs only, no code, Zone C. Feeds: revision of `ui-shell.md` (approval of ui-shell waits for UX-R1), demo v0.4, CS-05+ `ui-ux.md`.
