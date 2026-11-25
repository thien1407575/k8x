# Conventions (locked stack + code style)

Decisions are ratified in `docs/vi/PLAN.md` (ADRs) and `docs/vi/DECISIONS.md` (decision log, 2026-11-09). Do not re-litigate them in code; propose an ADR/decision change instead.
Config dir name: `k8x`. AI features: off by default, opt-in; no default provider (DECISIONS #18–19).

## Locked stack (pin exact versions in Cargo.toml / package.json)

| Layer | Choice | ADR |
|---|---|---|
| K8s client | `kube` 5.x (features `runtime`, `ws` — `ws` for pod exec, DECISIONS #37) + `k8s-openapi` 0.29 (matched versions) | 002, DECISIONS #37 |
| Watch/cache | `kube_runtime` watcher + reflector, demand-driven per open view | 003 |
| MCP | `rmcp` 3.9+ (stdio + Streamable HTTP), spec 2026-07-28 | 004/006 |
| ACP | `agent-client-protocol` 5.x (official crate) | 006 |
| LLM provider layer | **Not locked.** P0–P2: only the in-house `LlmProvider` trait in `k8x-agent`. `rig-core` is the lead candidate, decided by a P3 spike (agent loop/policy always stays in-house) | 006, DECISIONS #3 |
| IPC type-gen | `tauri-specta` **=2.0.0-rc.26** + `specta` =2.0.0-rc.26 + `specta-typescript` =0.0.13 (P0 spike PASS; exact pins — pre-release, upgrade only via a dedicated PR when stable 2.0 ships); fallback `ts-rs` | DECISIONS #4 |
| Tool schema | `schemars` v1 — single source for LLM function calling + MCP `tools/list` | 006 |
| Shell | Tauri **2.12.x** (pinned 2.12.5; bumped from 2.11.x during P0 scaffold — DECISIONS #1) | 001 |
| UI | React 19 + TS strict + Vite; shadcn/ui on **Base UI**; Tailwind v4 (OKLCH tokens) | 007 |
| Grid | TanStack Table + TanStack Virtual (+ server-side selector/pagination always) | 007 |
| YAML editor | Monaco + `monaco-yaml`; schema generated from cluster OpenAPI v3; `diffEditor` for dry-run | 007 |
| Terminal | xterm.js + `portable-pty`; PTY/session state authoritative in Rust | 007 |
| Graph / charts | React Flow (+ dagre/elk) / uPlot | 007 |
| AI chat UI | shadcn AI Elements; wire format = AI SDK UI message parts emitted from Rust | 007 |
| State / forms | TanStack Query + Zustand / React Hook Form + Zod v4 / cmdk palette | 007 |
| Settings engine | crate `k8x-config`: layered JSONC merge, schema gen, hot reload (ADR-008 L1) | 008 |
| MSRV / edition | MSRV **1.97** via `rust-version` in `[workspace.package]`; dev/CI toolchain pinned to `1.99.1` in `rust-toolchain.toml`; edition 2024 | 006, DECISIONS #3 |
| License | **Apache-2.0** (SPDX `Apache-2.0` in every crate/package manifest) | DECISIONS #2 |

## Rust

- Errors: `thiserror` inside crates, `anyhow` only at `k8x-cli`/`k8x-app` boundaries.
- Async: Tokio. Logging: `tracing` spans (`cluster`, `gvr`, `ns`, `status`, `latency_ms`) — never log bodies/tokens/Secrets.
- No `unwrap`/`expect`/`panic!` in production paths; no `unsafe` (test files only, with `// SAFETY:` — DECISIONS #31); `cargo clippy -- -D warnings` clean.
- Enforced in CI and `just check` by `cargo clippy --workspace --lib --bins --locked -- -D clippy::unwrap_used -D clippy::expect_used` (CS-H2).
- Feature flags for optional weight: `helm`, `metrics`, `agent`, `mcp-http`, `plugins`.
- Crate dependency direction (no cycles — see `docs/vi/ARCHITECTURE.md` §2): `k8x-core` ← everything; `k8x-kube`/`k8x-registry` ← `k8x-agent`; `k8x-agent` ← `k8x-mcp` (server reuses the agent's tool registry + policy). **`k8x-agent` MUST NOT depend on `k8x-mcp`**: it consumes external MCP tools through the `ToolSource` trait it defines; `k8x-mcp` implements it and `k8x-app`/`k8x-cli` wire it in. `k8x-intent` (CLI grammar → `Intent`) depends only on `k8x-core`; `k8x-term` (PTY/grid/detectors) on `k8x-core` + `k8x-intent`. `ui/` is not a crate — it talks to Rust only via `k8x-app` IPC.

## TypeScript / UI

- **C1:** colors/sizes/spacing only via design tokens (CSS vars from `themes/*.json`); no hard-coded hex/px in components.
- **C2:** every user-facing action registers a command with a **stable ID** in the command registry; default keybinding + palette entry.
- **C3:** every new setting needs a JSON Schema entry (description, default, enum) — Settings UI + IntelliSense are generated, never hand-written forms.
- **C8 (ADR-009):** every action = one `Intent` reachable from multiple surfaces: command ID (palette/keybinding), CLI grammar (`:` bar in-app + headless `k8x`), deep link `k8x://`; **kubectl typed in the integrated terminal is detected (OSC 133 + `k8x-intent` CliParser) and mapped to UI** ("Open in UI" chips, clickable resource names, mirror for `-f`/`-w`). Terminal detection is read-only passthrough — never modify terminal bytes; secret-output zones are blocked from AI/timeline/persist. All intents go through the same policy/approval/audit (`actor=user:cli` / `user:terminal-map`). Mutate verbs require approval regardless of surface.
- Small inline edits (labels/annotations): plain `input`/`textarea` + K8s key/value validation. **Do not add CodeMirror**; Monaco is only for YAML (DECISIONS #11). Default density: compact (toggle to comfortable).
- Components: copy-in shadcn (Base UI: `render` prop, not `asChild`); compound parts + `data-slot` + `cva`; accept `className`.
- Untrusted content (cluster data, LLM markdown): escape; no `dangerouslySetInnerHTML` (ESLint-enforced); markdown renderer with raw HTML off.
- Tables: virtualized (`getVirtualItems()`), fixed scroll-container height, row height ~32px, URL-synced table state.
- Windows/activities (ADR-010): every activity is a tab movable between zones (main/bottom/right/left); sessions (PTY/logs/port-forward/agent) are owned by Rust `SessionManager` — **never tie session lifetime to a window/tab/webview** (target state). **Interim until the W7 Sessions panel + SessionManager ship (ui-shell §13.3 fallback):** sessions/streams/watches/pending connects are window-scoped — closing a live session tab requires an explicit confirm and stops it; a window reload/destroy stops everything that window started (no orphan background work). Independently of that interim rule, these always hold: small/sparse events route by window label + cluster binding (`WindowManager`), while high-volume streams (terminal bytes, log lines) use a per-view `tauri::ipc::Channel`, never the global event bus; layout persists to `layout.json` **keyed by cluster context/profile** (`layouts["<context>"]`, `layouts["fleet"]`), never by `windowId` (session-scoped only); every window shows the cluster banner. Window commands register command ID + CLI + deep link (C8).
- i18n from day one (EN + VI); error strings follow the template: *what broke + why + next step*.
- Action buttons (DECISIONS #57): prefer icon-only buttons using the in-house `<Icon>` (no icon dependency) on toolbars, Inspector headers, table rows, tabs and panels; each MUST have `aria-label` + `title` tooltip naming the action, a >= 24px hit target and a visible focus ring. Keep a text label (icon optional) for dialog confirm/cancel, destructive actions that need confirmation, empty-state primary CTAs, and anywhere an icon would be ambiguous.

## Config surface (ADR-008)

- User config files: `settings.json` (JSONC), `keybindings.json`, `themes/*.json`, `layout.json`, `snippets/`, `mcp.json`.
- Precedence (later wins): defaults → user → cluster profile → workspace (`.k8x/`) → CLI flags/env → admin policy (if any). Invalid config → keep last good value + actionable error (never crash).

## Commands

```
just check        # gen-types + fmt + clippy -D warnings + nextest + cargo-deny
just gen-types    # regenerate ui/src/lib/bindings.ts from Rust IPC types (tauri-specta)
just ui-check     # tsc + eslint + vitest
just guard        # scripts/ci zone-guard + test-integrity vs origin/main
just kind-up      # test cluster (kubeconfig → ./.tmp/kubeconfig)
just it <name>    # integration tests against kind
```

Known quirk: **no `#[cfg(test)]` targets in `k8x-app`** — test executables linking `tauri` fail to load on Windows (`STATUS_ENTRYPOINT_NOT_FOUND`, tauri-apps/tauri#14580, open). `autotests = false` is set in its Cargo.toml; the TS-bindings export runs as a bin (`just gen-types`). Do not add test targets to `k8x-app` until upstream is fixed; put logic in domain crates and test it there.
