# workload-inspector — delta (CS-47)

## ADDED Requirements

### Requirement: Workload health is derived and shown everywhere the workload appears
For Deployment, DaemonSet, StatefulSet, Job and CronJob, the UI SHALL derive one health (tone + label + reasons) from the object's status/conditions and, when available, Warning events of the object and its owned pods, and SHALL show it as the inspector header badge, a Health chip on the list row, and the node health in Topology. A Warning event SHALL raise an otherwise Healthy workload to `warn · Warnings` and SHALL NOT lower a worse health.

#### Scenario: Degraded Deployment
- GIVEN a Deployment with 3 desired, 1 ready and `Progressing=False (ProgressDeadlineExceeded)`
- THEN the header badge reads `Degraded` (warn), a banner names `ProgressDeadlineExceeded`, the list row shows a Degraded chip, and the Topology Deployment node is not `ok`

#### Scenario: Warning only
- GIVEN a Deployment 2/2 ready and a Warning event on one of its pods
- THEN the badge reads `Warnings` (warn) and the banner offers "View 1 warning event"

### Requirement: Health never blocks or breaks the view
Reading Warning events or child lists SHALL be fail-soft: an error removes only that signal/section, never the list, the Overview or the Events tab, and shows no toast.

### Requirement: Owned objects are listed with links
The Overview of a Deployment SHALL list its ReplicaSets and Pods; DaemonSet and Job their Pods; CronJob its child Jobs (newest first, with a link to the full list); StatefulSet its Pods and the PVCs expected from `volumeClaimTemplates` with their status ("Not created" when absent). Rows SHALL link through `onShowResource`. A workload SHALL NOT list objects of a different workload that merely share a name prefix.

### Requirement: Conditions are rendered, not raw
`status.conditions` SHALL render as a table (Condition, State, Reason, Since) with polarity-aware tone (`Failed=True` is an error, `Complete=True` is ok), worst first. The raw `Type=Status` form SHALL NOT appear.

### Requirement: CronJob shows the next run
A CronJob Overview SHALL show the raw schedule and, when computable, the next run time (UTC) with a relative time. Suspended shows no next run. A non-UTC `timeZone` or an unparseable schedule SHALL be reported as such and SHALL NOT be guessed.

### Requirement: Logs shortcut without dead buttons
A pod row SHALL show an icon-only Logs button (`aria-label`, tooltip, ≥ 24 px, visible focus ring) only when the host can open logs; otherwise the button is absent.

### Requirement: No scope leak, no new surface
All reads use the window's own cluster and the object's namespace (DECISIONS #34). The change adds no IPC command, no dependency and no persisted state. Non-workload kinds are unchanged.
