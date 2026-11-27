# Delta: icon-actions

## ADDED Requirements

### Requirement: Icon-only action buttons carry a name and a tooltip
Every action button rendered without visible text SHALL have a non-empty `aria-label` that names the action, a `title` tooltip (the label, plus the shortcut in parentheses when one exists), a hit target of at least 24 by 24 CSS pixels, and a visible `focus-visible` ring.

#### Scenario: Name and tooltip
- **WHEN** the Inspector header renders its Copy name button
- **THEN** it is a `<button type="button">` with `aria-label="Copy name"`, `title="Copy name"`, no text node, and one `svg[data-icon="copy"][aria-hidden="true"]`

#### Scenario: Shortcut in the tooltip
- **WHEN** an icon-only button is given the shortcut `Ctrl+Shift+N`
- **THEN** its `title` is `"<label> (Ctrl+Shift+N)"` and its `aria-label` is still just `"<label>"`

#### Scenario: Hit target and focus ring
- **WHEN** any icon-only `IconButton` renders
- **THEN** its class list contains `h-6`, `w-6`, `focus-visible:ring-2` and `focus-visible:ring-accent`

### Requirement: Accessible names are preserved
A converted button SHALL keep the exact accessible name it had as visible text, so assistive technology and `getByRole("button", { name })` see the same name before and after. State-dependent names (`Copy address`, `Copied`, `Copy failed`) SHALL stay state-dependent; toggle buttons SHALL keep one constant name and expose state through `aria-pressed`.

#### Scenario: Role query unchanged
- **WHEN** the Refresh button of the pods toolbar becomes icon-only
- **THEN** `getByRole("button", { name: "Refresh" })` still finds it

#### Scenario: Copy state names
- **WHEN** the user copies a forward address and the clipboard write succeeds
- **THEN** the button's name becomes `Copied`; when it is refused the name becomes `Copy failed`

### Requirement: Text is kept where icons mislead or the action is consequential
Dialog confirm and cancel buttons, error and empty-state call-to-action buttons, destructive or confirm-path launchers (Uninstall…, Rollback…, Drain…, Cordon…, Undo to, Apply, Review, Dry-run, bulk bar actions), menu items, column-header sorts, navigation tabs, disclosure toggles, link-style buttons, buttons labelled with cluster data and state or notice pills SHALL keep their visible text. Launchers that open a cluster-changing confirmation (Delete…, Scale…, Restart…) MAY add an icon but SHALL keep their text.

#### Scenario: Retry keeps its text
- **WHEN** a panel shows a load error
- **THEN** its Retry button still has the visible text `Retry`

#### Scenario: Delete keeps its text
- **WHEN** a deployment row offers Delete…
- **THEN** its button contains `svg[data-icon="delete"]` and its `textContent` is `Delete…`

### Requirement: Safe-cluster gate is preserved on converted controls
A converted write control SHALL keep the DECISIONS #55 behaviour: `aria-disabled="true"` instead of native `disabled`, `aria-describedby` pointing at the shared reason line, activation does nothing except the polite announcement, and the dashed disabled style. The accessible name SHALL remain the action name, never the reason text.

#### Scenario: Gated icon button
- **WHEN** a safe cluster gates an `IconButton`
- **THEN** it has `aria-disabled="true"`, `aria-describedby` equal to the reason id, no native `disabled`, its `onClick` is not called on click, `nudge` is, and `aria-label` is unchanged

#### Scenario: Native disabled wins
- **WHEN** an access check is pending and the cluster is also safe
- **THEN** the button is natively `disabled` and neither handler runs

### Requirement: Icons stay inside the in-house contract
New icons SHALL be authored as JSX in `Icon.tsx` under the frozen cs-ui-q1 contract (16x16 viewBox, `currentColor` or `none` only, `aria-hidden`, no strings, no `href`, no `<use>`, no dependency), each with a distinct drawing, and SHALL NOT be copied from any third-party icon set.

#### Scenario: New names render under the contract
- **WHEN** each of the 25 new names is rendered
- **THEN** the svg passes the same contract assertions as the original 13 names
