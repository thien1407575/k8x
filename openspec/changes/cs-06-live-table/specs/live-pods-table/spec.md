## ADDED Requirements

### Requirement: Live pods subscription
The system SHALL stream pod rows for a connected cluster and a namespace scope (one namespace or all namespaces) from a Rust-owned watcher to the invoking window as `watch-batch` events, delivering the initial list as a bracketed resync (`resyncStart`, upserts, `resyncDone`) followed by incremental `upsert`/`delete` deltas keyed by pod `uid`.

#### Scenario: Initial sync then live updates
- **WHEN** the UI calls `resource_watch_pods` for a connected cluster and namespace
- **THEN** it receives a subscription id, then batches carrying `resyncStart`, one `upsert` per existing pod, `resyncDone` and status `live`
- **AND** later pod changes arrive as `upsert`/`delete` deltas without any reload

#### Scenario: Relist after 410 Gone
- **WHEN** the watch expires and the watcher relists
- **THEN** the relist is bracketed by `resyncStart`/`resyncDone` and the UI replaces its rows with the relisted set, dropping pods that vanished meanwhile

#### Scenario: Transient connection loss
- **WHEN** the watcher hits a transient error
- **THEN** the batch status becomes `reconnecting` with the attempt count, the table keeps its rows marked stale, the banner shows `Reconnecting… (retry N)`, and status returns to `live` after recovery

#### Scenario: Unsubscribe and disconnect stop the watch
- **WHEN** the UI calls `resource_unwatch` (any number of times) or the cluster is disconnected
- **THEN** the Rust watch task stops and no further batches are delivered to the view for that subscription

#### Scenario: Batches for another cluster or subscription are ignored
- **WHEN** a `watch-batch` arrives whose `clusterId` or `subscriptionId` does not match the view
- **THEN** the view ignores it

### Requirement: Bounded live data
The system SHALL bound memory and rendering cost of live tables: coalesce deltas per pod uid (at most one batch per 50 ms, at most 500 deltas per batch), use bounded channels, cap subscriptions per cluster, cap rows per subscription, and virtualize table rows in the DOM.

#### Scenario: Large list gate (UXR-10)
- **WHEN** a subscription's scope holds more than 2000 pods and the user has not chosen "Load anyway"
- **THEN** no watch is started, status `tooLarge` reports the count and the limit, and the UI shows a warning suggesting `-n`/`-l`/`--field-selector` with a "Load anyway" action

#### Scenario: Virtualized rendering
- **WHEN** the table holds 5000 rows
- **THEN** fewer than 100 row elements are in the DOM and the table announces the total row count

### Requirement: Filter bar with kubectl syntax
The system SHALL provide a `/` filter bar on the pods table that accepts free text, `/regex/` and `!` negation applied locally over visible columns, and kubectl flags `-l`/`--selector`, `--field-selector`, `-n`/`--namespace`, `-A`/`--all-namespaces` pushed to the API server, showing each active condition as a chip marked `server` or `local`.

#### Scenario: Local text filter
- **WHEN** the user types `!crashloop` and presses Enter
- **THEN** rows whose visible columns contain "crashloop" (case-insensitive) are hidden, a `local` chip appears, and no new subscription is made

#### Scenario: Server-side selector
- **WHEN** the user applies `-l app=web --field-selector status.phase!=Running`
- **THEN** the previous subscription is unwatched, a new one is made with those selectors, `server` chips appear, and the old rows stay visible until the new subscription synchronizes

#### Scenario: Syntax error does not clear the table
- **WHEN** the user applies `-l env in (prod`
- **THEN** an error with its column position is shown under the input, the table and the subscription are unchanged

#### Scenario: Apiserver rejects a selector
- **WHEN** the API server rejects a selector with 400
- **THEN** a sanitized message (no response body, no echo of server text) is shown under the filter input and the previous rows remain visible

#### Scenario: Unsafe regex
- **WHEN** the user enters a regex with nested unbounded quantifiers such as `/(a+)+$/` or longer than 256 characters
- **THEN** it is rejected as a parse error and never executed

#### Scenario: Unsupported kubectl flags
- **WHEN** the user enters a kubectl flag outside the CS-06 grammar (e.g. `--sort-by`, `-L`, `-o`)
- **THEN** an "unsupported flag" error names the flag; the text is never executed or passed to a shell

#### Scenario: Clear filter
- **WHEN** the user presses Esc in the filter input
- **THEN** the filter and its chips are cleared and, if a server part was active, the view resubscribes without selectors

### Requirement: IPC boundary validation for watches
The system SHALL validate every `resource_watch_pods` / `resource_unwatch` argument at the Rust boundary before any API request: namespace as an RFC 1123 label, selectors non-blank, at most 4096 bytes and free of control characters, no namespace together with all-namespaces, cluster already connected (never auto-connect), and a per-cluster subscription cap.

#### Scenario: Path-injection namespace
- **WHEN** a watch is requested with namespace `default/secrets?`
- **THEN** it is rejected as `invalid` without contacting the API server

#### Scenario: Oversized selector
- **WHEN** a selector longer than 4096 bytes is sent
- **THEN** it is rejected as `invalid`, naming the field and not echoing the value

### Requirement: Table density toggle
The pods table SHALL default to compact density and offer a non-persistent toggle to comfortable density.

#### Scenario: Toggle density
- **WHEN** the user activates the density toggle
- **THEN** the table switches between compact and comfortable rows for the current session only
