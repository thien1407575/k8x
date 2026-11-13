## ADDED Requirements

### Requirement: Local shell pinned to the window context (best-effort)
The system SHALL open a local interactive shell in the bottom panel pinned to the window's kube context and namespace by running the shell with `KUBECONFIG=<overlay><sep><user's KUBECONFIG list or default path>` set only on the shell process (`;` on Windows, `:` elsewhere). The overlay SHALL contain only `apiVersion`, `kind`, `current-context` and ONE context entry copied verbatim (cluster, user, extensions) from the context of the same name in the user's merged kubeconfig; only the namespace MAY differ. The system SHALL never write clusters, users or credentials to disk, never modify the user's kubeconfig itself, and never change its own process environment. The pin is best-effort and SHALL never be described as isolation.

#### Scenario: kubectl in the terminal sees the pin
- **WHEN** the user opens a terminal in a window connected to context `C` with namespace `N`
- **THEN** `kubectl config current-context` prints `C` and `kubectl config view --minify` shows namespace `N`

#### Scenario: use-context stays out of the user's file
- **WHEN** the user runs `kubectl config use-context <other>` in the terminal
- **THEN** the user's kubeconfig file is byte-identical, the window's context is unchanged, and the terminal shows `Context changed in terminal` with the new context

#### Scenario: Unknown context or injected name is refused
- **WHEN** the webview asks to open a terminal for a context that is not in the kubeconfig, a name containing control/newline characters, or a namespace that is not a DNS-1123 label
- **THEN** no overlay is written, no shell is spawned and a validation error is shown

### Requirement: Overlay storage and cleanup
Overlays SHALL be stored in a per-user local application directory (Windows `%LOCALAPPDATA%\k8x\term`, Linux `$XDG_RUNTIME_DIR/k8x/term` else `~/.local/state/k8x/term`, macOS `~/Library/Caches/k8x/term`; never a shared temp dir), in a per-instance sub-directory guarded by a held lock, created with `create_new` and owner-only permissions (0700/0600 on Unix, inherited profile ACL on Windows). An overlay SHALL be deleted only after the shell process exited; a startup sweep SHALL delete overlay and `*.lock` files of dead instances only, without following symlinks or recursing.

#### Scenario: Crash leftovers are swept
- **WHEN** k8x starts after a crash left overlays of a dead instance
- **THEN** those files are deleted and overlays of another running k8x instance are kept

### Requirement: Pin loss is detected and shown
The system SHALL poll each overlay and SHALL show a banner when the pin is lost or not applied: overlay removed, overlay unreadable, `current-context` unset, context/namespace switched inside the terminal, or a WSL shell (which does not inherit `KUBECONFIG`). Read-back of the overlay SHALL be capped (64 KiB), SHALL extract only `current-context` and its namespace, and SHALL never become app, window or agent state.

#### Scenario: Overlay deleted while the shell runs
- **WHEN** the overlay file is deleted while the terminal is open
- **THEN** the terminal shows `Pin lost` within a few seconds

### Requirement: User-facing pin documentation
The terminal SHALL offer an "About terminal pinning" disclosure stating that the pin is best-effort, listing the `kubectl config` commands that still edit the user's kubeconfig (`set-context`/`set-credentials` on entries defined in the user's file, `rename-context`, `unset current-context` drops the pin), that kubectl is verified, helm and k9s are expected to work, other clients (e.g. the Python client) are untested, and kubectx fails closed with multiple kubeconfig files; and that credentials typed with `set-credentials` stay in the overlay until the session ends and may be captured by backups.

### Requirement: Terminal is not available to agents
The command `workbench.toggleTerminal` SHALL be refused for the `agent` source (`agentAllowed: false`) and SHALL take no context, cluster or kubeconfig argument.
