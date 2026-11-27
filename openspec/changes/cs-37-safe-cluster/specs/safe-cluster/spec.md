# Delta: safe-cluster

## ADDED Requirements

### Requirement: Name-based auto-detection
The system SHALL flag a kube context as a safe cluster when `safeCluster.autoDetect` is on (default) and the context name or its kubeconfig cluster name contains a token `prod`, `prd`, `production`, or `prod`/`prd` followed only by digits, after splitting on every non-alphanumeric character, case-insensitively.

#### Scenario: Token in the context name
- **WHEN** the context is `gke_acme_asia_prod-1` or `eks-PRD`
- **THEN** it is safe with source "auto: context name token 'prod'" / "'prd'"

#### Scenario: Token only in the cluster name
- **WHEN** the context is `ops-main` and its kubeconfig cluster is `acme-prd-eu`
- **THEN** it is safe with source "auto: cluster name token 'prd'"

#### Scenario: No substring match
- **WHEN** the name is `product-dev`, `reproduce`, `staging` or `dev-local`
- **THEN** it is not flagged

### Requirement: Manual overrides keyed by context name
The system SHALL store per-context overrides in `settings.json` (`safeCluster.overrides`), never in the kubeconfig, and an override SHALL take precedence over auto-detection. Turning auto-detection off SHALL NOT change overrides.

#### Scenario: Manual off on a prod-named context
- **WHEN** the user turns the flag off for `eks-PRD`
- **THEN** it is writable and the source reads "manual off (name has 'prd')"

#### Scenario: Auto-detect off keeps manual on
- **WHEN** `product-dev` is manually on and the user turns auto-detection off
- **THEN** `product-dev` stays safe and prod-named contexts without an override are not flagged

#### Scenario: Generic settings commands cannot change the flag
- **WHEN** `config_set` or `config_reset` (including reset-all) runs
- **THEN** `safeCluster.*` is unchanged

### Requirement: Backend write guard
Every IPC command that can write to a cluster or open a shell (`resource_manifest_dry_run/apply`, `resource_mutation_prepare/execute`, `node_drain_prepare/execute`, `manifest_docs_dry_run/apply`, `helm_mutation_prepare/execute`, `pod_exec_open`, `terminal_open`) SHALL call the safe cluster guard immediately after resolving the window's cluster and before any lock, ticket lookup or network call, and SHALL return the typed error `safeCluster` when the cluster is safe.

#### Scenario: Write refused
- **WHEN** a delete is prepared or executed on a safe cluster
- **THEN** the command returns `{ kind: "safeCluster", contextName, reason: "flagged" }` and nothing is sent to the cluster

#### Scenario: Reads stay allowed
- **WHEN** the user lists, views YAML, reads logs, port-forwards or reveals a Secret key on a safe cluster
- **THEN** the request proceeds as before

#### Scenario: Fail closed
- **WHEN** `safeCluster.*` in `settings.json` is invalid, or the guard has no state for the context
- **THEN** writes are refused on every cluster with reason `configInvalid` / `unavailable`

### Requirement: Flag-on teardown
When a context becomes safe, the system SHALL close its terminals and pod shells and revoke its pending write tickets; in-flight requests are not recalled.

#### Scenario: Terminal open when the flag turns on
- **WHEN** a terminal on `gke_acme_asia_prod-1` is open and the cluster becomes safe
- **THEN** the terminal closes and shows "Terminal closed: gke_acme_asia_prod-1 is now a safe cluster (read-only). Pod shells for this cluster were closed too."

### Requirement: Audit
Every effective change of a context's flag SHALL append one value-free line `{"ts","event":"cluster.safe.set|cluster.safe.clear","context","via":"manual|reset|autoDetect"}` to `cluster-safe.jsonl` in the audit directory. A change that removes protection SHALL fail if the audit line cannot be written.

#### Scenario: Manual off
- **WHEN** the user turns `eks-PRD` off
- **THEN** the audit gets `{"event":"cluster.safe.clear","context":"eks-PRD","via":"manual"}`

### Requirement: UI shows and explains the flag
The UI SHALL show a bottom-bar item "Safe cluster · read-only" (tag "auto" only when name-detected) that opens Settings › Clusters, and SHALL render every write control disabled with the reason "Safe cluster: read-only. Turn off in Settings › Clusters".

#### Scenario: Disabled action
- **WHEN** the cluster is safe and the user focuses Delete
- **THEN** the control is focusable, dimmed, and described by the reason with a Settings › Clusters link

### Requirement: Agents cannot change the flag
Set and clear SHALL be `agentAllowed: false` and absent from agent tool lists; the safe state MAY be exposed read-only.
