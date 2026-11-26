# CS-44 — Feature: one list frame

## What the user gets

- Every list looks the same: a readable title (`Deployments`, not `apps/v1/deployments`), the row count, the scope, a filter that names the kind (`Filter deployments`), and the same icon buttons (Refresh, Columns, Density or Wide) in the same place.
- Tabs say `DaemonSets`, `ConfigMaps`, `PersistentVolumeClaims`: no `ds`, `cm`, `pvc`.
- Selecting rows no longer makes the table jump: the strip above the table is always there, saying `Select rows for bulk actions` until you pick something.
- Empty values are always `—`.
- Pods has one `Actions` column (Logs and `⋯` together) and a new `Warning` column: the newest Warning event for the pod (`BackOff`, `Failed ×3`); hover for the message. Hide it from Columns if you do not want the extra events request.

## Not in this change

Table font and focus ring (CS-45), row-menu content (CS-49), demo data for CPU/MEM/Ports (CS-54), Nodes/Events wrapping (open question), `<none>` for labels.

## Notes

- Pods Warning uses one extra read-only events request per list load and poll; if it fails you see `—`, never an error.
- The filter syntax help (`/regex/`, `-l app=web`, `restarts>3`, pasted `kubectl get pods …`) is now the filter's tooltip instead of a long placeholder.
