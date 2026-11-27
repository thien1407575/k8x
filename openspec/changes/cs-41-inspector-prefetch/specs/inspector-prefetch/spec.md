# inspector-prefetch — spec delta (CS-41)

## ADDED Requirements

### Requirement: Prefetch the first pods of the displayed list
When the pod list of the selected scope (cluster + namespace) first becomes non-empty, the UI SHALL prefetch the pod describe data of the first N rows in the current display order, N defaulting to 20, 0 meaning off, never more than 50.

#### Scenario: display order
- **WHEN** the list is sorted so `pod-29` is first
- **THEN** the prefetched pods are the first 20 rows in that order, not the first 20 by name

#### Scenario: concurrency
- **WHEN** 20 pods are queued
- **THEN** at most 4 describe requests are in flight at any time

#### Scenario: count off
- **WHEN** the count is 0
- **THEN** no describe request is made

### Requirement: No refetch storm
Watcher row updates, re-sorts and filters of the same scope SHALL NOT start new prefetches, and a pod whose cache entry is fresh or in flight SHALL be skipped.

#### Scenario: row update
- **WHEN** the list of the same scope is scheduled again after rows changed
- **THEN** no describe request starts

### Requirement: Scope change cancels
A change of namespace, cluster or window context SHALL drop the queued prefetches; an in-flight request finishes but its result SHALL NOT be cached.

#### Scenario: stale result
- **WHEN** the namespace changes while a request of the old namespace is in flight and then resolves
- **THEN** the cache has no entry for that pod

### Requirement: Cache rules
The cache SHALL be in memory only, keyed by cluster/namespace/pod, expire after 30 s, hold at most 64 entries (least recently used evicted), never store rejections, and never be logged or persisted.

#### Scenario: expiry
- **WHEN** an entry is older than 30 s
- **THEN** opening that pod is a cache miss

#### Scenario: rejection
- **WHEN** a prefetch is rejected
- **THEN** nothing is cached, no toast is shown, and a later schedule or open requests it again

### Requirement: Inspector opens from the cache
Opening the Inspector of a pod with a fresh entry SHALL render its content on the first render and revalidate with exactly one describe call; an in-flight request SHALL be joined, not duplicated.

#### Scenario: fresh hit
- **WHEN** the entry is fresh
- **THEN** no skeleton is shown, the cached fetch time is displayed, and the one revalidation swaps the data in place

#### Scenario: in-flight hit
- **WHEN** the pod is being prefetched
- **THEN** the Inspector awaits the same request and no second network call is made

#### Scenario: miss
- **WHEN** there is no entry
- **THEN** the Inspector behaves exactly as before (skeleton, one load)

### Requirement: Describe only
Only the pod describe SHALL be prefetched. Events, environment, usage, history and pod spec SHALL NOT be prefetched.
