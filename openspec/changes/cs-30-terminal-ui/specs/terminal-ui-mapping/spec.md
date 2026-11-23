## ADDED Requirements

### Requirement: Trusted command marks
The system SHALL recognise a terminal command boundary, command line and exit code only from OSC 133/633 marks that carry the session's nonce. Marks without the nonce or with a wrong nonce SHALL be dropped and SHALL NOT produce any event, chip or link. The nonce SHALL NOT appear in logs, IPC payloads, error messages or Debug output.

#### Scenario: Forged mark in command output
- **WHEN** a program prints an OSC 133/633 sequence without the session nonce
- **THEN** no command is detected and no chip is shown

### Requirement: Bounded, non-intrusive detection
Detection SHALL be an observer of the PTY byte stream: terminal bytes SHALL reach the terminal unchanged and in order, nothing SHALL be written to the PTY by detection, and detection SHALL NOT block the PTY. Buffers SHALL be bounded (4096-byte OSC payload, 2048-byte command line, 64 tokens). Arbitrary input bytes SHALL NOT cause a panic.

#### Scenario: Unterminated escape sequence
- **WHEN** the stream contains an OSC sequence that never terminates
- **THEN** at most 4096 bytes are buffered and the scanner recovers at the next sequence

### Requirement: Navigation-only command intents
The system SHALL turn a detected `kubectl`, `k`, `oc` or `kubecolor` command line into a navigation intent only for `get`, `describe`, `logs` and `exec`. Every other verb, any shell syntax other than a single pipe, any environment-variable prefix, any unknown flag and any flag that selects a cluster or identity (`--context`, `--kubeconfig`, `--server`, `--token`, `--as`, …) SHALL produce no intent. An intent SHALL NOT carry the raw command line.

#### Scenario: Mutating command
- **WHEN** the user runs `kubectl delete pod web-1`
- **THEN** no "Open in UI" chip is offered

#### Scenario: Command that selects another cluster
- **WHEN** the user runs `kubectl --context prod get pods`
- **THEN** no chip is offered

### Requirement: Open in UI chip
For a detected navigation intent, the terminal SHALL show a chip at the end of the command row while the session's context pin is applied. Activating the chip SHALL open the matching view of this window's bound cluster (resource list, object inspector or logs) and SHALL NOT write to the terminal, execute any command or change the context. When the pin is lost or was never applied the chip SHALL NOT be shown.

#### Scenario: get pods
- **WHEN** the user runs `kubectl get pods -n checkout` and the pin is applied
- **THEN** a chip "Open in Workloads" appears; clicking it shows the pods of `checkout`; the terminal input is untouched

### Requirement: Resource name links
After a detected `get` command finishes, names in the NAME column of its output SHALL become links only when the name exists in a live cache the application already holds for that cluster and namespace. Ctrl/Cmd+click on a link SHALL open the object's inspector. Output of commands on Secrets SHALL NOT be linked. The application SHALL NOT start a watcher to create links.

#### Scenario: Name not in any cache
- **WHEN** a printed name is not in a live cache
- **THEN** it is not a link

### Requirement: CLI bar
The application SHALL provide a one-line CLI bar opened with `:` outside text inputs and the terminal. It SHALL use the same grammar and resolution as the command palette `:` mode and SHALL expand k9s-style resource aliases (for example `dp`, `sec`, `crb`). It SHALL only navigate; it SHALL NOT execute mutations.

#### Scenario: Alias jump
- **WHEN** the user types `:dp` and presses Enter
- **THEN** the Deployments list opens

### Requirement: Local shells only
Shell integration SHALL be added only to local shell sessions at spawn, through spawn arguments, environment and a private per-session script directory. It SHALL NOT be added to pod exec sessions, SHALL NOT modify the user's shell startup files, SHALL NOT change `KUBECONFIG`, and SHALL be skipped for WSL shells.

#### Scenario: Pod exec session
- **WHEN** the user opens a pod exec terminal
- **THEN** no integration script or mark handling is involved
