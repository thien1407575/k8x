## ADDED Requirements

### Requirement: Namespace subset view
The pods view SHALL accept a namespace subset `-n a,b,c` (2 to 6 distinct valid namespaces) and serve it with one pods watch per namespace on the activity's pinned cluster, merging the rows (de-duplicated by uid) into one table with a Namespace column; it SHALL never fall back to an all-namespaces watch.

#### Scenario: Merged subset
- **WHEN** the user applies `-n web,api,jobs`
- **THEN** the previous watch is closed before any new one is opened, one watch per namespace is opened in that order, and the table shows the pods of all three namespaces with the scope label `Pods · namespaces: web, api, jobs`

#### Scenario: Too many namespaces
- **WHEN** the user applies a `-n` list with 7 distinct namespaces
- **THEN** an inline error names the limit 6 and no watch changes

#### Scenario: Leaving the subset
- **WHEN** the user switches from `-n web,api` to `-n web`
- **THEN** every subset watch is closed and exactly one watch for `web` is opened

### Requirement: Per-namespace failure isolation
A failure of one namespace's watch (an RBAC 403, any fatal API error, or a rejected subscription such as the per-cluster cap) SHALL NOT affect the other namespaces of the subset; the failed namespaces SHALL be listed with their sanitized reason, and the view SHALL fail as a whole only when every namespace failed.

#### Scenario: One forbidden namespace
- **WHEN** the watch for `jobs` fails with 403 while `web` and `api` sync
- **THEN** the rows of `web` and `api` stay visible and live, and a status notice lists `jobs` with the RBAC hint

#### Scenario: Every namespace forbidden
- **WHEN** every namespace of the subset fails
- **THEN** the view shows the failed state like a single watch

### Requirement: Large-list gate over the merged set
The large-list threshold (2000 pods) SHALL apply to the merged subset; above it every subset watch SHALL be closed and the large-list warning shown, and "Load anyway" SHALL reopen every namespace with the gate lifted, up to a merged hard cap of 50 000 rows.

#### Scenario: Merged set too large
- **WHEN** `web` delivers 1000 pods and `api` 1001 pods
- **THEN** the warning shows 2001 against the limit 2000, no subset watch stays open, and "Load anyway" reopens both namespaces with the gate lifted

### Requirement: Opt-in label columns
The filter bar SHALL accept `-L k1,k2` / `--label-columns` (up to 10 distinct label keys) and `--show-labels`, typed or in a pasted command; while either is present the pod watch SHALL request labels, and the table SHALL show one column per key and/or a `Labels` column. Labels SHALL be delivered only to watches that requested them, sanitized, capped (32 labels, key 317 and value 63 characters, 4 KiB per pod) with a truncation flag, with values of secret-looking keys redacted, never logged, and rendered as text only.

#### Scenario: Label columns
- **WHEN** the user applies `-L app` on a pods view
- **THEN** the view resubscribes once requesting labels and shows an `app` column with each pod's value

#### Scenario: Changing keys does not resubscribe
- **WHEN** the user changes `-L app` to `-L tier --show-labels`
- **THEN** no new watch is opened and the `tier` and `Labels` columns appear

#### Scenario: Default watches carry no labels
- **WHEN** no label flag is applied
- **THEN** the watch request does not ask for labels and pod upserts carry no labels field

### Requirement: kubectl round-trip for subsets and labels
"Copy as kubectl" SHALL refuse a namespace subset with a message naming the limitation (never emitting `-A`), and SHALL emit `-L <keys>` and `--show-labels` when present; the internal route SHALL encode a subset as `ns=a,b,c` and decode it through the same checks.

#### Scenario: Copy a subset
- **WHEN** the user clicks "Copy as kubectl" with `-n web,api` applied
- **THEN** nothing is copied and the status explains that kubectl has no namespace-subset form
