## MODIFIED Requirements

### Requirement: Detected terminal commands link to the UI
A detected kubectl navigation command SHALL be shown as a link on the command text the user typed (no chip).
Clicking the link SHALL navigate the UI to the command's target and SHALL NOT write to the PTY. Hovering the link
SHALL show a text-only explanation of where the click goes.

#### Scenario: Click syncs the UI
- **WHEN** the pin is applied, the normal buffer is active, and `kubectl get pods -n checkout` is detected
- **THEN** the typed command text is a link, and a plain click calls `onNavigate({kind:"list", resource:"pods", namespace:"checkout", selector:null})`

#### Scenario: Hover explains
- **WHEN** the pointer enters the command link
- **THEN** a tooltip shows `List pods in namespace checkout — click to open in Workloads`, and it hides when the pointer leaves

#### Scenario: Fail closed
- **WHEN** the pin is not applied, the alternate screen is active, or no prompt-end mark (OSC 133;B) precedes the command
- **THEN** no command link is shown

#### Scenario: Keyboard
- **WHEN** `terminal.focusLastChip` is triggered (focusChipToken bump)
- **THEN** the newest command link's target is opened; with no link it is a no-op
