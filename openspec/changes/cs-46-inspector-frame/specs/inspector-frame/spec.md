# Spec delta — inspector-frame (CS-46)

## ADDED Requirements

### Requirement: One header
The Inspector header SHALL show an eyebrow `<Kind>` or `<Kind> · <namespace>`, the object name exactly once, and an optional status badge. The kind SHALL be derived from the resource gvr, not from a table-row snapshot.

#### Scenario: Deployment
- **WHEN** the Inspector shows Deployment `web` in namespace `checkout`
- **THEN** the eyebrow reads "Deployment · checkout" and `web` appears once in the header

#### Scenario: cluster-scoped kind after reload
- **WHEN** Node `node-a` opens with no row snapshot
- **THEN** the eyebrow reads "Node"

### Requirement: One close
The right zone SHALL offer one visible close control for the Inspector, in the frame, plus Esc.

#### Scenario: close
- **WHEN** the user presses the frame Close
- **THEN** the inspector tab closes and no second close control is visible in the right zone header

### Requirement: One navigation level
The Inspector SHALL expose a single tablist chosen by the per-kind model: Overview, Topology (only when available), YAML, Events, Related. An Event SHALL expose Overview and YAML only. The section jump bar and the inner Overview/Topology tablist SHALL NOT be rendered.

#### Scenario: Topology unavailable
- **WHEN** a kind has no topology capability
- **THEN** no Topology tab exists

### Requirement: Icon actions and one destructive home
Actions SHALL be icon-only with `aria-label`, tooltip, a hit target of at least 24 px and a visible focus ring (#57). Refresh and Copy name SHALL each appear once. Delete SHALL appear only in the ⋯ menu as a destructive item, keeping #40 typed confirm and #51/#55 disabled-with-reason behaviour.

#### Scenario: no duplicate
- **WHEN** the Inspector opens any kind
- **THEN** exactly one Copy name and one Refresh control exist and no text-labelled Delete/Scale/Restart button is in the header

### Requirement: Per-kind model is a stable interface
`inspectorModelOf` SHALL be pure and return kind, eyebrow, name, badge, actions, menu and tabs. Adding kinds, ids or tabs is non-breaking; renaming or removing existing ids is breaking.

#### Scenario: capability gating
- **WHEN** the host has no scale capability
- **THEN** the model contains no `scale` action

### Requirement: No stale content on retarget
When the object identity (cluster, namespace, target) changes, all per-object UI state SHALL reset: selected tab returns to Overview, topology panel, copy status and loaded body of the previous object are discarded. A tab missing from the new model SHALL never stay selected.

#### Scenario: Deployment to Event
- **WHEN** the Inspector retargets from a Deployment (Topology tab selected) to an Event
- **THEN** only Overview and YAML tabs show, Overview is selected, and no Deployment text remains

### Requirement: Text wraps at word boundaries
Inspector sources SHALL NOT use the `break-all` utility. Prose wraps with `break-words`; a single unbroken token uses `[overflow-wrap:anywhere]`.

#### Scenario: long message
- **WHEN** an event message contains words
- **THEN** words are not split mid-letter

### Requirement: Owner and related links
Where an owner kind resolves to a served resource, the Inspector SHALL render the owner as a link. The Related tab SHALL list `metadata.ownerReferences`.

#### Scenario: Pod owner
- **WHEN** a Pod is controlled by `ReplicaSet/web-7d9f6`
- **THEN** "Controlled by" is a link that opens that ReplicaSet in the Inspector

#### Scenario: unresolvable owner
- **WHEN** the owner kind is not served
- **THEN** it renders as plain text
