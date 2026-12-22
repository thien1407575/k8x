# Roadmap

The project is **pre-alpha**. This page shows what is done, what is in progress and what is planned. Phases follow the project plan, and the order inside phase 2 was agreed after phase 1 closed. Dates are not committed.

Legend: ✅ Done · 🚧 In progress · 📋 Planned

## Phase 0 — Foundation ✅

- ✅ Rust workspace, Tauri 2 shell and React UI
- ✅ kubeconfig loading and merging (kubectl semantics); context list
- ✅ Connect and disconnect, with server version
- ✅ Live Pods table backed by watches
- ✅ Pod log streaming
- ✅ CLI: `contexts`, `get pods` (list and watch), `logs`, `schema`

## Phase 1 — Usable every day ✅ (mostly)

- ✅ API discovery and a generic table for every kind, including CRDs and printer columns
- ✅ Filter bar with kubectl syntax, column filters, sort, label columns, multi-namespace scope and "Copy as kubectl"
- ✅ Inspector with describe, events and kind-specific views (Pods, workloads, Services, ConfigMaps, Secrets, RBAC, networking, storage, certificates, Nodes)
- ✅ ConfigMap values and Secret keys, with reveal one key at a time and a local audit log
- ✅ Logs viewer (follow, search, wrap, timestamps, previous container, since and tail)
- ✅ Local terminal pinned to the window's context, and exec into pods
- ✅ Port-forward from pods and Services
- ✅ YAML view and edit: Monaco with schema validation, server-side dry-run diff, server-side apply, conflict handling
- ✅ Delete (including cluster-scoped objects), scale and restart, with confirms and RBAC checks
- ✅ Exec credential plugins with browser or MFA login, cancel and timeout
- ✅ Import extra kubeconfig files and folders (read-only, with trust for files that run programs)
- ✅ Safe (read-only) clusters, auto-flagged by name
- ✅ Settings UI and `settings.json`
- ✅ Command registry, command palette, resource-type jump, context and namespace switchers, shortcut sheet
- ✅ Tabs across the main area, bottom panel and right sidebar, with history
- ✅ Window per cluster
- ✅ Resource usage from metrics-server
- ✅ Packaging for Windows (NSIS, MSI), macOS (app, dmg) and Linux (deb, rpm) from source, with a CI build-check workflow for all three platforms
- 📋 User-defined keybindings (`keybindings.json`)
- 📋 Favorites that persist across sessions
- 📋 Credentials kept in the OS keychain

## Phase 2 — Operations

Phase 2 is being delivered in this order:

| Step | Scope | Status |
|---|---|---|
| 2-1 | Workload actions: rollout status and undo, cordon, uncordon and drain | ✅ Done |
| 2-2 | Metrics: Top nodes and pods, Prometheus CPU history and throttling | ✅ Done |
| 2-3 | Terminal ⇄ UI: shell integration, command detection, clickable commands, CLI bar `:`, k9s aliases | ✅ Done |
| 2-4 | Layout: pop-out and re-dock, split main area, saved layout | ✅ Done |
| 2-5 | Helm releases (values, manifest, history, rollback, uninstall), topology graph, multi-document YAML apply | ✅ Done |

UI polish since phase 2:

- ✅ Design refresh, layout fixes, icon buttons and larger click targets
- ✅ Resource list improvements: sorting, column visibility, bulk actions, status chips
- ✅ Unified inspector frame, inspector prefetch for the first pods in a list
- 🚧 Resizable bottom dock and flexible table columns
- 🚧 Consistent dismissal for menus and popovers, and layered `Esc`
- 🚧 Namespace picker in the breadcrumb
- 🚧 Key–value layout for the inspector
- 🚧 More keyboard and mouse shortcuts for tables and logs

Still planned for the end of phase 2 or phase 3:

- 📋 Snippets and templates
- 📋 Extension points for inspector tabs, columns and actions
- 📋 Per-cluster MCP configuration

## Release engineering (runs alongside)

- 📋 Signed installers (Windows Authenticode, macOS Developer ID and notarization)
- 📋 Auto-update with a signed manifest
- 📋 SBOM attached to each release
- 📋 AppImage for Linux
- 📋 Published downloads on GitHub Releases

## Phase 3 — AI agents and extensibility 📋

The app will not ship its own AI agent. Instead, it will work with the agent you already use (Claude Code, OpenCode, Codex, Gemini CLI and others):

- 📋 **MCP server, read-only cluster tools:** get, list, describe, logs, events, usage and discovery, over stdio or localhost HTTP with a token. Each agent session is pinned to one window's context and can never switch clusters. Every call is audited.
- 📋 **App-control tools and an agent skill pack:** an agent can drive the running app (open views, select resources, apply filters, open logs or YAML) without exceeding your permissions. Destructive actions need your approval in the UI.
- 📋 **ACP host:** embed your agent in a chat panel inside the app.
- 📋 Declarative plugins (columns, actions, status rules, aliases) and a local plugin dev mode.
- 📋 Terminal mirroring for `-f`, `-w` and port-forward, and blocking of sensitive areas.

## Phase 4 — Hardening and public beta 📋

- 📋 Performance on very large clusters (10k+ objects)
- 📋 Offline and reconnect behavior
- 📋 Internationalization and accessibility review
- 📋 Opt-in telemetry
- 📋 External security review
- 📋 Public beta

## Phase 5 — General availability 📋

- 📋 Plugin ecosystem: sandboxed host API, capability grants, signed plugins from a registry
- 📋 GitOps read views (Argo CD, Flux)
- 📋 Policy insights (OPA, Kyverno)
- 📋 Cost insights (OpenCost)
- 📋 Drift detection
