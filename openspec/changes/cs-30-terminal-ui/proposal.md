# CS-30 — Terminal ⇄ UI (ADR-009, P2-3)

## Why
CS-10 gave k8x a local shell pinned to the window's context, but the terminal is an island: what the user types in `kubectl get pods -n checkout` never reaches the UI, and the resource names printed back are dead text. ADR-009 / DECISIONS #15–#17 ratified the answer: detect the command (OSC 133 shell integration + argv parser), offer a one-click **"Open in UI"** chip that navigates to the same view k8x would show, make resource names in the output clickable, and add the **CLI bar `:`** as the second surface of the same intent layer. P2-3 in `docs/vi/TASKS.md` is exactly this scope.

## What changes
- **New crate `k8x-intent`** (Zone B, std-only, zero external dependencies): `parse_command_line` turns one kubectl/k/oc/kubecolor command line into a `NavIntent` (get/describe/logs/exec → resource token, name, namespace scope, selector…) or a typed refusal. Pure, fail closed, no I/O.
- **`k8x-term` detector** (Zone B): a stateful, chunk-safe **OSC 133/633 scanner** over the raw PTY byte stream (observer only — bytes are never changed) and a `CommandDetector` that turns trusted marks into `Started` / `Finished` events. Marks carry a **per-session nonce**; marks without it are dropped (foundation-review BLOCKER: OSC data is untrusted).
- **Shell integration** (Zone B, slice 30-2): injected only into **local shell** sessions through spawn args/env and a private per-session script dir — never into pod exec, never by editing the user's rc files, never by injecting keystrokes. New `TerminalEvent::Detected` / `CommandFinished` variants on the existing terminal Channel (no new Tauri command, no capability change).
- **UI** (Zone C, slice 30-3): xterm.js **decoration chip** at the end of a detected command ("↗ Open in Workloads / Inspector / Logs"), **linkified** resource names in table output (Ctrl/Cmd+click → Inspector) matched against k8x's own live caches, the **CLI bar `:`** (second surface over the existing `parseJump` grammar) and the **k9s-style alias** table.
- Spike criteria for the xterm.js decoration approach (DECISIONS #15; `terminal-ui-mapping.md` §10 left them to this change) — see design §8.

## Out of scope
Mirror `-f`/`-w`/port-forward (P3, #16), SensitiveDetector / Ask AI / "Detected" timeline (P3; `src/sensitive/*` is Zone A), shim `k8x-kubectl` and plugin grammars (P4), a Rust grid owner / `alacritty_terminal` (needs a dependency decision — Q1), settings toggles (`terminal.shellIntegration`, … live in Zone A `k8x-config`; hard-coded defaults here, follow-up change), any chip that runs, prefills or types a command, any mutating verb chip, any new Tauri command, `docs/vi/*` edits (Opus).

## Impact
Zone B (`crates/k8x-intent` new, `crates/k8x-term`, `crates/k8x-app/src/terminal.rs`), Zone C (`ui/`). **No Zone A file is touched.** Zone A concerns identified and kept out by construction: capabilities (no new commands), settings schema, `src/sensitive/*` (P3), redaction helpers (chips show a label built from intent fields only, never raw argv). Hot files: `ui/src/App.tsx`, `ui/src/lib/bindings.ts` (30-2 regenerates it; 30-3 must not run in parallel with other App.tsx/bindings changes).
