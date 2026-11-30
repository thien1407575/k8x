## ADDED Requirements

### Requirement: Colour marks only abnormal state
The UI SHALL render healthy and neutral resource status as default-coloured text with a status dot, and SHALL use warning or error colour only for abnormal state; a pod with more than 2 restarts SHALL show its restart count in the error colour; error rows SHALL NOT carry a background tint. Status SHALL never be conveyed by colour alone.

#### Scenario: Healthy pod
- **WHEN** a pod is Running with 0 restarts
- **THEN** its status is neutral text with a dot and its restarts are not red

#### Scenario: Crash looping pod
- **WHEN** a pod is CrashLoopBackOff with 7 restarts
- **THEN** the status text and the restart count are red and the row has no tint

### Requirement: Each piece of information appears once
The Pods view header SHALL show the title, the count and the live state only; a single-namespace scope SHALL NOT be repeated as a header line, while a multi-namespace subset SHALL still be listed. The live state SHALL be neutral unless it is abnormal. An idle bulk-action slot SHALL keep its reserved height without visible text.

#### Scenario: Single namespace
- **WHEN** the Pods view shows one namespace
- **THEN** no scope line is rendered and Live is a neutral dot and text

#### Scenario: Reconnecting
- **WHEN** the watch is reconnecting
- **THEN** the live state is shown in the warning colour

### Requirement: One alignment grid
Table headers and cells SHALL share the same horizontal padding; numeric columns SHALL be right-aligned with tabular numerals in header and cells; a missing value SHALL use the single shared nil glyph.

#### Scenario: Sortable header
- **WHEN** a column header is sortable
- **THEN** its label starts at the same x as its cells

### Requirement: Quiet chrome
Icon buttons in dense surfaces SHALL be borderless with a hover fill; row actions SHALL be visible on row hover, selection or keyboard focus, SHALL remain keyboard reachable and at least 24px, and SHALL never be fully hidden. The Inspector SHALL not nest bordered cards; the resource name SHALL wrap rather than be truncated.

#### Scenario: Keyboard user
- **WHEN** focus enters a row action
- **THEN** the action is fully visible with a focus ring

### Requirement: Accessible tokens in both themes
Every text token SHALL keep a contrast ratio of at least 4.5:1 on the bg, bg2, panel and panel2 surfaces in both k8x-dark and k8x-light; the focus ring, the 24px minimum target and the reduced-motion behaviour SHALL be unchanged.

#### Scenario: Light theme
- **WHEN** the light theme is active
- **THEN** every text token passes AA on all four surfaces
