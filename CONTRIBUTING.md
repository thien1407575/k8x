# Contributing to k8x

Thanks for your interest in k8x. The project is early, so please **open an issue to discuss a change before you send a pull request**. Small fixes (typos, obvious bugs) can go straight to a pull request.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues go through the private channel described in [SECURITY.md](SECURITY.md), never a public issue.

## Development setup

You need:

- Rust, pinned by [`rust-toolchain.toml`](rust-toolchain.toml) (rustup installs it automatically);
- Node.js 22 and pnpm (the version is pinned by `packageManager` in [`ui/package.json`](ui/package.json); `corepack enable` picks it up);
- [`just`](https://github.com/casey/just) as the task runner;
- the Tauri 2 system dependencies for your OS (see the Tauri prerequisites guide);
- optionally [`kind`](https://kind.sigs.k8s.io/) and Docker for the integration tests.

`just setup` installs the Rust dev tools (`cargo-nextest`, `cargo-deny`).

## Before you push

```sh
just check      # Rust: fmt, clippy, tests, cargo-deny, regenerated TS bindings
just ui-check   # UI: typecheck, lint, tests
```

Integration tests against a local kind cluster:

```sh
just kind-up
just it            # or: just it <filter>
just kind-down
```

They only run with `K8X_E2E=1`, which `just it` sets; your own `~/.kube/config` is never touched.

## Pull request rules

- Keep a pull request to one topic, and explain what changed and why.
- **No new dependencies** without discussion in the issue first.
- No new `unwrap`, `expect` or `unsafe` on production paths.
- Never log request bodies, auth headers, tokens or Secret values.
- Treat data from the cluster, MCP clients, LLMs and IPC as untrusted: validate it, bound its size, and escape it when rendering.
- Add or update tests with the change. Do not weaken existing tests; if a test must change, say why in the PR.
- Every UI or feature pull request needs a screenshot or a short video (attach it to the PR, do not commit binaries).
- If you used an AI coding tool, say which one in the PR description.

## Protected areas

Some paths (authentication, kubeconfig handling, agent policy and approval, redaction, stores, MCP HTTP, Tauri capabilities, CI and build config) are listed in [`zones.toml`](zones.toml) and [`.github/CODEOWNERS`](.github/CODEOWNERS). Changes there need a maintainer review, and CI runs extra guard checks (`scripts/ci/`). A `test-integrity` finding means a test was loosened or removed; a maintainer reviews it and adds the `integrity-ack` label if the change is justified.

## License

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
