# User guide

This guide covers the desktop app as it is today (pre-alpha). In key names, `Ctrl` means `Cmd` on macOS and `Alt` means `Option`.

- [Connecting to a cluster](#connecting-to-a-cluster)
- [Namespaces](#namespaces)
- [Browsing resources](#browsing-resources)
- [Filtering with `/`](#filtering-with-)
- [Inspector](#inspector)
- [Logs](#logs)
- [Terminal and exec](#terminal-and-exec)
- [Port-forward](#port-forward)
- [Editing YAML](#editing-yaml)
- [Delete, scale, restart and other actions](#delete-scale-restart-and-other-actions)
- [Safe clusters](#safe-clusters)
- [Helm, metrics and topology](#helm-metrics-and-topology)
- [Windows, tabs and layout](#windows-tabs-and-layout)
- [Settings](#settings)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Connecting to a cluster

### Where contexts come from

On start, the app lists every context from:

1. `KUBECONFIG`, merged the same way kubectl merges it, or `~/.kube/config` when `KUBECONFIG` is not set;
2. any extra kubeconfig files or folders you have added (see below).

The app only **reads** kubeconfig files and never changes them. Credentials stay on your machine.

If no contexts are found, the main area shows **No Kubernetes contexts found**, with **Add kubeconfig** and **Reload contexts** buttons. Otherwise it shows **Connect to a cluster**, with a **Choose a context** button.

### Importing a kubeconfig file or folder

Open **Settings › Kubeconfig sources** (`Ctrl+,`, or **Add kubeconfig** on the empty screen):

1. Type the path of a kubeconfig file or a folder of kubeconfig files.
2. Choose **File** or **Folder**, then click **Add** (or press `Enter`).
3. The source appears in the list with its contexts. The app reads the files again whenever its window regains focus, so changes you make in an editor show up when you switch back.

Some files need your explicit trust before their contexts can be used:

- files that **run a program** on your computer (exec credential plugins), and
- files that **turn off TLS checks or use a proxy**.

For these, the app shows what the file would run or change, and you click **Trust this file…**. Trust is tied to the file's exact contents: if the file changes, trust ends and you have to review it again. You can remove a source or withdraw trust at any time. Pasting kubeconfig text is not available yet.

### Connecting and switching

- Pick a context from the context picker, or press `Ctrl+Shift+K` (**Switch Context…**).
- If the context uses a browser or MFA login (an exec credential plugin), the app waits for the login to finish. You can cancel the wait, and it times out on its own after a while.
- The cluster banner shows the connection state and the server version. If the connection drops, the app shows its reconnect state, and tables show how fresh their data is.

By default, switching to another cluster opens it in a **new window** so the current window keeps its tabs. To change this, use **Settings › Window › On cluster switch**. Each window stays bound to one cluster.

## Namespaces

- Every list tab has its own namespace scope: one namespace, several namespaces, or **All namespaces**.
- Change it with the **Namespaces** control in the list header, with `Ctrl+Shift+O` (**Switch Namespace…**), or from the palette with `:ns`.
- A new tab starts with the namespace of the most recent list tab for the same cluster.
- Cluster-scoped kinds, such as Nodes and PersistentVolumes, ignore the namespace, and your choice is kept for when you go back.

You can also scope a list from the filter bar: `-n team-a`, `-n a,b,c` (up to 6 namespaces) or `-A`.

## Browsing resources

- The **sidebar** (`Ctrl+B` toggles it) lists resource kinds by group. **Go to Resource Type…** (`Ctrl+P`) jumps to any kind the cluster serves, including CRDs.
- The **CLI bar** (`:`) accepts kind names and k9s-style aliases, for example `:po`, `:deploy`, `:svc`, `:cm`, `:sec`, `:ing`, `:no`, `:ev`, `:crd`, `:hpa` and `:pdb`.
- Lists update live. The header shows how long ago the data was refreshed; press `r` to refresh.
- **Sort:** click a column header. With the default sort cycle, clicks go ascending, then descending, then unsorted.
- **Columns:** show or hide them from the Columns menu. The Pods list can also show CPU, Memory and Ports columns.
- **Pods status chips:** quick filters for Running, Pending, Failing and Completed. Several chips combine with OR, and the chips combine with the typed filter with AND.
- **Selection:** use `↑`/`↓`, `PageUp`/`PageDown` and `Home`/`End` to move. With several rows selected, bulk actions such as delete are available. Above a configurable count, a bulk delete asks you to type the count to confirm.
- **Row menu (⋯):** every row has a menu with the actions available for its kind.

Keys on a selected row:

| Key | Action |
|---|---|
| `Enter` | Open in Inspector |
| `d` | Describe (opens the inspector and focuses it) |
| `l` | Show logs (Pods) |
| `s` | Shell into the pod (Pods) |
| `y` | Edit YAML |
| `Shift+F` | Port forward (Pods) |
| `/` | Focus the filter bar |
| `Esc` | Clear the filter |
| `r` | Refresh |

## Filtering with `/`

Press `/` in a list to focus the filter bar. The filter accepts kubectl flags plus free text. Each part shows as a chip marked **server** (sent to the API server) or **local** (applied to rows already loaded). Errors are shown inline at the position of the problem.

**Text (local)**

| Input | Meaning |
|---|---|
| `nginx` | rows containing the text |
| `!nginx` | rows not containing the text |
| `/^api-.*-v2$/` | regular expression |
| `"two words"` | quoted text |

**Column filters (local, Pods list)**: `[!]<column><op><value>`

- Columns: `status`, `name`, `namespace` (or `ns`), `ready`, `restarts`, `node`, `ip`, `age`.
- Text columns: `:` contains, `=` equals, `!=` not equal (all case-insensitive). Examples: `status:Crash`, `node=worker-1`.
- `restarts`: `restarts>3`, `restarts=0`.
- `age`: `age<10m`, `age>=2h`.
- `ready`: `ready=n/n` (all containers ready) or `ready!=n/n`, or exact counts like `ready=1/2`.

**kubectl flags**

| Flag | Where |
|---|---|
| `-l`, `--selector` | server (repeated selectors are combined with AND) |
| `--field-selector` | server |
| `-n`, `--namespace` (one, or a comma list of up to 6) | server |
| `-A`, `--all-namespaces` | server |
| `--sort-by=<jsonpath>` (`--sort-by=-<path>` for descending) | local |
| `-L`, `--label-columns`, `--show-labels` | adds label columns |
| `-o wide` | accepted (no effect) |

**Pasting kubectl.** You can paste a command such as `kubectl get pods -n web -l app=api`, or the same with `k`, `kubecolor` or `oc`. Only the filter part is extracted. The command is never executed, and flags like `--context`, `--kubeconfig` and `--server` are ignored.

**Copy as kubectl** turns the current filter into a `kubectl get` command pinned to the current context.

If a Pods scope holds more pods than the safe limit, the app shows **Too many pods** and suggests narrowing it with `-n`, `-l` or `--field-selector`. **Load anyway** loads everything, which may be slow.

## Inspector

The inspector opens in the right sidebar (`Ctrl+Shift+Y` toggles it). It has these tabs:

- **Overview:** the main fields for the kind. For Pods this includes containers (ports, requests and limits, state, OOMKilled), environment, resource usage and history. Workloads show their pods, ReplicaSets and health. Services show endpoints and ports. Nodes, RBAC objects, Ingresses, storage objects and certificates have their own views. Related objects (owner, PVC → PV → StorageClass, role bindings, …) are links.
- **YAML:** the object's YAML.
- **Events:** recent events for the object.
- **Topology:** how the object connects to related objects.
- **Related:** linked objects.

**ConfigMaps** show their keys and values. **Secrets** show only key names and sizes. To see a value, reveal one key at a time; each reveal is recorded in a local audit log.

The header has the actions available for the kind, such as Logs, Edit YAML, Port-forward and Delete. Inspector options, such as width, pod layout, Raw JSON, `Alt+1..9` section shortcuts and remembering collapsed sections, are in **Settings › Inspector**.

## Logs

Open logs with `l` on a pod row, from the row menu, or from the inspector. Logs open in the bottom panel (`Ctrl+J` toggles it).

- **Follow** streams new lines. Scrolling up pauses following, and `End` resumes it.
- **Search** (`/` in the log view): `Enter` goes to the next match, `Shift+Enter` to the previous one, and `Esc` clears the search. Turn on **Regular expression** for regex search.
- **Wrap lines** and **Show timestamps** toggle line wrapping and timestamps.
- **Container**, **Previous container**, **Since** and **Tail lines** choose what to stream. **Load older lines** fetches more history.
- The view shows how many lines it holds. Log levels are color-coded.

Closing a tab that is still streaming asks you to confirm.

## Terminal and exec

### Local terminal

`` Ctrl+` `` opens a new terminal in the bottom panel once a cluster is connected. The shell is **pinned to this window's context and namespace**: `kubectl`, `helm` and other tools in it talk to the same cluster as the window. Your kubeconfig files are not changed; the pin uses a temporary overlay that contains no credentials. Click **About the context pin** in the terminal for details.

On Windows, choose the shell under **Settings › Terminal › Terminal shell**.

When a terminal has focus, most app shortcuts pass through to the shell. `Ctrl+Shift+M` moves focus back to the main area.

### Terminal ⇄ UI

When you run a kubectl command in the built-in terminal, the command becomes a link: click it to open the matching view in the app. `Ctrl+Shift+H` (while the terminal has focus) opens the last detected command in the UI.

### Exec into a pod

Press `s` on a pod row, or choose **Shell** from the row menu, to open a shell in a container. Exec is blocked on [safe clusters](#safe-clusters).

## Port-forward

Start a port-forward from any of these places:

- `Shift+F` on a pod row, or **Port forward** in the row menu;
- a port in the **Containers** section of the pod inspector (TCP only);
- a port of a **Service** in its inspector, or **Port Forward Service** from the palette. The app picks a ready pod behind the Service.

In the dialog, choose the container and remote port. Leave the local port empty, or `0` in the Service popover, to use any free port.

Active forwards appear in the **Port forwards** list, where you can **Stop** them, and as a badge in the status bar. Port-forwarding is allowed on safe clusters.

## Editing YAML

Press `y` on a row, or choose **Edit YAML** from a menu or the inspector. The YAML opens in an editor with schema-based validation and autocomplete, including CRDs that publish a schema.

1. Edit the text. Comments are not kept when you review.
2. Click **Review changes**. The app runs a **server-side dry-run** and shows the diff the server would apply.
3. Click **Apply to cluster**. The app applies exactly the reviewed change, using server-side apply with field manager `k8x`. If you edit the text again, you need a new review.
4. If other field managers own some fields, the app lists them. You can edit and review again, or take ownership with **Check with override**, which runs a second dry-run before anything is applied.

Secrets are view-only in the editor, with their data masked. On a safe cluster, the editor is read-only.

To apply a file with several YAML documents, use **Apply Documents** from the command palette. It runs a dry-run for every document, then **Apply all**.

## Delete, scale, restart and other actions

These actions are available from the row menu, the inspector header, bulk selection or the palette:

| Action | Applies to |
|---|---|
| Delete (and Force delete) | any deletable object, including cluster-scoped ones |
| Scale | Deployments, StatefulSets |
| Restart | Deployments, StatefulSets, DaemonSets |
| Undo rollout | Deployments, StatefulSets, DaemonSets |
| Cordon / Uncordon / Drain | Nodes |

Every action opens a confirm dialog that shows the cluster, kind and name. Before you confirm, the app checks with the API server that you have permission (RBAC). If you don't, the dialog says so. High-impact actions are marked, and deletes can require typing `delete` (**Settings › Safety**).

## Safe clusters

A **safe** cluster is read-only in the app. On a safe cluster:

- delete, scale, restart, rollout undo, drain, YAML apply and Helm rollback or uninstall are blocked **before** any request is sent;
- shell, exec and the terminal are disabled;
- reading, logs and port-forward still work.

Blocked buttons stay visible but disabled, with the reason. The status bar shows **Safe**; click it to open the setting.

By default, clusters are flagged safe automatically when the context or cluster name contains the token `prod`, `prd` or `production` (also `prod1`, `prd2`, …) as a separate word, for example `eu-prod` or `prod-db`. Change this per cluster, or turn off **Auto-flag clusters named prod/prd**, in **Settings › Clusters**. Turning protection off asks you to confirm.

## Helm, metrics and topology

- **Helm** (**Open Helm Releases** in the palette, or the Helm item in the sidebar) lists releases. Each release shows its values, manifest and history. You can roll back to an earlier revision or uninstall. Helm features use the `helm` binary installed on your machine.
- **Metrics:** when metrics-server is installed, pods show CPU and memory usage next to their requests and limits. **Top: nodes by CPU** and **Top: pods by CPU** are in the palette. When the cluster runs Prometheus, pods also show CPU history and throttling. Where metrics are missing, the app shows `—` and the reason.
- **Topology** (**Open Topology**) draws workloads, their pods and Services as a graph.

## Windows, tabs and layout

- **New window** (`Ctrl+Shift+N`) opens another window. Each window is bound to one cluster, with its own banner and accent color.
- Views open as **tabs** in the main area, the bottom panel or the right sidebar. Use **Move to …** to move a tab, **Pop Out Tab** to open it in its own window, **Re-dock Tab** to bring it back, and **Split Right**, **Split Down** or **Unsplit** to arrange the main area.
- **Back and forward** (`Alt+←` / `Alt+→`) step through a tab's history, including filters.
- **Close All Tabs**, **Reload Layout** and **Reset Layout** are in the palette. The layout is saved between sessions.

## Settings

Open Settings with `Ctrl+,`. It has a section list on the left and a search box. Changes apply right away.

| Section | Options |
|---|---|
| Appearance | Theme (Auto (follow system), Dark, Light), table density (Comfortable, Compact), tab colors |
| Safety | Require typing "delete" to confirm deletes |
| Inspector | Pod inspector layout, remember collapsed sections, width, Service endpoints, section shortcuts (`Alt+1..9`), Raw JSON for pods, keep a snapshot of deleted objects |
| Table | Column sort cycle, bulk-delete confirm threshold, selected rows hidden by a filter, row action menu |
| Terminal | Terminal shell (Windows) |
| Window | On cluster switch (new window, or keep tabs) |
| Clusters | Safe flag per cluster, auto-flag clusters named prod/prd |
| Kubeconfig sources | Extra kubeconfig files and folders, and trust |

Settings are stored in a `settings.json` file (JSON with comments) in your user config folder:

- Windows: `%LOCALAPPDATA%\k8x\config`
- macOS: `~/Library/Application Support/k8x`
- Linux: `$XDG_CONFIG_HOME/k8x`, or `~/.config/k8x`

## Keyboard shortcuts

Press `?` in the app to see this list. On macOS, `Ctrl` is `Cmd` and `Alt` is `Option`.

**Global**

| Keys | Command |
|---|---|
| `Ctrl+Shift+P` | Show Command Palette |
| `Ctrl+P` | Go to Resource Type… |
| `:` | Open CLI Bar |
| `Ctrl+Shift+K` | Switch Context… |
| `Ctrl+Shift+O` | Switch Namespace… |
| `Ctrl+Shift+N` | New window |
| `Ctrl+,` | Open Settings |
| `?` | Show Keyboard Shortcuts |
| `Alt+←` / `Alt+→` | Go Back / Go Forward |
| `Ctrl+B` | Toggle Sidebar |
| `Ctrl+J` | Toggle Bottom Panel |
| `Ctrl+Shift+Y` | Toggle Right Sidebar |
| `` Ctrl+` `` | New Terminal (when connected) |

**In a terminal**

| Keys | Command |
|---|---|
| `Ctrl+Shift+M` | Focus Main Area |
| `Ctrl+Shift+H` | Open Last Terminal Command in UI |

**In a list**

| Keys | Command |
|---|---|
| `/` | Filter Table |
| `Esc` | Clear Table Filter |
| `r` | Refresh |
| `↑` `↓` `PageUp` `PageDown` `Home` `End` | Move selection |
| `Enter` | Open in Inspector |
| `d` | Describe |
| `l` | Show Logs |
| `s` | Shell |
| `y` | Edit YAML |
| `Shift+F` | Port Forward |

**In the log view**

| Keys | Command |
|---|---|
| `/` | Search logs |
| `Enter` / `Shift+Enter` | Next / previous match |
| `Esc` | Clear search |
| `End` | Jump to the end and resume following |

`Ctrl+P`, `Ctrl+B`, `Ctrl+Shift+K`, `Ctrl+Shift+O`, `Ctrl+Shift+N` and `:` are passed to the shell while a terminal has focus.
