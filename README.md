# k8x

A cross-platform desktop IDE for Kubernetes, built with Rust, Tauri 2 and React. It runs on Windows, macOS and Linux.

> **Status: pre-alpha.** The app works day to day against real clusters, but there are no signed releases or auto-updates yet, and settings and layout formats may change without migration. Expect rough edges.

## Why

- **Fast.** Kubernetes calls go straight to the API, with no `kubectl` wrapper. Watches are owned by the Rust backend, and tables are virtualized.
- **Safe by default.** Every write goes through a server-side dry-run or an explicit confirm. Clusters can be flagged read-only. Secrets stay masked until you reveal one key at a time.
- **Keyboard first.** The command palette, kubectl-style filters and k9s-style aliases work alongside the mouse.
- **Your kubeconfig stays yours.** The app only reads your kubeconfig files and never writes to them. Credentials never leave your machine.

## Features

Everything listed here is implemented and merged.

**Clusters and contexts**
- Lists contexts from `KUBECONFIG` (merged with kubectl semantics) or `~/.kube/config`.
- Adds extra kubeconfig files or folders as read-only sources. A file that runs a credential program or weakens TLS is used only after you trust it.
- Supports exec credential plugins, including browser or MFA login, with a Cancel button and a timeout.
- Window per cluster: each window is bound to one context, with its own banner and accent color.
- Safe cluster: a cluster flagged as safe is read-only. Clusters whose name contains a token such as `prod` or `prd` are flagged automatically.

**Browsing**
- Live, virtualized resource tables for every kind the API server offers, including CRDs with their printer columns (via API discovery and the server-side Table API).
- Namespace scope per tab: one namespace, several, or all.
- A filter bar (`/`) that understands kubectl syntax, including `-l`, `--field-selector`, `-n`, `-A`, `--sort-by`, `-L` and `--show-labels`, plus column filters such as `restarts>3` and `age<10m`, and pasted `kubectl get pods …` commands. A "Copy as kubectl" button turns the current filter back into a command.
- Sorting, show/hide columns, multi-select with bulk actions, and status chips for Pods.
- Inspector for every kind, with Overview, YAML, Events, Topology and Related tabs. It has dedicated views for Pods (containers, environment, usage, history), workloads, Services, ConfigMaps and Secrets, RBAC, networking, storage, certificates and Nodes.
- Resource usage from metrics-server (CPU and memory against requests and limits), plus Top views for nodes and pods. CPU history and throttling come from Prometheus when the cluster runs it.
- A topology graph that shows how a workload, its pods and its Services connect.

**Operations**
- Logs viewer: follow and pause, search (text or regex), wrap, timestamps, previous container, container picker, since and tail, and load older lines.
- Terminal panel: a local shell pinned to the window's context and namespace, without exposing credentials, plus exec into pod containers.
- Terminal ⇄ UI: kubectl commands you run in the built-in terminal become links that open the matching view.
- Port-forward from pods and Services, with a list of active forwards and a status-bar badge.
- YAML editing with schema validation and autocomplete (Monaco), a server-side dry-run diff, and a server-side apply that sends exactly the change you reviewed. Field-manager conflicts are shown before anything is forced.
- Multi-document YAML apply with a dry-run first.
- Delete, scale, restart and rollout undo, plus cordon, uncordon and drain for Nodes. Each one has a confirm step and an RBAC check.
- Helm releases: list, values, manifest, history, rollback and uninstall. These use your installed `helm` binary.

**Workbench**
- A command palette (`Ctrl+Shift+P`), a resource-type jump (`Ctrl+P`), a CLI bar (`:`) with k9s aliases (`:po`, `:deploy`, `:svc`, …) and a keyboard shortcut sheet (`?`).
- Tabs across the main area, bottom panel and right sidebar. Tabs support back and forward history, pop-out windows, re-dock and split views.
- Settings UI (`Ctrl+,`) with light, dark and auto themes, table density, and inspector, table, terminal, window, cluster and kubeconfig options.

**Coming soon** (in progress, not merged yet): a resizable bottom dock, flexible table columns, consistent menu and popover dismissal, a namespace picker in the breadcrumb, a key–value layout for the inspector, and more table and log keyboard and mouse shortcuts.

**Planned:** a built-in MCP server so your own AI agents (Claude Code, OpenCode, Codex and others) can read cluster state and drive the running app, plus an agent skill pack. See the [roadmap](ROADMAP.md).

## Screenshots

_Coming soon._

## Install

There are no prebuilt downloads yet. Build the app from source as described below. On Windows, the bundle step produces both an NSIS installer (`.exe`) and an MSI.

### Prerequisites

| Tool | Version |
|---|---|
| Rust | pinned by [`rust-toolchain.toml`](rust-toolchain.toml); rustup installs it automatically |
| Node.js | 22 (the version CI uses) |
| pnpm | a recent release |
| [`just`](https://github.com/casey/just) | any recent release (task runner) |
| `tauri-cli` | exactly 2.12.4: `cargo install tauri-cli --version =2.12.4 --locked` |

Platform requirements:

- **Windows 10/11 (x64):** the MSVC build tools, the WebView2 runtime (preinstalled on Windows 11) and Git for Windows, because the `just` recipes run in Git Bash.
- **macOS 11 or later.**
- **Linux (glibc 2.35 or later, for example Ubuntu 22.04):**
  ```sh
  sudo apt-get install -y build-essential curl wget file libssl-dev libxdo-dev \
    libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev
  ```

### Build

```sh
git clone <this repository>
cd k8x
pnpm -C ui install --frozen-lockfile
just bundle
```

`just bundle` builds release bundles for your OS:

| OS | Output |
|---|---|
| Windows | NSIS `.exe` and `.msi` |
| macOS | `.app` and `.dmg` |
| Linux | `.deb` and `.rpm` |

The bundles land in `target/release/bundle/`. AppImage is not built yet.

Without `just`, run the build directly. Replace `nsis,msi` with `app,dmg` on macOS or `deb,rpm` on Linux:

```sh
cd crates/k8x-app
cargo tauri build --bundles nsis,msi -- --locked
```

### Run in development mode

```sh
pnpm -C ui install
cd crates/k8x-app
cargo tauri dev
```

To look at the UI without a cluster, run `pnpm -C ui dev` and open the printed URL in a browser. Outside the desktop shell, the UI runs on built-in demo data.

## Quick start

1. Start the app. It lists every context from `KUBECONFIG` or `~/.kube/config`.
2. If no contexts are found, click **Add kubeconfig** to add a file or folder. You can also set `KUBECONFIG` and restart the app.
3. Pick a context. The Pods list for the current namespace opens and updates live.
4. Press `/` to filter, for example `-l app=web restarts>0`.
5. Select a row and press `Enter` for the inspector, `l` for logs, `s` for a shell, `y` for YAML or `Shift+F` to port-forward.
6. Press `?` for all keyboard shortcuts, or `Ctrl+Shift+P` (`Cmd+Shift+P` on macOS) for the command palette.

The [user guide](docs/user-guide.md) covers each feature in detail.

### Command-line interface

The workspace also builds a small `k8x` CLI (`cargo run -p k8x-cli -- help`):

```text
k8x contexts [--json]
k8x get pods [-n NS|-A] [-l SEL] [--limit N] [--context CTX] [--json] [--watch]
k8x logs POD [-n NS] [-c C] [--tail N] [-f] [--previous] [--timestamps] [--since SECS] [--context CTX]
k8x schema <resource> [--context CTX] [-n NS]
```

## Documentation

- [User guide](docs/user-guide.md): how to use the app.
- [Roadmap](ROADMAP.md): what is done and what comes next.
- [Security policy](SECURITY.md): how to report a vulnerability.
- [Contributing guide](CONTRIBUTING.md): how to build, test and send a change.
- [Code of conduct](CODE_OF_CONDUCT.md).

## Contributing

The project is early, so please open an issue to discuss a change before sending a pull request. Before you push:

```sh
just check      # Rust: fmt, clippy, tests, cargo-deny
just ui-check   # UI: typecheck, lint, tests
```

Pull requests must not add new dependencies without discussion, and every feature pull request needs a screenshot or short video. The full rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

Please report security issues privately, as described in [SECURITY.md](SECURITY.md). Do not open a public issue.

## License

Licensed under the [Apache License 2.0](LICENSE).
