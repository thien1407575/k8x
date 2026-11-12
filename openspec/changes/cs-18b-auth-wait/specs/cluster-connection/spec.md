## ADDED Requirements

### Requirement: Visible wait for interactive credential plugins
The system SHALL report when connecting to a context whose user runs a credential plugin (kubeconfig `exec` command or gcp auth-provider `cmd-path`), and SHALL show the Connecting sub-state `auth-wait` — `Waiting for browser login… (exec plugin/MFA)`, the context name, a countdown to the timeout and a Cancel button — when the wait lasts longer than 800 ms.

#### Scenario: Browser login in progress
- **WHEN** the user connects to a context whose exec plugin is waiting for a browser/MFA login
- **THEN** the banner first shows `Connecting <ctx>…`, and after 800 ms shows the auth-wait message with the context name, an `m:ss` countdown to the 120 s timeout and a Cancel button

#### Scenario: Cached credentials never flash the auth-wait banner
- **WHEN** the plugin returns credentials within 800 ms
- **THEN** the banner goes from `Connecting <ctx>…` straight to connected without showing the auth-wait message

#### Scenario: Static credentials report no credential wait
- **WHEN** the user connects to a context that uses a token or client certificate
- **THEN** no credential-wait progress is reported

### Requirement: Cancel and timeout of a pending connect
The system SHALL let the user cancel a pending connect and SHALL bound every client build with a timeout (default 120 s). Cancel SHALL stop waiting, discard any late result, and SHALL never register the connection; the plugin process may keep running until it exits on its own. At most 4 client builds (including abandoned ones) SHALL be alive at once.

#### Scenario: User cancels the login wait
- **WHEN** the user presses Cancel while the banner shows auth-wait
- **THEN** the banner shows `No cluster`, the context picker returns to its placeholder, no error is shown, and a result arriving later is ignored

#### Scenario: Login times out
- **WHEN** the plugin has not returned credentials after the timeout
- **THEN** the connect fails with an authentication error that names the timeout and the plugin, and the banner shows `Disconnected — <ctx>` with Reconnect

#### Scenario: Too many abandoned logins
- **WHEN** 4 client builds are still alive (for example abandoned browser logins) and the user connects again
- **THEN** the connect fails at once with an authentication error saying credential logins are still pending, without starting another plugin

#### Scenario: Switching context while waiting
- **WHEN** the user picks another context while a connect is waiting for credentials
- **THEN** the pending connect is cancelled before the new connect starts

#### Scenario: Window reload while waiting
- **WHEN** the webview reloads or its window closes while a connect it started is pending
- **THEN** that connect is cancelled and its connection is never registered

### Requirement: Credential plugin errors never leak plugin data
Errors from building a cluster client SHALL never contain the credential plugin's arguments, environment, standard output, standard error or any token; they MAY contain only the sanitized plugin basename (ASCII graphic, at most 64 chars), the exit code, the context name, the timeout and the limit.

#### Scenario: Plugin exits with an error
- **WHEN** the exec plugin exits with code 7 after printing to stdout and stderr
- **THEN** the error names the plugin and `exit code 7` and contains none of its arguments, environment values, stdout or stderr

#### Scenario: Plugin not installed
- **WHEN** the exec plugin command cannot be found
- **THEN** the error names the plugin and tells the user to install it and check PATH

#### Scenario: Kubeconfig is never modified
- **WHEN** any connect, cancel or timeout happens
- **THEN** the kubeconfig files and their current-context are unchanged
