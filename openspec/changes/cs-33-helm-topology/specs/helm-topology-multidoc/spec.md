# Spec delta — helm-topology-multidoc (CS-33)

## ADDED Requirements

### Requirement: Helm is invoked with fixed argv against the window's pinned context only
k8x SHALL run `helm` only as a child process built from a fixed argv template (no shell, no user-supplied flag, value or path), with the context forced to the window's pinned cluster id and the namespace validated, with a scrubbed environment, a stdout cap, a timeout, and stderr never surfaced. It SHALL NOT read or write any kubeconfig file and SHALL NOT accept a context, kubeconfig, server, token or binary path from the webview.

#### Scenario: argv is fixed
- WHEN a release list, history, values, manifest, rollback or uninstall is requested
- THEN the argv is `--kube-context=<pinned id>` + (`--namespace=<ns>` | `--all-namespaces`) + one fixed subcommand with fixed flags, and no element comes from the webview except a validated release name, a validated namespace and a numeric revision

#### Scenario: context cannot be chosen by the webview
- WHEN a Helm command is invoked
- THEN the cluster is resolved from the window binding (`resolve_cluster`), not from the argument, and the claimed id is ignored

#### Scenario: environment is scrubbed
- WHEN helm is spawned
- THEN every `HELM_*` variable and every `KUBE*` variable except `KUBECONFIG` is absent from the child environment

### Requirement: Release values and manifests never expose secrets
The Helm values view SHALL mask every string and number leaf by default (booleans and null stay visible) and offer only one weaker mode that still masks sensitive keys, `name`/`key`+`value` pairs whose name is sensitive, and credential-bearing URLs; no mode returns raw values. Every `kind: Secret` document in a release manifest SHALL have all `data` / `stringData` values masked exactly as the existing Secret view does. Values, manifests and helm output SHALL never be logged.

#### Scenario: default values view
- WHEN release values are requested without a mode
- THEN structure and key names are returned and every string/number leaf is `<masked>`

#### Scenario: Secret in manifest
- WHEN the release manifest contains a Secret document
- THEN its `data` and `stringData` values are `<masked>` and no base64 payload leaves the backend

### Requirement: Helm mutations use single-use, window-bound approval tickets
Rollback SHALL be a Mutating action and uninstall a Destructive action requiring the typed release name. Each is prepared (producing a single-use ticket bound to window, cluster connection, release and revision, TTL, per-window cap) and executed only with that ticket. Neither is reachable by agents.

#### Scenario: ticket is single use
- WHEN a rollback ticket is executed twice
- THEN the second call is refused and no process is spawned

#### Scenario: typed name
- WHEN uninstall is executed with a typed name different from the release name
- THEN it is refused before any process is spawned

### Requirement: Topology is namespace-scoped, capped and built from typed decodes
The topology view SHALL require a namespace, SHALL link objects only through `ownerReferences` (by uid), Service label selectors, and Ingress backend service names, SHALL cap the graph at 200 nodes dropping pods first with an explicit truncated flag, and SHALL NOT expose label or annotation values.

#### Scenario: owner chain
- WHEN the root is a Deployment
- THEN the graph contains its ReplicaSets and Pods, the Services selecting those pods, and the Ingresses routing to those Services

#### Scenario: large workload
- WHEN a workload has more pods than fit
- THEN pods are dropped first, `truncated` is true and `omitted` counts them

### Requirement: Multi-document YAML is validated per document and applied per document
The YAML tooling SHALL split a text into documents by column-0 `---` / `...` lines only, validate every document with the single-document parser, refuse Secrets, resolve each document's target through discovery, dry-run every document, and apply only when every document is Ready (or deferred behind an earlier Namespace in the same text). Results SHALL be reported per document.

#### Scenario: partial failure is visible
- WHEN document 2 of 3 fails at apply time
- THEN documents 1 and 3 report their own outcome and document 2 reports a static failure token; no server message is echoed

#### Scenario: limits
- WHEN the text exceeds 2 MiB, a document exceeds 1 MiB or more than 50 documents are present
- THEN it is rejected before any request with a static message naming the limit

### Requirement: No new dependency, no Zone A change inside this change
The change SHALL add no crate, npm package or Cargo feature and SHALL touch no Zone A path; the single Zone A need (wiring the `k8x-helm` crate into the app) is delivered by the separate change `cs-33a`.

#### Scenario: manifests unchanged
- WHEN the diff of cs-33 slices is inspected
- THEN `Cargo.toml` (root), `ui/package.json`, `ui/pnpm-lock.yaml`, `crates/k8x-app/Cargo.toml`, `crates/k8x-app/capabilities/*` and `tauri.conf.json` are untouched
