## ADDED Requirements

### Requirement: Duplicate known keys are corrupt
When the root object of `settings.json` names a known setting key or `settingsVersion` more than once (compared after
escape decoding), the store SHALL treat the file as corrupt: defaults (typed delete ON), one `corrupt` warning,
writable. Duplicate unknown keys SHALL only produce the usual unknown-key warning.

#### Scenario: Two typed-delete entries
- **WHEN** `settings.json` contains `"confirm.typedDelete": true` and later `"confirm.typedDelete": false`
- **THEN** the settings snapshot shows typed delete ON with a `corrupt` warning

#### Scenario: Many duplicates can still be reset
- **WHEN** `settings.json` contains 65 `confirm.typedDelete` entries and the user resets settings
- **THEN** the original file is backed up and a fresh file with defaults is written

### Requirement: Comment-preserving edits accept all parser whitespace
Removing or appending a key SHALL treat as whitespace every character the JSONC parser skips. That covers ASCII space,
tab, LF, CR, VT and FF, plus any Unicode whitespace character. A file the parser accepts SHALL therefore not become
un-editable because of such characters around a comma.

#### Scenario: Non-breaking space before a comma
- **WHEN** a `confirm.typedDelete` entry is followed by U+00A0 and then a comma, and the user resets typed delete
- **THEN** the key is removed, other keys and comments are kept, and the file stays valid

### Requirement: Local settings directory only (Windows)
On Windows, the per-user settings directory SHALL be derived only from a `%LOCALAPPDATA%` path with a drive-letter
prefix, either `C:\…` or `\\?\C:\…`. UNC paths, device paths (`\\.\…`) and other verbatim prefixes SHALL be refused
before any file-system access. A refused path means the store is read-only with defaults.

#### Scenario: Redirected to a network share
- **WHEN** `%LOCALAPPDATA%` is `\\host\share\Local`
- **THEN** no network connection is attempted and settings load as read-only defaults

### Requirement: Link-safe settings writes
A store directory that is a junction or other reparse point SHALL be ignored: defaults, read-only, nothing written
behind it. A hard-linked `settings.json` SHALL be replaced, never written through. If the backup path is occupied
by a directory, writes SHALL fail. The original file stays unchanged and no temporary file is left behind.

#### Scenario: Junction as settings directory
- **WHEN** the settings directory is a junction to another folder containing `"confirm.typedDelete": false`
- **THEN** typed delete stays ON, the store is read-only, and the target folder is never modified
