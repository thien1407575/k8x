## ADDED Requirements

### Requirement: Titlebar settings button
The titlebar SHALL show a Settings button that opens the Settings panel through `workbench.openSettings`
with source `menu`.

#### Scenario: Click opens Settings
- **WHEN** the user clicks the titlebar Settings button
- **THEN** the Settings panel opens

### Requirement: Resizable sidebar
The expanded resource sidebar SHALL be resizable from its right edge by pointer drag and by keyboard, clamped to
180–480 px, default 232 px, kept for the session.

#### Scenario: Keyboard resize
- **WHEN** the resize separator has focus and the user presses ArrowRight
- **THEN** the sidebar is 16 px wider and `aria-valuenow` reports the new width

#### Scenario: Clamp
- **WHEN** a drag or key would pass 180 or 480 px
- **THEN** the width stops at the limit

#### Scenario: Collapsed
- **WHEN** the sidebar is collapsed to its rail
- **THEN** no resize separator is shown
