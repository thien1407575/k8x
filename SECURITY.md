# Security Policy

## Reporting a vulnerability

**Do not** open a public issue for a security vulnerability.

Use **GitHub Private Vulnerability Reporting**: open the repository's *Security* tab and choose *Report a vulnerability*. The report stays private between you and the maintainers until a fix is published.

Please include:

- the k8x version (or commit) and your operating system;
- a description of the issue;
- steps to reproduce, or a proof of concept;
- the impact you expect.

## Response targets

| Step | Target |
|---|---|
| Acknowledge the report | 72 hours |
| Initial severity assessment | 7 days |
| Fix for Critical issues | 7 days after confirmation |
| Fix for High issues | 30 days |
| Medium / Low | next release |

We publish a GitHub Security Advisory (and request a CVE when appropriate), and credit the reporter if they agree.

## Scope

In scope: the k8x desktop app, the `k8x` CLI, the MCP server (`k8x mcp serve`), the ACP bridge, the auto-update mechanism, and official release artifacts.

Of particular interest: leaks of kubeconfig contents, tokens or Secret values; bypassing the agent policy or approval step; prompt injection that leads to a write operation; MCP HTTP issues (authentication, Origin/Host checks, DNS rebinding); escaping the Tauri capability set or CSP; and supply-chain issues in release builds.

Out of scope: vulnerabilities in the Kubernetes API server or in your cluster itself; attacks that already require administrator access to the local machine.

## Supported versions

Before 1.0, only the latest release receives security fixes.
