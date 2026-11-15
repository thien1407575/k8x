## ADDED Requirements

### Requirement: Typed user settings file
The system SHALL keep user settings in one per-user JSONC file `settings.json` in the application's local
configuration directory, never inside a `.kube`, `.ssh`, `.aws` or `.gnupg` directory. The file SHALL use flat
root keys and a `settingsVersion` key. Only the keys `workbench.theme` (`auto`, `k8x-dark`, `k8x-light`; default
`auto`), `table.density` (`compact`, `comfortable`; default `compact`) and `confirm.typedDelete` (boolean; default
`true`) SHALL be read or written. The system SHALL never store secrets in this file and SHALL never log setting
values or file content.

#### Scenario: First change creates the file
- **WHEN** no settings file exists and the user selects the dark theme
- **THEN** the directory and `settings.json` are created (owner-only on Unix) containing `settingsVersion` 1 and
  `"workbench.theme": "k8x-dark"`, and no temporary file remains

#### Scenario: Comments survive a change
- **WHEN** the user's file has comments and unknown keys and the user changes the table density
- **THEN** only the `table.density` value changes; every comment and unknown key is kept

### Requirement: Tolerant, safe loading
Loading settings SHALL never fail, crash or write to disk. Unknown keys SHALL be ignored with a warning; an invalid
value SHALL fall back to its default with a warning naming the key but not the value. A file that is not valid
JSONC, nests deeper than 64 levels or exceeds 256 KiB SHALL yield the defaults with a warning, and the next change
SHALL first save the old file as `settings.json.bak`. A file written by a newer version SHALL be read but not
written. A settings file or directory that is a link or writable by other users SHALL be ignored (defaults) and
not written.

#### Scenario: Corrupt file
- **WHEN** `settings.json` contains half-edited JSON
- **THEN** k8x starts with default settings, the Settings panel shows "settings.json is not valid JSONC — defaults
  in use; the next change backs it up to settings.json.bak", and the next change writes a fresh file after copying
  the old bytes to `settings.json.bak`

#### Scenario: Tampered file cannot weaken delete confirmation
- **WHEN** a `settings.json` writable by other users sets `confirm.typedDelete` to false
- **THEN** typed delete confirmation stays on and the Settings panel is read-only with an explanatory warning

### Requirement: Two-way settings across windows
The Settings panel SHALL open with Ctrl+, (Cmd+, on macOS) or the palette command "Open Settings", with or without a
connected cluster. A change SHALL be saved through the typed settings commands and SHALL be applied live in every
open window. A modified setting SHALL be marked "Modified" and SHALL be resettable to its default. No agent path
SHALL change settings.

#### Scenario: Theme follows in another window
- **WHEN** the user switches the theme to Light in one window
- **THEN** every other open k8x window switches to the light theme without a reload

### Requirement: Configurable typed delete confirmation
`confirm.typedDelete` SHALL control whether deleting a resource requires typing `delete` (true) or only Confirm
after the dry-run (false). Turning it off SHALL require an explicit confirmation in the Settings panel. Force delete
SHALL always require typing `force delete`, whatever the setting.

#### Scenario: Typed delete turned off
- **WHEN** the user turns off "Require typing "delete" to confirm deletes", confirms "Turn off", and deletes a pod
- **THEN** the delete dialog shows the dry-run result and enables Confirm without a typed phrase
