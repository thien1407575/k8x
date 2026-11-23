## ADDED Requirements

### Requirement: Extra kubeconfig sources by reference
The system SHALL let the user add kubeconfig files and folders as extra sources. A source SHALL be stored as a path reference only; the system SHALL NOT copy, edit, move or delete a source file, and SHALL NOT change any `current-context` (DECISIONS #29). Removing a source SHALL remove the reference only.

#### Scenario: Add a file
- **WHEN** the user adds the absolute path of a readable kubeconfig file
- **THEN** its contexts appear in the context picker and the file on disk is unchanged

#### Scenario: Remove a source
- **WHEN** the user removes a source
- **THEN** its contexts leave the picker and the file still exists with the same content

### Requirement: Merge order and duplicate names
The system SHALL read base files first (`KUBECONFIG`, or `~/.kube/config` when empty) and extra sources after them in the order the user added them. The first definition of a context name SHALL win (kubectl semantics). A context hidden by an earlier definition SHALL be listed in a warning that names the context, the hidden file and the winning file.

#### Scenario: Same context name in two files
- **WHEN** `prod` is defined in `config` and again in `prod.yaml`
- **THEN** the picker shows one `prod` from `config` and the warning says `prod in prod.yaml is hidden by config`

### Requirement: Folder sources
A folder source SHALL be read non-recursively. It SHALL examine at most 100 entries in byte-wise file-name order, skip sub-directories and names that start with a dot, never follow a symbolic link, and read at most 1 MiB per file. A file that cannot be used SHALL be shown with its path and a reason; it SHALL NOT stop the other files from loading.

#### Scenario: Mixed folder
- **WHEN** a folder holds one valid file, one invalid file and one file larger than 1 MiB
- **THEN** the valid file's contexts load and the other two are listed with the reasons "invalid" and "too large"

#### Scenario: More than 100 entries
- **WHEN** a folder holds 101 files
- **THEN** the first 100 are read and the page states that only the first 100 files were read

### Requirement: Source shown per context
Every context loaded by the new loader SHALL carry the path of the file that defined it. The picker SHALL show the source file name after the context name only for contexts of an extra source; contexts of base files SHALL keep today's label.

#### Scenario: Picker label
- **WHEN** `dev` comes from `~/.kube/config` and `prod` from the added file `prod.yaml`
- **THEN** the picker lists `dev` and `prod — prod.yaml`

### Requirement: Unavailable sources
A source whose file or folder cannot be read SHALL stay in the Settings list with its reason. Contexts that came from it SHALL stay visible in the picker, marked unavailable and not selectable, until the user removes the source or it becomes readable again. A window that is already connected SHALL keep its connection.

#### Scenario: File deleted
- **WHEN** an added file is deleted while k8x is open and the window regains focus
- **THEN** the source row shows "File not found" and its contexts show as unavailable

### Requirement: No credential data and no file content leave the kubeconfig module
Context lists, source reports, warnings, errors, logs and debug output SHALL contain names, server URLs, paths and static reason text only. They SHALL NOT contain tokens, keys, certificate data or any excerpt of a file.

#### Scenario: Invalid file
- **WHEN** an added file is not valid YAML and contains a token
- **THEN** its report shows the path and the status `invalid`, and no part of its content appears in any output

### Requirement: Terminal sees the same contexts
The terminal `KUBECONFIG` list SHALL contain the credential-free overlay first, then the base files, then every readable file of every extra source (folders expanded), without duplicates. Unreadable files SHALL NOT be passed to the shell.

#### Scenario: Terminal after adding a folder
- **WHEN** a folder with two valid files and one invalid file is added and a terminal is opened
- **THEN** `KUBECONFIG` lists the overlay, the base files and the two valid files

### Requirement: Connect uses the merged kubeconfig
Connecting to a context SHALL read the same merged kubeconfig the picker listed, so every listed and available context can be connected or pinned.

#### Scenario: Connect to an added context
- **WHEN** the user selects `prod — prod.yaml`
- **THEN** the connection uses that file's cluster and user, and a terminal can pin the context

### Requirement: Only the user manages sources
Adding, removing, listing and pasting sources SHALL be available to the user only. No MCP tool, ACP session, agent command or policy rule SHALL name or reach these operations, and the commands SHALL NOT be callable by an agent (DECISIONS #34).

#### Scenario: Agent surface
- **WHEN** the agent crates are searched for the source-management commands or the settings key
- **THEN** none is found

### Requirement: Source paths are validated
A source path SHALL be absolute, at most 1024 characters, free of control characters and `..` segments, and not inside `.ssh`, `.aws` or `.gnupg`. On Windows only drive-letter paths SHALL be accepted; network, device and drive-relative paths SHALL be refused. A refusal SHALL NOT echo the path.

#### Scenario: Network path
- **WHEN** the user enters `\\server\share\kubeconfig`
- **THEN** the field shows "Network paths are not supported" and nothing is saved

### Requirement: Paste creates one new owner-only file
Pasting a kubeconfig SHALL validate the text, then create ONE new file at an absolute path the user typed, readable only by its owner, and never overwrite or follow a link at that path. The file's bytes SHALL equal the pasted text, and the new file SHALL then be added as a file source. The pasted text SHALL NOT be logged or echoed in an error.

#### Scenario: Target exists
- **WHEN** the user pastes a kubeconfig and chooses a path where a file already exists
- **THEN** nothing is written, the existing file is unchanged and the form says the file already exists

### Requirement: Settings keep the user's sources
The source list SHALL live in the user's settings file under a key that the generic settings commands cannot set or reset. "Reset all settings" SHALL keep the sources.

#### Scenario: Reset all settings
- **WHEN** the user resets all settings
- **THEN** the added sources are still listed
