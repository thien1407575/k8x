## ADDED Requirements

### Requirement: Column filters
The filter bar SHALL accept client-side column filters of the form `[!]<column><op><value>` over the visible pod columns `status`, `name`, `namespace` (alias `ns`), `ready`, `restarts`, `node`, `ip` and `age`, with typed comparison per column, shown as `local` chips and never causing a new subscription.

#### Scenario: Numeric and duration comparisons
- **WHEN** the user applies `restarts>3 age<10m`
- **THEN** only rows with more than 3 restarts AND younger than 10 minutes remain, a `local` chip is shown for each term, and the subscription is unchanged

#### Scenario: Readiness shorthand
- **WHEN** the user applies `ready!=n/n`
- **THEN** only pods whose ready count differs from their container count remain

#### Scenario: Unknown column typo
- **WHEN** the user applies `restart>3`
- **THEN** an inline error names `restart` and lists the valid columns, and the table is unchanged

#### Scenario: Unknown names stay free text
- **WHEN** the user applies `nginx:1.25` or `app=web`
- **THEN** each is treated as a free-text term exactly as before

### Requirement: Sort and output flags
The filter bar SHALL accept `--sort-by` with a whitelisted set of pod JSONPaths (sorting already-loaded rows ascending, nulls last, ties by namespace and name) and `-o wide`, both as `local` conditions; any other sort path or output format SHALL be an inline error.

#### Scenario: Sort by creation time
- **WHEN** the user applies `--sort-by=.metadata.creationTimestamp`
- **THEN** rows are ordered oldest first without resubscribing

#### Scenario: Unsupported sort path
- **WHEN** the user applies `--sort-by=.status.phase`
- **THEN** an inline error names `--sort-by` and lists the supported paths

### Requirement: Paste a kubectl get command
The filter bar SHALL accept a pasted `kubectl get pods …` command (also `kubecolor`, `oc`, `k get`) by parsing its text only — never executing it — extracting scope, selectors, sort, `-o wide` and a single pod name, and dropping watch/output/connection/credential flags by name with a visible notice that never shows their values.

#### Scenario: Paste a full command
- **WHEN** the user pastes `kubectl get pods -n web -l app=api -w --context other` and presses Enter
- **THEN** the view resubscribes on its pinned cluster with namespace `web` and selector `app=api`, and a notice lists `-w` and `--context` as ignored without showing `other`

#### Scenario: Shell syntax
- **WHEN** the pasted text contains a pipe, `;`, `&&`, redirection, backticks or `$(`
- **THEN** an inline error at that position says commands are never run, and nothing is applied

#### Scenario: Other verbs or kinds
- **WHEN** the pasted command is not `get` or not about pods
- **THEN** an inline error explains that only `kubectl get pods …` can be pasted here

### Requirement: Copy as kubectl
The pods view SHALL offer "Copy as kubectl", writing to the clipboard the `kubectl get pods` command equivalent to the applied server-side filter, sort and output on the activity's pinned context and namespace, with every value shell-quoted, refusing values with control characters, and reporting local-only conditions that have no kubectl equivalent.

#### Scenario: Copy a mixed filter
- **WHEN** the filter `-l app=web restarts>3` is applied on context `prod-eu-west`, namespace `checkout`, and the user clicks Copy as kubectl
- **THEN** the clipboard receives `kubectl get pods --context prod-eu-west -n checkout -l app=web` and the status says `restarts>3` was not included

#### Scenario: Hostile context name
- **WHEN** the pinned context name contains a newline
- **THEN** no command is written to the clipboard and a status message explains why

### Requirement: Filter route codec
The system SHALL encode an applied filter as internal route parameters `ns`, `l`, `fs`, `sort`, `o`, `q` and decode untrusted route parameters back through the same parser and limits, such that any typed filter round-trips unchanged.

#### Scenario: Round trip
- **WHEN** a filter such as `-n web -l app=api --sort-by=.metadata.name restarts>3` is encoded and decoded
- **THEN** the decoded filter equals the original

#### Scenario: Smuggled server part
- **WHEN** a route carries a flag inside `q`, a duplicated parameter or exceeds 8192 characters
- **THEN** decoding fails with an error and nothing is applied
