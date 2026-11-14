## ADDED Requirements

### Requirement: Route values without control or bidi characters
The pods route codec SHALL reject, after URL decoding and before any filter parsing, every known route parameter whose value contains a C0 control, DEL, a C1 control or a bidirectional embedding, override or isolate character, with one fixed message that never contains the value; unknown parameters SHALL stay ignored.

#### Scenario: Hidden bidi override in a deep link
- **WHEN** a route contains `q=foo%E2%80%AE`
- **THEN** decoding fails with "route contains control or bidirectional characters" and no filter is applied

#### Scenario: Ordinary unicode
- **WHEN** a route contains `q=caf%C3%A9`
- **THEN** it decodes to the local term `café`

### Requirement: Deep link reports truthfully and generically
The `view.showWorkloads` command SHALL report every route decoding failure with the single message "invalid route" (never a decoded value), SHALL report success only when the Pods tab was opened or reused and carries the canonical route, and otherwise SHALL change nothing.

#### Scenario: Too many namespaces from an agent
- **WHEN** an agent dispatches `view.showWorkloads` with route `ns=a,b,c,d,e,f,g`
- **THEN** the result is a failure with message "invalid route", no tab opens and no watch is requested

#### Scenario: Canonical route too long to keep
- **WHEN** an agent dispatches a route of at most 8192 characters whose canonical form is longer than 8192 characters
- **THEN** the result is a failure with message "route is too long to keep on the tab" and no tab opens

### Requirement: Bounded subset opening and close wait
While a namespace-subset run is still opening, the app SHALL keep at most 50 000 buffered pod rows; beyond that it SHALL drop the buffered rows, ignore later ones of that run and show the large-list warning with every subset watch closed. A new watch run SHALL wait at most 5 seconds for closes started outside a run before it proceeds.

#### Scenario: Flood while opening
- **WHEN** one namespace of a subset delivers more than 50 000 rows before the next namespace's watch has opened
- **THEN** the large-list warning shows that count, no pod row is rendered and every subset watch is closed

#### Scenario: Hung close
- **WHEN** closing the previous pods watch never completes and the user opens a Pods tab
- **THEN** the new watch is requested after 5 seconds

### Requirement: Per-tab column visibility and width
Each Pods tab SHALL remember which base columns are hidden (any except Name) and their widths (48–640 px), set from a Columns menu and from resize handles operable by mouse and keyboard; the state SHALL travel with the tab through history, a new tab SHALL start with the default columns, and changing columns SHALL never reopen a watch or change the filter.

#### Scenario: Hide a column
- **WHEN** the user unticks Node in the Columns menu
- **THEN** the Node header and cells disappear and no watch is reopened

#### Scenario: Keyboard resize
- **WHEN** the Restarts resize handle has focus and the user presses ArrowRight
- **THEN** the Restarts column becomes 16 px wider (64 px with Shift)

#### Scenario: Columns follow the tab
- **WHEN** the user hides Node in tab A, opens tab B and presses Alt+←
- **THEN** tab B showed every column and tab A shows its columns without Node again

#### Scenario: Esc clears only the filter
- **WHEN** the user hides IP, applies `-l app=web` and presses Esc
- **THEN** the filter is cleared and IP stays hidden
