## ADDED Requirements

### Requirement: Filter text without control or bidi characters
The filter parser SHALL reject any filter text containing a C0 control, DEL, a C1 control or a bidirectional embedding, override or isolate character, with the same fixed message as the route codec, pointing at the first offending character and never echoing it. "Copy as kubectl" SHALL never place a newline or other control character on the clipboard and SHALL NOT fall back to a broader command when the applied filter text cannot be parsed.

#### Scenario: Pasted selector with a control character
- **WHEN** the user presses Enter on `-l app=a<BEL>b`
- **THEN** the filter is not applied and the error reads "route contains control or bidirectional characters" at the offending column

#### Scenario: Unparseable applied filter
- **WHEN** "Copy as kubectl" is used while the applied filter text does not parse
- **THEN** nothing is copied and the status says "cannot build a kubectl command"

### Requirement: Bounded pending batch buffer
While a namespace-subset run is opening, the app SHALL buffer at most 10 000 watch batches in addition to the 50 000 buffered pod rows; beyond either cap it SHALL drop the buffer, ignore later batches of that run and show the large-list warning with every subset watch closed.

#### Scenario: Delete-only flood
- **WHEN** more than 10 000 delete-only batches arrive before the next namespace's watch has opened
- **THEN** the buffer is dropped, the large-list warning shows a count above its limit and no pod row is rendered

### Requirement: Titlebar namespace picker
The titlebar SHALL offer a namespace multi-select, shown while a cluster is connected, that lists only namespaces already known locally (rows in view and tab pins, at most 200), lets the user type a DNS-1123 name that is not listed, allows at most 6 selections, and never sends a request. Choosing exactly one namespace SHALL open or reuse a Pods tab pinned to it; choosing 2 to 6 SHALL write `-n a,b` into the current tab's filter through the same path as typing it. The picker SHALL NOT change the cluster or context and SHALL NOT add a command available to agents.

#### Scenario: Two namespaces
- **WHEN** the user checks `checkout`, types `payments` and applies
- **THEN** the filter shows `-n checkout,payments` (other filter terms kept) and one watch per namespace starts

#### Scenario: Invalid manual name
- **WHEN** the user types `Bad_NS` and presses Add
- **THEN** an alert explains the allowed characters, the name is not added and the typed text is not repeated

### Requirement: Type scale and right-aligned numbers
Component text sizes SHALL come from a fixed rem type-scale token set (`--text-2xs` … `--text-lg`, ratio about 1.125, with line heights), never from ad-hoc pixel literals; numeric columns (pods Restarts, CPU, MEM, Age and server columns of type integer or number) SHALL be right-aligned in header and cells.

#### Scenario: Numeric server column
- **WHEN** a table column has type `integer`
- **THEN** its header and every cell are right-aligned while string columns stay left-aligned
