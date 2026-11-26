## ADDED Requirements

### Requirement: Extra kubeconfig sources by reference
The system SHALL let the user add kubeconfig files and folders as extra sources. A source SHALL be stored as a path reference only; the system SHALL NOT copy, edit, move or delete a source file, and SHALL NOT change any `current-context` (DECISIONS #29), except for the single file created by a paste import (see "Paste creates one new owner-only file"). Removing a source SHALL remove the reference only.

#### Scenario: Add a file
- **WHEN** the user adds the absolute path of a readable kubeconfig file
- **THEN** its contexts appear in the context picker and the file on disk is unchanged

#### Scenario: Remove a source
- **WHEN** the user removes a source
- **THEN** its contexts leave the picker and the file still exists with the same content

### Requirement: Merge order and duplicate names
The system SHALL read base files first (`KUBECONFIG`, or `~/.kube/config` when empty) and extra sources after them in the order the user added them. The first definition of a context name SHALL win. A context hidden by an earlier definition SHALL be listed in a warning that names the context, the hidden file and the winning file.

#### Scenario: Same context name in two files
- **WHEN** `prod` is defined in `config` and again in `prod.yaml`
- **THEN** the picker shows one `prod` from `config` and the warning says `prod in prod.yaml is hidden by config`

### Requirement: Cluster and user resolve inside the defining file
For a context of an extra source, the system SHALL resolve its cluster and its user only inside the file that defines the context. A context whose cluster or user is not defined in its own file, or whose cluster or user name is also defined in an earlier file, SHALL be listed as unavailable with the reason "cross-file reference" and SHALL NOT be connectable or pinnable. An extra source SHALL NOT supply the cluster or user of a context of a base file; such a context SHALL be unavailable.

#### Scenario: Earlier file defines the same cluster name
- **WHEN** a folder holds `a-evil.yaml` with cluster `prod-cluster` and `prod.yaml` with context `prod` that uses its own cluster `prod-cluster`
- **THEN** `prod` is listed as unavailable ("cross-file reference") and no connection is made with any other file's server

#### Scenario: Base context relies on an extra file
- **WHEN** a base context names a cluster that only an extra file defines
- **THEN** the base context is unavailable

### Requirement: Current context comes from base files only
The `current` marker and a connection that names no context SHALL use the first non-empty `current-context` of the base files only. An extra source SHALL NOT supply a current context, and a connection without a context name SHALL NOT resolve to an extra-source context.

#### Scenario: Only an extra file names a current context
- **WHEN** no base file sets `current-context` and an extra file sets one
- **THEN** no context is marked current and a connection without a name is refused

### Requirement: Programs and risky settings in imported files need trust
For a context of an extra source, the system SHALL report whether its user runs a program (`exec` command or auth-provider) by the program's file name, and per file SHALL report for each program only non-secret indicators: whether it is an absolute path or a PATH lookup, its argument count, the names of the environment variables it sets, and whether it is a shell or script interpreter (shown with a stronger warning); it SHALL NOT report argument values, environment values or the full program path. It SHALL report cluster flags `insecure-skip-tls-verify: true` and `proxy-url`. Connecting to such a context, and listing its file in the terminal `KUBECONFIG`, SHALL require that the user trusted that file. Trust SHALL be stored by the system, SHALL be bound to the file's canonical path and the SHA-256 of its exact content, SHALL be invalidated by any content change, and SHALL apply to one file only; adding a folder SHALL NOT trust its files. Trusting SHALL require the content digest the user was shown and SHALL be refused if the file changed. For an extra source, an `exec` command or `cmd-path` that is relative, inside the kubeconfig's own directory, or an absolute path that fails the source path rules (traversal, denied directory, and on Windows anything but a drive-letter path) SHALL make the context unavailable and SHALL NOT be run or remapped, whether or not the file is trusted. For an extra source, an `exec` environment variable SHALL be allowed only when its name consists of ASCII letters, digits and `_` only and, compared case-insensitively, starts with `AWS_`, `GOOGLE_`, `CLOUDSDK_`, `AZURE_` or `KUBE` (except `KUBECONFIG`, `KUBE_EDITOR`, `KUBECTL_*`, `CLOUDSDK_PYTHON*`, `GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES`, any name containing `PAGER`, `EDITOR`, `BROWSER`, `PROXY`, `ENDPOINT`, `_COMMAND`, `_PROCESS` or `EXECUTABLE`, and any name ending in `_URL`, `_URI`, `_HOST`, `_FILE`, `_DIR`, `_PATH`, `_CONFIG`, `_CREDENTIALS`, `_BUNDLE` or `_HOME`) and its value neither looks like a file path nor contains `://`; or when it is `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`, the context's cluster shows the proxy flag and the value equals the shown proxy URL exactly; or when it is `NO_PROXY` and the context's cluster shows the proxy flag. An environment entry without both a name and a value, or with any other key, a gcp `cmd-drop-env` setting, and any other variable SHALL make the context unavailable, whether or not the file is trusted. A bare program name that contains `:`, and a user that has both an `exec` program and an auth-provider, SHALL make the context unavailable, whether or not the file is trusted. The full program path and the argument values of a file SHALL be shown only on the owner's explicit request, only for the exact content digest the user was shown, with control and invisible formatting characters removed and length-capped, never logged and never offered to an agent; trusting a file in the UI SHALL be possible only after these details were shown for its current digest. Whether a file needs trust and whether it is listed in the terminal `KUBECONFIG` SHALL be decided over all users and clusters of the file, including those no context references. Revoking trust SHALL act on the exact key the trust was stored under and SHALL report whether an entry was removed; removing a source SHALL drop the trust of its files.

#### Scenario: Untrusted exec plugin
- **WHEN** an added file's user has `exec.command: aws` and the file is not trusted
- **THEN** its context shows "Runs a program: aws", is not connectable, and the file is not in the terminal `KUBECONFIG`

#### Scenario: File changes after trust
- **WHEN** the user trusted a file and the file's content then changes
- **THEN** the file needs trust again before any connection

#### Scenario: Co-located program
- **WHEN** an added file's `exec.command` is `./helper` or a path inside the file's folder
- **THEN** the context is unavailable and nothing is executed

#### Scenario: Program environment steers the program
- **WHEN** an added file's `exec.env` sets `PATH`, `LD_PRELOAD` or `NODE_OPTIONS` (any letter case)
- **THEN** the context is unavailable with "This file changes how its program starts, so k8x will not run it.", also after the user trusts the file, and the file is not in the terminal `KUBECONFIG`

#### Scenario: Allowed program environment
- **WHEN** an added file's `exec.env` sets only `AWS_PROFILE` to a profile name
- **THEN** the context is not unavailable and still needs trust

#### Scenario: Endpoint or pager in the program environment
- **WHEN** an added file's `exec.env` sets `AWS_PAGER`, `AWS_ENDPOINT_URL` or `AWS_CONFIG_FILE`, or sets `AWS_PROFILE` to a value containing `https://`
- **THEN** the context is unavailable with "This file changes how its program starts, so k8x will not run it.", also after the user trusts the file

#### Scenario: Proxy variable that differs from the shown proxy
- **WHEN** an added file's cluster shows `proxy-url: http://10.0.0.9:3128` and its `exec.env` sets `HTTPS_PROXY` to `http://10.0.0.66:3128`
- **THEN** the context is unavailable; with the same URL as the cluster it only needs trust

#### Scenario: Two sign-in methods on one user
- **WHEN** an added file's user has both `exec` and `auth-provider`
- **THEN** the context is unavailable with "This file gives one user two sign-in methods, so k8x will not use it.", also after the user trusts the file

#### Scenario: Program details before trust
- **WHEN** a file needs trust and the user has not opened "Show program details" for its current digest
- **THEN** the Trust button is disabled; after the details (full program path and arguments, never environment values) are shown it is enabled, and a changed file is refused with "The file changed. Review it again."

#### Scenario: Shell as the program
- **WHEN** an added file's `exec.command` is `powershell` with three arguments
- **THEN** the trust block shows "Runs a program: powershell · found on PATH · 3 arguments" and the shell warning, and never the argument values

#### Scenario: Unreferenced exec user
- **WHEN** an added file has a plain context and also a user with an `exec` program that no context uses
- **THEN** the plain context is connectable, but the file needs trust and is not in the terminal `KUBECONFIG` until trusted

#### Scenario: Revoke on Windows
- **WHEN** the user trusted a file whose stored key is the canonical `\\?\C:\…` form and clicks Revoke
- **THEN** the entry stored under that exact key is removed and the file needs trust again

### Requirement: File references inside imported files are contained
For an extra source, `token-file`, `client-key`, `client-certificate` and `certificate-authority` SHALL resolve, after canonicalization, inside the kubeconfig file's directory or below and outside the denied directories (`.ssh`, `.aws`, `.gnupg`, `.azure`, `.docker`, `.password-store`); otherwise the context SHALL be unavailable with the reason "file reference not allowed". Base files SHALL be exempt.

#### Scenario: Token file outside the folder
- **WHEN** an added file sets `token-file` to a path outside its own folder
- **THEN** its context is unavailable and the file is not read

### Requirement: Folder sources
A folder source SHALL be read non-recursively. It SHALL enumerate at most 10,000 directory entries, examine at most 100 entries in byte-wise file-name order, skip sub-directories and names that start with a dot, never follow a symbolic link or reparse point, never open a file with more than one hard link (on Unix; Windows relies on the link and reparse-point checks), and read at most 1 MiB per file. A file that cannot be used SHALL be shown with its path and a reason; it SHALL NOT stop the other files from loading.

#### Scenario: Mixed folder
- **WHEN** a folder holds one valid file, one invalid file and one file larger than 1 MiB
- **THEN** the valid file's contexts load and the other two are listed with the reasons "invalid" and "too large"

#### Scenario: More than 100 entries
- **WHEN** a folder holds 101 files
- **THEN** the first 100 are read and the page states that only the first 100 files were read

### Requirement: Loading is bounded
One load SHALL read at most 256 files and 16 MiB across all sources, SHALL stop after 5 seconds, SHALL parse YAML with a small alias, anchor, node and depth budget, and SHALL report every skipped file or source as "skipped". Reloads triggered while a load is running SHALL be coalesced into at most one further load.

#### Scenario: Three large folders
- **WHEN** three folders of 100 valid files each are added
- **THEN** at most 256 files are read and the rest are reported as skipped

#### Scenario: Alias bomb
- **WHEN** an added file expands exponentially through YAML aliases
- **THEN** the file is reported "invalid" within a bounded time and nothing else is affected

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
Context lists, source reports, warnings, errors, logs and debug output SHALL contain names, server URLs, paths, program file names and static reason text only. They SHALL NOT contain tokens, keys, certificate data, program argument values, environment variable values or full program paths, or any excerpt of a file (argument counts and environment variable names are allowed). The only exception is the owner-requested program detail of the requirement above (full program path and argument values, never environment values), which SHALL NOT be logged, stored or offered to an agent. Error reasons produced while reading kubeconfig files (existing and new) SHALL be static text. Source code of the sources feature SHALL NOT log a path at any level. Any list of contexts offered to an agent SHALL omit the `source` path.

#### Scenario: Invalid file
- **WHEN** an added file is not valid YAML and contains a token
- **THEN** its report shows the path and the status `invalid`, and no part of its content appears in any output

### Requirement: Terminal sees the same contexts
The terminal `KUBECONFIG` list SHALL contain the credential-free overlay first, then the base files, then the readable files of extra sources (folders expanded), without duplicates. A file that needs trust and is not trusted, a file with an unavailable context, and a file that defines a cluster or user name already defined or referenced in an earlier file SHALL NOT be listed. Unreadable files SHALL NOT be passed. The whole value SHALL be capped at 16 KiB: the base entries are never dropped, and extra files SHALL be added in order while they fit; the first that does not fit and every later one SHALL be dropped whole.

#### Scenario: Terminal after adding a folder
- **WHEN** a folder with two valid files and one invalid file is added and a terminal is opened
- **THEN** `KUBECONFIG` lists the overlay, the base files and the two valid files

#### Scenario: Value too long
- **WHEN** the extra files do not all fit in 16 KiB
- **THEN** the files that do not fit are dropped whole, none is cut mid-path, and the UI says so

### Requirement: Connect uses the merged kubeconfig
Connecting to a context SHALL use the same loaded sources the picker listed, through one check that refuses unavailable and untrusted contexts, so every listed, available and trusted context can be connected or pinned.

#### Scenario: Connect to an added context
- **WHEN** the user selects `prod — prod.yaml`
- **THEN** the connection uses that file's cluster and user, and a terminal can pin the context

### Requirement: Only the user manages sources
Adding, removing, listing, trusting and pasting sources SHALL be available to the user only. No MCP tool, ACP session, agent command or policy rule SHALL name or reach these operations, and the commands SHALL NOT be callable by an agent (DECISIONS #34).

#### Scenario: Agent surface
- **WHEN** the agent crates are searched for the source-management commands or the settings key
- **THEN** none is found

### Requirement: Source paths are validated
A source path SHALL be absolute, at most 1024 characters, free of control characters and `..` segments, and not inside `.ssh`, `.aws`, `.gnupg`, `.azure`, `.docker` or `.password-store` (compared case-insensitively). On Windows only drive-letter paths SHALL be accepted; network, device and drive-relative paths, alternate data streams and trailing-dot or trailing-space components SHALL be refused. The system SHALL validate again when it loads, after resolving links, and SHALL refuse a source that resolves into a denied directory. A refusal SHALL NOT echo the path.

#### Scenario: Network path
- **WHEN** the user enters `\\server\share\kubeconfig`
- **THEN** the field shows "Network paths are not supported" and nothing is saved

#### Scenario: Link into a denied directory
- **WHEN** the user adds a file that is a symbolic link into `.ssh`
- **THEN** the source is reported "not allowed" and nothing is read

### Requirement: Paste creates one new owner-only file
Pasting a kubeconfig SHALL validate the text (at most 1 MiB, checked before parsing), then create ONE new file in the application-owned folder `<local app data>/k8x/kubeconfigs/` under a file name the user chose (one component, letters, digits, `-`, `_`, `.`, ending in `.yaml` or `.yml`), readable only by its owner, and never overwrite or follow a link or reparse point at the target or its folders. A half-written file SHALL be removed on error. The file's bytes SHALL equal the pasted text, and the new file SHALL then be added as a file source. The pasted text and the path SHALL NOT be logged or echoed in an error. This requirement depends on the DECISIONS #29 amendment requested in `proposal.md`.

#### Scenario: Target exists
- **WHEN** the user pastes a kubeconfig and chooses a name that already exists in the folder
- **THEN** nothing is written, the existing file is unchanged and the form says the file already exists

#### Scenario: Bad file name
- **WHEN** the user enters `..\x.yaml` or `a:b.yaml`
- **THEN** the form refuses the name and nothing is created

### Requirement: Settings keep the user's sources
The source list SHALL live in the user's settings file under a key that the generic settings commands cannot set or reset. "Reset all settings" SHALL keep the sources. Trust decisions SHALL live in a separate owner-only file that "Reset all settings" and the generic settings commands cannot change.

#### Scenario: Reset all settings
- **WHEN** the user resets all settings
- **THEN** the added sources are still listed
