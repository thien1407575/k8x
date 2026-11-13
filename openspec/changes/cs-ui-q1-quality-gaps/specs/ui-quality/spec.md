## ADDED Requirements

### Requirement: Content text is selectable, chrome is not
The UI SHALL let the user select and copy rendered content text (resource names, messages, events, labels, table cells) and SHALL disable text selection only on chrome (buttons, tabs, navigation rails, table headers); masked values SHALL stay masked when selected or copied.

#### Scenario: Copy a pod name from the table
- **WHEN** the user drag-selects a pod name in the pods table and copies it
- **THEN** the clipboard holds the pod name text

#### Scenario: Chrome is not selected
- **WHEN** the user drag-selects across a tab strip or a button
- **THEN** no tab title or button label is selected

### Requirement: Reduced motion keeps non-motion state feedback
When the system requests reduced motion, the UI SHALL stop keyframe animation, smooth scrolling and transitions of position, size and transform, and SHALL keep colour, opacity and focus-ring state changes; it SHALL NOT shorten every duration to near zero.

#### Scenario: Hover with reduced motion
- **WHEN** reduced motion is on and the user hovers a button
- **THEN** its colour still changes and nothing moves

#### Scenario: Loading skeleton with reduced motion
- **WHEN** reduced motion is on and a logs view is loading
- **THEN** the skeleton is shown without shimmer

### Requirement: Built-in k8x-light theme
The UI SHALL provide a k8x-light value for every design token of k8x-dark, select the theme through a `data-theme` attribute on the root element (`k8x-dark` or `k8x-light`), default to following the system colour-scheme preference, and meet WCAG 2.2 AA in both themes (text tokens at least 4.5:1 on every surface and on the rendered status tints; focus ring and scrollbar thumb at least 3:1).

#### Scenario: System prefers light
- **WHEN** the theme preference is `auto` and the system prefers a light colour scheme
- **THEN** the root element carries `data-theme="k8x-light"` and every token resolves to its light value

#### Scenario: System preference changes
- **WHEN** the preference is `auto` and the system switches from light to dark
- **THEN** the root element switches to `data-theme="k8x-dark"` without a reload

#### Scenario: Unknown system preference
- **WHEN** the system colour-scheme preference cannot be read
- **THEN** the dark theme is used

### Requirement: Themed browser surfaces and tabular numbers
Scrollbars, text selection, the caret and the keyboard focus ring SHALL take their colours from design tokens in both themes, and numbers in tables SHALL use tabular figures.

#### Scenario: Focus ring in light theme
- **WHEN** the light theme is active and a control receives keyboard focus
- **THEN** the focus outline uses the accent token with at least 3:1 contrast against the surface

### Requirement: Icons are inline SVG components
The UI SHALL render icons as inline SVG elements authored in the repository (no emoji or unicode glyph used as an icon, no SVG built from strings, no remote reference, no icon dependency), hidden from assistive technology, coloured from tokens, and always accompanied by a text label or an accessible name on the parent control.

#### Scenario: Large-list warning
- **WHEN** the pods scope exceeds the large-list threshold
- **THEN** the warning shows a warning SVG icon hidden from assistive technology next to the text "Too many pods", and no glyph character

#### Scenario: Isolated namespace failure
- **WHEN** one namespace of a namespace subset fails
- **THEN** the failure note shows one error SVG icon and the namespace with its reason as text

#### Scenario: Refresh button name
- **WHEN** a screen reader reads the pods Refresh button
- **THEN** its accessible name is "Refresh" without a glyph
