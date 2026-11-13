## ADDED Requirements

### Requirement: Read-only, bounded pod spec read
The system SHALL read the spec details of a pod through one read-only `GET /api/v1/namespaces/<namespace>/pods/<pod>` without query parameters, after validating the namespace as a DNS-1123 label and the pod name as a DNS-1123 subdomain before any request. Sending the request and reading the body SHALL together be bounded by 10 seconds; a successful body SHALL be read with a hard cap of 4 MiB and an error body with a cap of 64 KiB, without the Kubernetes client library ever receiving or logging the body. Errors SHALL be static and SHALL never contain the API server's response text. The body SHALL be decoded into narrow structures that declare only the fields shown, with every list capped while decoding. This IPC command SHALL be separate from the CS-08a pod describe command, whose payload SHALL NOT change.

#### Scenario: Invalid name
- **WHEN** the namespace or pod name is not a valid DNS-1123 name (for example `p?watch=true` or `../secrets`)
- **THEN** the call fails with a validation error naming the field and no request is sent

#### Scenario: Oversized or hung response
- **WHEN** the pod body exceeds 4 MiB, or the server stops sending in the middle of the body
- **THEN** the call fails with the static reason `response too large` or `timeout` respectively

#### Scenario: Forbidden
- **WHEN** the user may not get pods in the namespace
- **THEN** the call fails with a `Forbidden` error whose hint names the verb `get`, the resource `pods` and the namespace, without the server message

### Requirement: Pod spec details never expose secret material
The pod spec payload SHALL contain volumes (name and source type with reference names only), the volume mounts of each container, the liveness, readiness and startup probes of main and init containers, tolerations, the node selector and an affinity summary made of term counts only. It SHALL never contain environment values, container command or arguments, probe exec arguments other than the program name, HTTP probe header values, the query or fragment of an HTTP probe path, CSI volume attributes, FlexVolume options, service account token audiences, Secret or ConfigMap item lists, or annotations. An exec probe SHALL show only the base name of its first argument, and only when that name consists of letters, digits, `.`, `_`, `+` or `-` and is at most 64 bytes long. Every string SHALL have control, bidi and invisible characters neutralised and be capped in bytes with a visible truncation marker; every list SHALL be capped, with a truncation flag when entries were dropped.

#### Scenario: Probe with a bearer token
- **WHEN** a liveness probe is `exec ["sh", "-c", "curl -H 'Authorization: Bearer <token>' localhost"]` and a readiness probe is `httpGet /ready?key=<token>` with header `Authorization: Bearer <token>`
- **THEN** the inspector shows `exec (sh)` and `http-get http://:<port>/ready (headers: Authorization)`, and the token appears nowhere in the payload

#### Scenario: Projected service account token
- **WHEN** a pod mounts the default projected volume with a service account token, the root CA ConfigMap and the downward API
- **THEN** the volume shows `projected: service account token (expires 3607s), configmap kube-root-ca.crt, downward API`

#### Scenario: CSI secrets volume
- **WHEN** a pod mounts a CSI volume whose `volumeAttributes` carry credentials
- **THEN** only the driver name, the read-only flag and the node-publish Secret name are shown

### Requirement: Pod spec section and copy-name in the pod inspector
The pod inspector SHALL show a "Pod spec" section once the describe snapshot is shown, listing volumes, per-container mounts and probes in kubectl describe wording, tolerations, the node selector and the affinity summary as plain text. A hostPath volume SHALL be marked by text and icon, never by colour alone. While the first load is pending the section SHALL show a loading line; an error SHALL show its own Retry without hiding the describe; a pod without any of these details SHALL show `No volumes, probes or scheduling constraints.`; a truncated payload SHALL say so. Refresh SHALL reload the describe and the pod spec, keeping the previous content visible meanwhile, with at most one pod spec request in flight. The inspector SHALL offer a Copy name button that copies the pod name taken from the inspector target (never a cluster-provided string) and reports `Copied` or `Copy failed`.

#### Scenario: Pod spec cannot be read
- **WHEN** the describe succeeds but the pod spec read fails
- **THEN** the describe stays visible and the Pod spec section shows the error with a Retry that reloads only the pod spec

#### Scenario: Copy name
- **WHEN** the user clicks Copy name in the inspector of `pod/checkout-api-7d9f8b6c4-x2k9p`
- **THEN** `checkout-api-7d9f8b6c4-x2k9p` is written to the clipboard and the inspector shows `Copied`
