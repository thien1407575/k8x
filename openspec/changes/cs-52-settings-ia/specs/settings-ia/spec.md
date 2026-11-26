# settings-ia — spec delta (CS-52)

## ADDED Requirements

### Requirement: Settings has a section nav and search
The Settings dialog SHALL show a left `nav` (accessible name "Settings sections") listing only the rendered sections, a search input (accessible name "Search settings") in the header, and every section as a `<section>` with a real `<h3>` heading. All sections stay mounted in one scroll pane.

#### Scenario: Nav lists the sections in DOM order
- **WHEN** the dialog opens without `showWindowsShell` and without `safeClusters`
- **THEN** the nav buttons are Appearance, Safety, Inspector, Table, Window in that order, and each has a matching `h3`

#### Scenario: Nav scrolls and marks the active section
- **WHEN** the user activates the "Inspector" nav button
- **THEN** the Inspector section is scrolled into view and that button has `aria-current="true"`

### Requirement: Search filters rows by label and hint, highlighted as text
Search SHALL match case-insensitively on a row's label and hint, hide non-matching rows and empty sections (`hidden`), and wrap matches in `<mark>` as React text nodes. The query SHALL never be interpreted as a regex or markup. With no match, a `role="status"` line "No settings match “<query>”." SHALL show.

#### Scenario: Filter and highlight
- **WHEN** the user types "density"
- **THEN** "Table density" stays visible with "density" inside a `<mark>`, "Theme" and the Inspector section are hidden

#### Scenario: Hostile query
- **WHEN** the query is `(` or `<img onerror=x>`
- **THEN** nothing throws and no element is injected

#### Scenario: Escape clears before it closes
- **WHEN** the query is non-empty and the user presses Escape
- **THEN** the query clears and the dialog stays open; a second Escape closes it

### Requirement: Existing keys, labels and focus rules are unchanged
The dialog SHALL render the same setting keys with the same accessible names (`SETTING_LABELS`), add no key, and keep initial focus on the Theme select (Close when read-only). Tab SHALL cycle inside the dialog and skip elements inside `[hidden]`. "On cluster switch" SHALL remain the last control when no `safeClusters` is passed.

### Requirement: Consistent rows and switches
Each setting row SHALL expose `data-testid="setting-row-<key>"`, place its hint inside the row, and align controls in one fixed-width column with a fixed slot for "Modified" and Reset. Boolean rows SHALL be native checkboxes styled as switches (`data-switch="true"`). The Tab colors rows SHALL NOT render a swatch.

#### Scenario: Hint lives in its row
- **WHEN** the dialog renders
- **THEN** the force-delete hint text is inside `setting-row-confirm.typedDelete` and the checkbox is still described by it

### Requirement: An unbound window says "No cluster" once and offers a CTA
When the window has no pinned cluster, the text "No cluster" SHALL appear exactly once (the titlebar status pill). The main area SHALL show, by context list state:
- loading (`null`): a `role="status"` "Loading contexts…" and nothing else;
- one or more contexts: `h1` "Connect to a cluster" and a button "Choose a context" that focuses the titlebar context picker without connecting;
- none: `h1` "No Kubernetes contexts found" and a button "Reload contexts" that re-lists contexts.

#### Scenario: Choose a context
- **WHEN** the user presses "Choose a context"
- **THEN** the `context-picker` select has focus and no connection starts

#### Scenario: Reload with no contexts
- **WHEN** the list is empty and the user presses "Reload contexts"
- **THEN** `listContexts` is called once more

#### Scenario: No false empty state while loading
- **WHEN** `listContexts` has not resolved
- **THEN** neither "Connect to a cluster" nor "No Kubernetes contexts found" nor any CTA is shown
