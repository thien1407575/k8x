## ADDED Requirements

### Requirement: Server reason tokens only
An error reported to the user SHALL include a reason supplied by the API server only when that reason consists of 1 to 64 ASCII letters. Any other server reason SHALL be replaced by the static text `http <code>`, except that an expired continue token (HTTP 410) SHALL report `Expired`. A response that cannot be decoded SHALL be reported with the static reason `invalid response` and SHALL never quote any part of the response.

#### Scenario: Hostile reason
- **WHEN** the API server answers 403 with the reason `Forbidden` followed by a right-to-left override and other text
- **THEN** the error reason is `http 403` and contains none of the server text

#### Scenario: Undecodable body
- **WHEN** a response body cannot be decoded and the decoder message would quote a value from the body
- **THEN** the error reason is `invalid response` and contains no part of the body

### Requirement: Bounded decoding of untrusted responses
Decoding a response body that is already within its byte cap SHALL use memory bounded by the item caps, not by the number of JSON elements in the body. Elements beyond a list cap SHALL be skipped without being decoded. Metrics samples SHALL hold at most 256 containers (more makes that sample invalid). Table cells SHALL be rendered directly into capped text. Discovery entries and events SHALL be decoded into narrow structures that skip every field k8x does not read.

#### Scenario: Oversized metrics list
- **WHEN** metrics-server returns more than 2000 pod samples and a malformed element after the 2000th
- **THEN** the usage list is available, marked truncated, and the malformed element is ignored

#### Scenario: Huge table cell
- **WHEN** a Table cell contains an array of millions of elements
- **THEN** the cell shows the first 255 characters followed by `…`, and elements past the cap are skipped

#### Scenario: Unread event fields
- **WHEN** an event carries large or mistyped `managedFields`, labels or related object
- **THEN** the event is shown normally

### Requirement: One display character policy
Every display string built from cluster data (describe, generic table, events, logs) SHALL replace control characters, bidirectional controls, zero-width and invisible format characters, variation selectors and Unicode tag characters with U+FFFD, and SHALL render line and paragraph separators like a line break. In the UI, an astral character such as a tag character SHALL become exactly one U+FFFD.

#### Scenario: ASCII smuggling
- **WHEN** an event message contains Unicode tag characters spelling hidden text
- **THEN** each tag character is shown as U+FFFD

### Requirement: Escaped echo of caller input
An error that repeats a value sent by the caller SHALL show at most its first 64 characters, each escaped so that no control or bidirectional character is shown verbatim.

#### Scenario: Unknown cluster id with escape sequences
- **WHEN** a command names a cluster id containing an ANSI escape sequence that is not connected
- **THEN** the error reads ``cluster `<escaped id>` is not connected`` with the escape shown as visible text

### Requirement: Request pacing
A forced refresh of API discovery SHALL run at most once per 10 seconds per cluster; a throttled forced refresh SHALL serve the cached discovery when there is one. The pod inspector SHALL keep at most one events request in flight; refreshes requested meanwhile SHALL result in exactly one follow-up request after it completes. The metrics refresh gate SHALL use its default 15-second floor when given a non-finite floor.

#### Scenario: Repeated refresh while events load
- **WHEN** the user presses Refresh five times while the first events request is still pending
- **THEN** no further events request is sent until it completes, and then exactly one more is sent

### Requirement: Metrics sample integrity
A pod usage total SHALL be unknown when any sampled container's figure is missing or unparseable. The sample time SHALL be returned in normalized RFC 3339 UTC form. A sample more than 300 seconds in the future SHALL be treated as an invalid response.

#### Scenario: Forged future sample
- **WHEN** metrics-server returns a sample timestamped ten minutes in the future
- **THEN** usage is shown as unavailable with the reason invalid response
