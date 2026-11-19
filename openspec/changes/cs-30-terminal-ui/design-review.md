# cs-30-terminal-ui — G1 design review (Claude Opus, 2026-11-20)

Reviewed: `proposal.md`, `design.md` (D1–D9, frozen interfaces §3, threat model §5), `feature.md`, `tasks.md` Q1–Q10, frozen stubs + red tests in `1c9e882`.
Security review (Zone B design): `security-reviewer` (Sonnet) — see "Security review" below.
Process: DECISIONS #46 G1; rulings are provisional where marked (maintainer batch, DECISIONS #28/#49).

## Scope of this approval
- **Approved:** the 30-1 pure core (k8x-intent parser, OSC scanner, detector) and the 30-2 *design* (shell integration, wire shapes).
- **Not approved here:** `ui-ux.md` / `mockup.html` — maintainer design gate (batched). No 30-3 rows or 30-3 red tests until then.

## Rulings Q1–Q10
- **Q1 — internal crate `k8x-intent` (std only) + path dep from `k8x-term`: YES (provisional, maintainer pending).** It adds no external crate; it is in the ARCHITECTURE crate map and Zone B. `alacritty_terminal`/VTE deferred to the P3 grid decision.
- **Q2 — nonce randomness: provisional `getrandom` as a direct workspace dep — MAINTAINER PENDING (new external dependency, golden rule).** Not needed by 30-1. 30-2 must not start the nonce source until the maintainer rules; fallback if refused: `std::hash::RandomState`-derived nonce (weaker; residual risk documented).
- **Q3 — bash/zsh/fish script delivery:** private per-instance directory under the #29 overlay rules (owner-only, `create_new`, removed on session end, dead-instance sweep). Reviewed again by `security-reviewer` at 30-2 (blocking).
- **Q4 — linkify location:** UI-side over the xterm buffer, gated by live caches. Follow-up (Opus, docs): update `docs/vi/ARCHITECTURE.md` + `terminal-ui-mapping.md` §2 and the `docs/agent` mirror; not part of this change's code.
- **Q5 — ConPTY OSC:** probe first in 30-2, result in `evidence/`; if stripped → graceful (no chips, no error) + follow-up. No heuristic prompt scraping.
- **Q6 — chip keyboard:** `terminal.focusLastChip`, default `Ctrl+Shift+O`, `agentAllowed:false`; conflict check in 30-3.
- **Q7 — k9s aliases in palette `:` too:** YES (shared `expandAlias`); existing palette tests untouched.
- **Q8 — CLI bar:** separate one-line overlay sharing grammar/resolution code.
- **Q9 — `exec` chip:** "Open in Inspector" for the pod only; never an exec session or new terminal.
- **Q10 — `get secret` chip:** names-only navigation; that output is never linkified or scanned.

## Security review
`security-reviewer` (Sonnet, 2026-11-20): **APPROVE-WITH-NITS — 0 BLOCKER / 0 HIGH**; every threat-model test name exists in the red tests. Findings, all carried (none blocks 30-1):
- **M1** D3 wording: the nonce does appear inside raw `Output` bytes (shell prints it); rule = never in any *typed* IPC field; no AI/log/persistence consumer of raw Output (D9). Doc fix at 30-2.
- **M2** `DetectOptions`: private nonce field, `random()` + `from_validated(&str) -> Result`, manual `Debug`, no `Serialize`/specta; `open_detected` re-validates (static error). **Binding for 30-2 stubs** (supersedes §3.3 `pub nonce`).
- **M3** Q2: RandomState fallback **rejected**; nonce >=128 bits via unbiased encoding (rejection sampling or hex/base32), fresh per session; RNG failure ⇒ fail closed (no integration, no chips). Q2 stays maintainer-pending only for the `getrandom` dep itself.
- **M4** resolved: root `Cargo.toml` / `Cargo.lock` are **Zone B** (`zones.toml` `[zone_b]`), so 30-1/30-2 touch no Zone A file.
- **M5** nonce delivery only via the private script file for every shell (not argv for pwsh/fish); non-exported shell variable; script deletes itself after sourcing. Binding for 30-2.
- **M6** residual cluster confusion (user changed KUBECONFIG/context inside the shell earlier): chip label/tooltip shows the bound cluster (30-3); documented residual; `use-context` stays unadopted.
- **M7** `selector` / `container` charset: restrict to k8s selector/name charset (no bidi/homoglyph) → planner adds a test with the 30-2 red pass; 30-1 implementer may already reject non-ASCII if the frozen tests allow.
- **L1–L4, N1–N3** (zsh ZDOTDIR restore + chain user rc/prompt and `$?`; private dir 0700 at creation, sweep no symlink-follow; nonce = last `;n=` field, skipped OSC never buffers > 4096; re-check pin at click; no infinite spinner on lost `D`; never log `dropped_marks`; rc may override KUBECONFIG) → 30-2/30-3 requirements, rest to CS-H2.

## Carried conditions
- 30-2 is blocking at G2 incl. `security-reviewer` (tasks.md); nonce source waits for the Q2 ruling.
- 30-2 red-test planner must turn M2, M3, M5, M7, L1–L3 into tests.
- 30-1 implementer: tests READ-ONLY, frozen interfaces unchanged, no external deps.

VERDICT: APPROVED
Reviewed-Commit: 597dcbd183447ffded83b3a8e07f1637b0207fdf
