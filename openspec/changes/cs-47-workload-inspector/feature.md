# CS-47 — Feature: workload inspector + health

**Who:** an operator watching a rollout, a stuck StatefulSet, a failed Job or a CronJob that "didn't run".

**What changes for them**
- A degraded workload is visible without opening anything: a Health chip on the list row, a badge and a "why" banner in the inspector, and a coloured node in Topology.
- The inspector answers "which pods / ReplicaSets / jobs / volumes?" with links and a Logs shortcut, instead of sending them to another list.
- Conditions read as a table with good/bad colour; CronJob says when it runs next.

**Flows**
1. Open Deployments → `payments-gateway` shows **Degraded** → open it → banner "Rollout stuck: ProgressDeadlineExceeded · 1 of 3 ready" → pods list (two CrashLoopBackOff) → Logs on a failing pod, or "View 2 warning events".
2. StatefulSet `checkout-db` → Claims `data-checkout-db-0..2` (one Pending) → Warnings banner (`FailedMount`).
3. CronJob `nightly-report` → Next run in 3h · last child Job failed → open the failed Job → its pod → Logs.

**Not in this change:** Pod/Node/Certificate health (CS-48), exact ownership data from the backend, non-UTC cron time zones, any write action.

Mockup: `mockup.html` (DaemonSet, StatefulSet, Job, CronJob inspector; list Health column; Topology). Deployment: `phase4-v1.html`.
