# cs-16b-resource-goto — Feature description

- Surfaces: **UI** (Zone C only — `ui/src/**`; no Rust, no new IPC, no `bindings.ts`, no new dependency, no new registry command — `proposal.md` §Impact, `design.md` header, `docs/vi/design/ipc-contract.md` §23)
- Depends on (stacked base `ai/cc/p1-integration` @ `4cfccc3` — `design.md` header): **CS-16a** (command registry, palette, `:` jump, `workbench.*` commands), **CS-13a-1** (`resource_discover` / `resource_list_table` IPC, `ui/src/lib/discovery/kinds.ts`), **CS-13a-2** (`ResourceTable`, the `resources` activity), **CS-H1/H1c** (Rust-side sanitization of cluster strings and errors), DECISIONS #33/#34 (registry = app-control gate; agents bound to one window)
- Source of truth: `proposal.md`, `design.md` (**frozen interfaces** = headers of the committed stubs `ui/src/lib/commands/{goto,recent,breadcrumb,jump,palette,registry,schema}.ts`, `ui/src/components/shell/Breadcrumb.tsx`, `ui/src/components/palette/CommandPalette.tsx`, `ui/src/components/ResourceTable.tsx`), `specs/resource-goto/spec.md`, tests (all committed in `04eef41` `[red]`, READ-ONLY per `tasks.md`): `ui/src/lib/commands/{goto,recent,breadcrumb,jump.goto,palette.goto,registry.goto}.test.ts`, `ui/src/components/palette/CommandPalette.goto.test.tsx`, `ui/src/components/shell/Breadcrumb.test.tsx`, `ui/src/components/ResourceTable.select.test.tsx`, `ui/src/App.goto.test.tsx` = **111 new tests**, plus the two intentional supersedes S1 (`jump.test.ts`) and S2 (`palette.test.ts`)
- Gate (DECISIONS #28, `docs/vi/DECISIONS.md` row 28; `design.md` header): this file + `ui-ux.md` + Claude `design-review.md` `VERDICT: APPROVED` **before any code**. GUI evidence is `deferred (pre-demo)` (DECISIONS #32, row 32).

## 1. Goal (1–3 sentences)

After this change, a cluster operator can reach any object in one step from the palette: type a name (`Ctrl+P`) and see matching objects of every common kind as `name` + `kind · namespace · status`, or paste a kubectl-style path (`pod/nginx-abc -n web`, `deployment.apps/api`, `ctx/ns/kind/name`) and open it directly — a pod opens its inspector, any other kind opens its table with the row selected and focused. A titlebar breadcrumb `cluster ▸ namespace ▸ kind ▸ name` lets the user change one level while keeping the others, and the palette shows pinned and recent items when nothing is typed (`ui-shell.md` §5.1 UXR-26/27, §22). It stays inside UXR-10 (one 200-row page per kind, bounded fan-out), never reads Secret data, and never lets a path or breadcrumb change the cluster by itself (DECISIONS #34).

## 2. Users & entry points

- **Who:** cluster operator / developer using the desktop UI. AI agents reach the registry later via CS-20 (DECISIONS #33/#34): an agent may go to an object inside **its own window's** cluster (`view.showResource {…, select}`), but `workbench.switchContext` stays `agentAllowed: false` and no command, argument, flag or path takes a cluster / context / kubeconfig.
- **Entry points (existing CS-16a surface — this change adds NO new command ID, keybinding, `when` clause or IPC):**
  1. `Ctrl+P` (`workbench.quickOpen`) — text without prefix = kinds mode: resource TYPES (CS-16a) **plus** objects, pasted paths, recent + pinned on empty text.
  2. `Ctrl+Shift+P` → `:` — `:<kind> <name>`, `:<kind> -n <ns> [name]`, `:<kind>/<name>`, `:<ctx>/<ns>/<kind>/<name>` (same grammar, `parseGoto(body, "jump")`).
  3. Titlebar breadcrumb (new `Breadcrumb` component, left titlebar cell after the logo): each level is a button that dispatches an **existing** registry command with source `menu`.
  4. Registry (UI, not IPC): `view.showResource {gvr, namespace?, select?}` and `workbench.showPalette {text?, namespace?, gvr?}` gain **additive optional args**; all 18 command IDs and every `agentAllowed` value are unchanged.
- No Rust, no `lib/api.ts` change: object lists reuse `listResourceTable` (`resource_list_table`, `ipc-contract.md` §18/§23) and pods come from the live watch cache.

## 3. Behaviour (numbered, testable)

Test paths are relative to `ui/src/` and written `file › describe › it`. Every one of the 111 new tests and both supersedes maps to at least one B-item below; B-items without a test say so explicitly (§3.K). File aliases: GT = `lib/commands/goto.test.ts`, JG = `lib/commands/jump.goto.test.ts`, PG = `lib/commands/palette.goto.test.ts`, RC = `lib/commands/recent.test.ts`, BC = `lib/commands/breadcrumb.test.ts`, RG = `lib/commands/registry.goto.test.ts`, CP = `components/palette/CommandPalette.goto.test.tsx`, BR = `components/shell/Breadcrumb.test.tsx`, RS = `components/ResourceTable.select.test.tsx`, AP = `App.goto.test.tsx`.

### 3.A Grammar (`parseGoto`, `isGvrLike`, `parseJump`)

- **B1.** The go-to search is bounded by frozen constants: `GOTO_KINDS` = `v1/pods`, `apps/v1/deployments`, `apps/v1/statefulsets`, `apps/v1/daemonsets`, `v1/services`, `networking.k8s.io/v1/ingresses`, `v1/configmaps`, `batch/v1/jobs`, `batch/v1/cronjobs` (in that order, **never** `v1/secrets`); `GOTO_KINDS.length × GOTO_PAGE_LIMIT (200) ≤ 2 000`; `GOTO_MAX_IN_FLIGHT = 3`; `GOTO_MAX_LISTS = 18`. → test: GT › "constants (frozen — UXR-10 budget)" › "searches the common kinds, never Secrets, within the 2 000-row gate".
- **B2.** `isGvrLike(token)` is true for 2 segments whose first is a Kubernetes version (`v1/pods`, `v2beta1/things`) and 3 segments whose middle is one (`apps/v1/deployments`, `cert-manager.io/v1/certificates`); false for `deploy/api`, `pod/v1`, `nginx`, `web/deploy/api`. → test: GT › "isGvrLike" › "recognises gvr keys, not kind/name".
- **B3.** Given plain text (kinds mode), empty / whitespace → `null`; one bare word → `{kindToken:null, name, bare:true}` (a name search **and**, by CS-16a, a resource-type search); the name keeps its case. → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "empty is null; a bare word is a name AND a kind search".
- **B4.** Given two words, `<kind> <name>` → `{kindToken: lower(first), name: second}` (kind lowercased, name kept as typed). → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "<kind> <name> narrows to a kind (kind lowercased, name kept)".
- **B5.** Namespace flags work in any position: `-n <ns>`, `--namespace <ns>`, `-n=<ns>`, `--namespace=<ns>` → that namespace; `-A` / `--all-namespaces` → `"*"`; flags alone (`-n prod`) give an empty name. → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "namespace flags in any position".
- **B6.** Flag errors are fixed strings that never echo the input: `expected a namespace after -n`, `not a valid namespace name`, `conflicting namespace flags` (two namespace flags of any kind), `unknown flag` (**every** other flag, including `--context` and `--kubeconfig` — DECISIONS #34), `expected [kind] name` (three or more positionals). → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "flag errors never echo the input".
- **B7.** A pasted kubectl `kind/name` (`pod/nginx-abc -n web`, `deployment.apps/api`, `clusterrole/system:aggregate-to-admin`) → `exact:true` with the kind token lowercased and the name verbatim (a `:` in the name is allowed). → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "pasted kubectl kind/name opens directly".
- **B8.** A gvr key (`v1/pods`, `apps/v1/deployments`) without flags stays a resource-TYPE search (`null`, CS-16a); with a flag (`v1/pods -n x`) it is the error `expected [kind] name`. → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "gvr keys stay a resource-type search (CS-16a) unless flags are added".
- **B9.** `ctx/ns/kind/name` (≥ 4 segments) is parsed **from the right**: name = last, kind = second last (lowercased), namespace = third last (DNS-1123 label), context = the remaining leading segments joined by `/` (case kept — EKS ARNs contain `/`). → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "ctx/ns/kind/name is parsed from the right (context names may contain /)".
- **B10.** Malformed paths are errors: `deploy/`, `/api` and the 3-segment `web/deploy/api` → `expected kind/name or context/namespace/kind/name`; a bad namespace segment → `not a valid namespace name`; a path namespace plus a flag → `conflicting namespace flags`; `po a/b` → `expected [kind] name`. → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "malformed paths are errors".
- **B11.** Control characters (C0 / C1, e.g. `\u001b`, `\u0085`) → `invalid character`; more than `MAX_GOTO_LEN` (256) characters → `query too long`; exactly 256 is accepted. The input is never echoed. → test: GT › "parseGoto — plain (Ctrl+P, no prefix)" › "rejects control characters and over-long input without echoing it".
- **B12.** In jump mode (text after `:`) the first word is always the kind: `po nginx`, `po -n web` (kind + namespace, empty name), `deploy/api` (exact); `apps/v1/deployments -n x` → `expected [kind] name`. → test: GT › "parseGoto — jump (text after `:`)" › "the first word is always the kind".
- **B13.** `parseJump(":<kind> <name>")` and the `-n` / `-A` forms return `{kind:"object", query}` (kind lowercased): `:po nginx`, `:Deploy api -n prod`, `:po -n web`, `:po -A nginx`. → test: JG › "parseJump — objects (CS-16b)" › ":<kind> <name> and :<kind> -n <ns> [name]".
- **B14.** After `:`, pasted `deploy/api` and `prod-eu-west/checkout/deploy/payments` are `object` jumps with `exact:true` (the latter with context + namespace). → test: JG › "parseJump — objects (CS-16b)" › "pasted kind/name and ctx/ns/kind/name after `:`".
- **B15.** CS-16a is unchanged for bare kinds and gvr keys: `:po` → `resource po`; `:v1/pods`, `:apps/v1/deployments` → `resource`; `:ns a b` → error `expected one namespace`. → test: JG › "parseJump — objects (CS-16b)" › "bare kinds and gvr keys stay resource jumps (CS-16a unchanged)".
- **B16.** Grammar errors surface as jump errors with the same fixed strings: `:po a b` → `expected [kind] name`; `:po nginx --context prod` → `unknown flag`; `:web/deploy/api` → `expected kind/name or context/namespace/kind/name`. → test: JG › "parseJump — objects (CS-16b)" › "grammar errors surface as jump errors without echoing input".

### 3.B Object lists, scheduling, index (`goto.ts`)

- **B17.** `objectRequests` for a bare name (≥ `GOTO_MIN_QUERY` = 2 characters) lists the `GOTO_KINDS` **that discovery serves**, in order, in the namespace (with `MOCK_DISCOVERY`: pods, deployments, statefulsets, services, ingresses, configmaps, jobs = 7; no daemonsets / cronjobs); never Secrets. → test: GT › "objectRequests" › "a bare name lists the common kinds the cluster serves, in order, in the namespace".
- **B18.** Before discovery has loaded (no index) only `v1/pods` is searched (the watch cache needs no discovery). → test: GT › "objectRequests" › "before discovery only pods (the cache) are searched".
- **B19.** No list is requested for a one-character bare name, for an `exact` query, or when the effective namespace is `null`. → test: GT › "objectRequests" › "short names, exact queries and a missing namespace need no list".
- **B20.** `-n <ns>` overrides the palette namespace (`{namespace:"prod", allNamespaces:false}`); `-A` gives `{namespace:null, allNamespaces:true}`. → test: GT › "objectRequests" › "-n and -A override the namespace".
- **B21.** An explicit kind lists only that kind: pod aliases → `v1/pods` (even without an index); `deploy` → `apps/v1/deployments`; `secret db` → `v1/secrets` (by name only — B28); a cluster-scoped kind (`no` → `v1/nodes`) → `{namespace:null, allNamespaces:false}`; no index or an unknown token → `[]`. → test: GT › "objectRequests" › "an explicit kind lists only that kind (any listable kind, Secrets by name only)".
- **B22.** An ambiguous kind token resolves to at most `GOTO_MAX_KIND_MATCHES` (3) kinds (`certificate` → `cert-manager.io/v1/certificates`, `example.io/v2/certificates`). → test: GT › "objectRequests" › "ambiguous kinds resolve to at most 3 kinds".
- **B23.** `nextObjectLoads` starts at most `GOTO_MAX_IN_FLIGHT` (3) lists, in `wanted` order. → test: GT › "nextObjectLoads (fan-out cap)" › "starts at most GOTO_MAX_IN_FLIGHT, in wanted order".
- **B24.** It fills free slots as lists settle and skips keys already present in `loads` in any state. → test: GT › "nextObjectLoads (fan-out cap)" › "fills free slots, skipping started keys".
- **B25.** Never two requests in flight for one kind, even when the scope changed mid-load (a new namespace's pods list waits for the old pods list). → test: GT › "nextObjectLoads (fan-out cap)" › "never two requests in flight for one kind (scope changed mid-load)".
- **B26.** It stops at `GOTO_MAX_LISTS` (18) lists **started per palette opening** (`started` counts every request of the mount). → test: GT › "nextObjectLoads (fan-out cap)" › "stops at GOTO_MAX_LISTS per palette opening".
- **B27.** `objectsFromTablePage` keeps exactly `{gvr, namespace, name, status}` per row; `status` = the cell of the first column named `status`, else `phase`, else `ready` (case-insensitive); a `null` / missing cell or no such column → `""`. → test: GT › "objectsFromTablePage" › "keeps name, namespace and the Status / Phase / Ready cell".
- **B28.** Secrets (`v1/secrets`): names only — the table cells are **never read**, `status` is `""`, the entry has exactly the 4 keys, and no cell value appears in the serialized list (UXR-21). → test: GT › "objectsFromTablePage" › "Secrets: names only — cells are never read (UXR-21)".
- **B29.** A late or foreign page (another `clusterId` or another `gvr` than expected) is dropped (`null`). → test: GT › "objectsFromTablePage" › "drops pages of another cluster or kind (late / foreign)".
- **B30.** One page only: entries are cut at `GOTO_PAGE_LIMIT` (200); `truncated` is true when the server has a `continueToken`, `truncatedRows` is set, or more than 200 rows arrived. The continue token is never followed. → test: GT › "objectsFromTablePage" › "one page only: truncated when the server has more".
- **B31.** `objectsFromPods` (watch cache, 0 requests) filters by namespace (`null` / `"*"` = every row) and keeps the row status. → test: GT › "objectsFromPods (watch cache — no request)" › "filters by namespace and keeps the status".
- **B32.** `objectsFromPods` is capped like a page: 200 entries, `truncated:true` when more matched. → test: GT › "objectsFromPods (watch cache — no request)" › "is capped like a page".

### 3.C Palette items (`palette.ts`)

- **B33.** `objectQueryOf` routes plain text and `:` text to the go-to grammar: `nginx` → bare name; `:po nginx` → kind `po`; `:po` (bare kind), `>nginx` (command mode), `""`, `v1/pods` (gvr key) and `api -n` (grammar error) → `null` (errors are rendered by `paletteItems`). → test: PG › "objectQueryOf / objectWanted / paletteNeeds" › "routes plain and jump text to the go-to grammar".
- **B34.** `objectWanted` follows the query, the scope and discovery: `nginx` → 7 lists, first = pods in `checkout`; `scope.namespace = "web"` moves the default namespace to `web`; `:po nginx` with kinds `idle` → `[pods]`; `n` (too short) and `deploy/api` (exact) → `[]`. → test: PG › "objectQueryOf / objectWanted / paletteNeeds" › "wanted lists follow the query, the scope and discovery".
- **B35.** `paletteNeeds(":po nginx")` and `paletteNeeds(":deploy/api")` = `{namespaces:false, kinds:true}` (the shape of the result is unchanged; object lists are requested through `objectWanted`, not `paletteNeeds`). → test: PG › "objectQueryOf / objectWanted / paletteNeeds" › "object jumps need the kinds loader".
- **B36.** Given a bare name with `objects` loaded, object hits mix every kind: `key = obj:` + `JSON.stringify([gvr, namespace, name])`, `label` = name, `detail` = `Pod · checkout · CrashLoopBackOff` / `Deployment · checkout · 1/2` (kind label, namespace, status when non-empty; `Pod` for pods). A pod hit runs `resource.openInspector {namespace, name}`; any other kind runs `view.showResource {gvr, namespace, select: name}`. Ranking: score (equal > prefix > substring > subsequence), then `wanted` order, namespace, name; non-matching names (`checkout-api` for `payments`) are absent. → test: PG › "object hits (bare name, Ctrl+P)" › "mixes kinds: name · kind · namespace · status; Enter opens inspector or the selected row".
- **B37.** For a bare name (≥ 2 characters) with object search on, at most `GOTO_KIND_HITS` (5) resource-type hits stay **first**, then object hits. → test: PG › "object hits (bare name, Ctrl+P)" › "kind hits stay first but are capped when object search runs".
- **B38.** With object search off (`objects` absent) a bare word behaves exactly as in CS-16a: `qqqzzz` → exactly `[kinds:none "No resource type matches"]`; `cm` → no `obj…` item. → test: PG › "object hits (bare name, Ctrl+P)" › "object search off ⇒ a bare word is exactly CS-16a".
- **B39.** Status rows after the hits, in this order: `objects:loading` "Searching objects…" while any wanted list is loading or not yet started; one `objects:error:<gvr>` per failed list "Can't list <resource> — <reason>" (reason only); `objects:truncated` "Some lists are cut at 200 rows — narrow with -n or a kind" when an `ok` list is truncated; `objects:none` "No object matches" (last row) when nothing is pending and there are 0 hits. All are inert (`request: null`). → test: PG › "object hits (bare name, Ctrl+P)" › "status rows: searching, per-kind error (reason only), truncated, none".
- **B40.** Once the opening started `GOTO_MAX_LISTS` lists (`objectsCapped`), never-started lists show `objects:capped` "Search limit reached — reopen the palette to search more" instead of `objects:loading`. → test: PG › "object hits (bare name, Ctrl+P)" › "the per-opening request cap is reported instead of searching forever".
- **B41.** `secret db` (explicit kind) shows the Secret hit `db-creds` with detail `Secret · checkout` and request `view.showResource {gvr:"v1/secrets", namespace:"checkout", select:"db-creds"}` — name and namespace only. → test: PG › "object hits (bare name, Ctrl+P)" › "Secrets: name and namespace only".
- **B42.** Hostile names stay plain strings; keys stay unique across namespaces; at most `GOTO_MAX_OBJECT_ITEMS` (30) object hits and `MAX_PALETTE_ITEMS` (50) items in total. → test: PG › "object hits (bare name, Ctrl+P)" › "hostile names stay plain strings; keys stay unique across namespaces; lists are capped".
- **B43.** `:po pay` lists only pod hits (the CS-16a error is gone): only `payments-5b7c9d-crash`. → test: PG › "<kind> <name>, -n, -A" › ":po nginx narrows to pods (superseding the CS-16a error)".
- **B44.** A kind with no name lists its objects (`deploy -n checkout` → `checkout-api`, `payments`, in name order); `-n` picks the namespace. → test: PG › "<kind> <name>, -n, -A" › "a kind with no name lists its objects; -n picks the namespace".
- **B45.** Unknown or loading kinds say so: `qqqzzz api` and `:qqqzzz api` → exactly `[kinds:none]`; `deploy api` with kinds `loading` includes `kinds:loading`; `:deploy api` with kinds `loading` → exactly `[kinds:loading]`. → test: PG › "<kind> <name>, -n, -A" › "unknown or loading kinds say so".
- **B46.** With object search off, a kind-qualified query (`:po nginx`) is exactly one inert row `objects:off` "Object search is not available". → test: PG › "<kind> <name>, -n, -A" › "object search off ⇒ one inert row for kind-qualified queries".
- **B47.** A grammar error (plain or `:`) is exactly one inert row `{key:"error", label: message}` (`api -n` → "expected a namespace after -n"). → test: PG › "<kind> <name>, -n, -A" › "grammar errors are one inert row".
- **B48.** Pasted `pod/nginx-abc -n web` → exactly one item `goto:v1/pods` (label `nginx-abc`, detail `Pod · web`, `resource.openInspector {namespace:"web", name:"nginx-abc"}`) **even while kinds are loading** (pod aliases do not wait for discovery). → test: PG › "pasted paths (exact — open directly, no list)" › "pod/nginx-abc -n web → inspector, even before discovery".
- **B49.** Pasted `deployment.apps/payments` → one item `goto:apps/v1/deployments` (label `payments`, detail `Deployment · checkout`, `view.showResource {gvr, namespace:"checkout", select:"payments"}`) in the palette's current namespace; a cluster-scoped kind (`no/node-eu-1a-1`) → detail `Node · cluster`, `namespace:"*"`. → test: PG › "pasted paths (exact — open directly, no list)" › "kind.group/name → the table with the row selected, in the current namespace".
- **B50.** The palette explains what is missing: `deploy/api` while kinds load → exactly `[kinds:loading]`; unknown kind (`qqqzzz/api`) → exactly `[kinds:none]`; `pod/x -A` → inert `goto:ns` "Add -n <namespace> to open a pod". → test: PG › "pasted paths (exact — open directly, no list)" › "explains what is missing".
- **B51.** `ctx/ns/kind/name` on the window's **own** context (`prod-eu-west/web/pod/nginx-abc`) opens directly (the inspector request for `web` / `nginx-abc`). → test: PG › "pasted paths (exact — open directly, no list)" › "ctx/ns/kind/name on the window's context opens directly".
- **B52.** A path on **another** context (DECISIONS #34): if the context is in `contexts` the **only** item is `ctx:<ctx>` "Switch to context <ctx>" · "then paste again" with `workbench.switchContext {context}`; if it is not, the only item is inert `goto:context` "Unknown context". Nothing is opened or chained. → test: PG › "pasted paths (exact — open directly, no list)" › "another context: only offer the user's context switch (never chained, DECISIONS #34)".
- **B53.** Pasted paths need a connected cluster: with `view.showResource` disabled the only item is `connect` ("Connect to a cluster first"). → test: PG › "pasted paths (exact — open directly, no list)" › "needs a connected cluster".
- **B54.** On empty text in kinds mode (connected, `recent` given) the palette lists pinned items (`pin:<key>`, detail `pinned · <entry detail>`), then recent items (`recent:<key>`, detail = entry detail), then the CS-16a kinds list; each runs the entry's stored request. → test: PG › "recent + pinned (empty text)" › "pinned, then recent, then the CS-16a kinds list".
- **B55.** Recent / pinned items appear **only** on empty text (`cm` shows none) and **only** when connected (disabled → exactly `[connect]`). → test: PG › "recent + pinned (empty text)" › "only on empty text and only when connected".
- **B56.** Breadcrumb scope `gvr`: with `scope.gvr = "apps/v1/deployments"`, every `:ns` item (All namespaces, a listed name, the manual name) requests `view.showResource {gvr, namespace}` — the same kind in the chosen namespace; for `v1/pods` the CS-16a `workbench.switchNamespace {namespace}` is kept. → test: PG › "breadcrumb scope" › ":ns with scope.gvr reopens the same kind in the chosen namespace".
- **B57.** Breadcrumb scope `namespace`: kind items of namespaced kinds carry it (`cm` → `view.showResource {gvr:"v1/configmaps", namespace:"web"}`; `pod` → `view.showWorkloads {namespace:"web"}`); cluster-scoped kinds keep `namespace:"*"` (`no`). This runs without object search (CS-16a + scope). → test: PG › "breadcrumb scope" › "scope.namespace is kept when choosing a kind".

### 3.D CommandPalette orchestration (`CommandPalette.tsx`)

- **B58.** Without `loadObjects` the palette is CS-16a: `qqqzzz` shows "No resource type matches" and never "Searching objects…". → test: CP › "CommandPalette — object search (CS-16b)" › "without loadObjects nothing changes (CS-16a)".
- **B59.** With `loadObjects`, typing `pay` shows "Searching objects…" and starts **no** request before the debounce (`GOTO_DEBOUNCE_MS` = 150 ms); then ≤ 3 lists are in flight in kind order (pods `{gvr:"v1/pods", namespace:"checkout", allNamespaces:false}`, deployments, statefulsets); each settle starts the next allowed list (services); all 7 distinct lists are requested exactly once; max in flight = 3, max per kind = 1; the searching row disappears when all settle. → test: CP › "CommandPalette — object search (CS-16b)" › "fans out after the debounce, ≤ 3 in flight, in kind order, ≤ 1 per kind".
- **B60.** Typing another **name** (same wanted keys) never starts a request (7 calls stay 7); the hit `Deployment · checkout · 1/2` is the active item; Enter calls `onClose` once then `onRun({id:"view.showResource", args:{gvr:"apps/v1/deployments", namespace:"checkout", select:"payments"}})`. → test: CP › "CommandPalette — object search (CS-16b)" › "typing another name never starts a request; Enter opens the hit".
- **B61.** A new `-n` scope loads that namespace's lists (the 8th call is pods in `b`); a key is requested at most once per mount; requests stay ≤ `GOTO_MAX_LISTS` (18) per opening — the third scope stops at 18, the palette shows "Search limit reached — reopen the palette to search more", and a fourth scope sends nothing. → test: CP › "CommandPalette — object search (CS-16b)" › "a new -n scope loads that namespace; requests stay ≤ GOTO_MAX_LISTS per opening".
- **B62.** Loader errors show only the IpcError `reason` or a generic text, never `Error.message`: a thrown `Error("Bearer SECRET-BODY")` → "Can't list services — request failed"; an IpcError `{kind:"k8s", code:403, reason:"forbidden", hint:"x"}` → "Can't list configmaps — forbidden"; `SECRET-BODY` is absent from the document. → test: CP › "CommandPalette — object search (CS-16b)" › "errors show the IpcError reason or a generic text — never Error.message".
- **B63.** Closing (unmounting) before the debounce elapses never loads: timers are dropped, results are ignored. → test: CP › "CommandPalette — object search (CS-16b)" › "closing before the debounce never loads".
- **B64.** A hostile object name (`<img src=x onerror="alert(1)">`) renders as text; the list contains no `<img>`. → test: CP › "CommandPalette — object search (CS-16b)" › "hostile object names render as text only".

### 3.E Recent and pinned (`recent.ts` + palette + App)

- **B65.** `recentEntryOf` builds entries only for: `view.showResource` (label = `select` ?? the resource segment of `gvr`; detail = the resource segment when `select` is set, then the namespace (`all namespaces` for `*`), joined by ` · ` with absent parts dropped — e.g. `deployments · checkout` with `select`, `checkout` without, `""` with neither), `view.showWorkloads` (label `Pods`; detail = namespace, `current namespace` when absent), `resource.openInspector` (label = name, detail `pods · <namespace>`), `workbench.switchNamespace {namespace}` (label = namespace, `All namespaces` for `*`, detail `namespace`). Each keeps `clusterId` and a copy of the `request`. → test: RC › "recentEntryOf" › "objects, kinds, pods and namespaces become entries".
- **B66.** Pickers and other commands are not recorded: `switchNamespace {}`, `switchContext {context}`, `navigateBack`, `resource.logs` → `null`. → test: RC › "recentEntryOf" › "pickers, contexts and other commands are not recorded".
- **B67.** Equal requests share a key whatever the argument order; different args → different keys. → test: RC › "recentEntryOf" › "equal requests share a key whatever the arg order".
- **B68.** `recordRecent` is newest first with move-to-front dedupe and never mutates (`EMPTY_RECENT` stays empty). → test: RC › "recordRecent" › "newest first, move-to-front dedupe, never mutates".
- **B69.** At most `RECENT_LIMIT` (8) recent entries **per cluster**; other clusters are untouched. → test: RC › "recordRecent" › "keeps RECENT_LIMIT per cluster".
- **B70.** `togglePinned` pins in order (oldest first), unpins on a second toggle, and `recentFor` hides pinned entries from `recent`. → test: RC › "togglePinned / recentFor" › "pins in order, unpins, and hides pinned entries from recent".
- **B71.** An entry of cluster A never shows on cluster B (UXR-1). → test: RC › "togglePinned / recentFor" › "an entry of cluster A never shows on cluster B (UXR-1)".
- **B72.** At most `PINNED_LIMIT` (12) pins per cluster; a 13th pin returns the **same state object**; another cluster still accepts pins. → test: RC › "togglePinned / recentFor" › "caps pins at PINNED_LIMIT per cluster (extra pin = same state)".
- **B73.** In the component, recent entries come first on empty text, the first is the active item, and Enter runs the entry's request. → test: CP › "CommandPalette — recent, pin key, scope (CS-16b)" › "recent entries come first on empty text and run on Enter".
- **B74.** With `onTogglePin`, `Ctrl+Enter` and `Cmd+Enter` on the active item call `onTogglePin(request)` and keep the palette open: no `onRun`, no `onClose`, and the keydown does not reach `window`. → test: CP › "CommandPalette — recent, pin key, scope (CS-16b)" › "Ctrl/Cmd+Enter toggles the pin of the active item and keeps the palette open".
- **B75.** Without `onTogglePin`, `Ctrl+Enter` behaves as Enter (CS-16a). → test: CP › "CommandPalette — recent, pin key, scope (CS-16b)" › "without onTogglePin, Ctrl+Enter runs as before".
- **B76.** Component scope: `:ns ` with `scope.gvr = "apps/v1/deployments"` then `:ns kube` + Enter runs `view.showResource {gvr:"apps/v1/deployments", namespace:"kube-system"}`. → test: CP › "CommandPalette — recent, pin key, scope (CS-16b)" › "scope: :ns reopens the scoped kind".
- **B77.** In the app: an object opened from the palette is recorded (only when `dispatch` returned ok, only from the palette); the next empty palette shows it first as `recent:…` containing "payments"; `Ctrl+Enter` pins it and the palette stays open; the next palette shows `pin:…` with "pinned · deployments · checkout"; after connecting to another context no `pin:` / `recent:` item appears. → test: AP › "App — recent + pinned (in-session, per cluster)" › "opened objects show first on an empty palette; Ctrl+Enter pins; another cluster sees none".

### 3.F Breadcrumb (`breadcrumb.ts`, `Breadcrumb.tsx`, App titlebar)

- **B78.** No window context → `[]`; `breadcrumbOf(null, null)` → `[]`. → test: BC › "breadcrumbOf" › "nothing without a connected window".
- **B79.** With a context but no main tab, a stale tab (another cluster), or another kind (`settings`) → only the cluster crumb `{level:"cluster", text:<context>, request: workbench.switchContext {}}`. → test: BC › "breadcrumbOf" › "cluster only without a main tab, for a stale tab, or for other kinds".
- **B80.** Pods tab → cluster ▸ namespace (`workbench.switchNamespace {}`; `all namespaces` for `*`) ▸ `pods` (`workbench.showPalette {text:"", namespace}`). → test: BC › "breadcrumbOf" › "pods: cluster ▸ namespace ▸ pods".
- **B81.** `resources` tab with a valid gvr → cluster ▸ namespace (`workbench.showPalette {text:":ns ", gvr}` — choosing a namespace reopens the **same kind**) ▸ kind = resource segment (`workbench.showPalette {text:"", namespace}` — choosing a kind **keeps the namespace**); an invalid target (`../../etc`) → cluster only. → test: BC › "breadcrumbOf" › "resources: changing the namespace keeps the kind, changing the kind keeps the namespace".
- **B82.** `inspector` / `logs` with a `pod/<name>` target → cluster ▸ namespace ▸ `pods` ▸ name (`workbench.showPalette {text:":pods -n <namespace> "}` — object search among that namespace's pods). → test: BC › "breadcrumbOf" › "inspector / logs of a pod add the name level (object search in that namespace)".
- **B83.** Every crumb request validates against the registry's closed schemas and carries **no** `context` / `clusterId` argument (DECISIONS #34). → test: BC › "breadcrumbOf" › "every request validates against the registry and never names a cluster (DECISIONS #34)".
- **B84.** Hostile context names are carried as plain text. → test: BC › "breadcrumbOf" › "hostile names are carried as plain text".
- **B85.** `Breadcrumb` renders `null` for no crumbs. → test: BR › "Breadcrumb" › "renders nothing without crumbs".
- **B86.** `Breadcrumb` is `<nav aria-label="Breadcrumb" data-testid="breadcrumb">` with one `<button type="button">` per level (`breadcrumb-<level>`, `aria-label` = `Change <level>: <text>`, text = only child) in order, separated by `▸` (`aria-hidden`; 2 separators for 3 crumbs). → test: BR › "Breadcrumb" › "is a labelled nav with one button per level, in order, separated by ▸".
- **B87.** Clicking a level calls `onRun(crumb.request)` once; nothing else. → test: BR › "Breadcrumb" › "each level runs its request".
- **B88.** Hostile crumb text renders as text (no `<img>`). → test: BR › "Breadcrumb" › "hostile cluster names render as text only".
- **B89.** In the app, the titlebar shows `prod-eu-west`, `checkout`, `pods` for the Pods tab and updates to `prod-eu-west`, `checkout`, `deployments` after `:deploy`. → test: AP › "App — titlebar breadcrumb" › "shows cluster ▸ namespace ▸ kind of the main tab".
- **B90.** Namespace level on a Deployments tab opens the palette with text `:ns ` and the namespace list; choosing `kube-system` reopens **Deployments** there (tab title `Resources · apps/v1/deployments`, a `deployments` list call for `kube-system` with `limit: 500`) and the breadcrumb reads `prod-eu-west ▸ kube-system ▸ deployments`. → test: AP › "App — titlebar breadcrumb" › "namespace level: picking a namespace reopens the SAME kind there".
- **B91.** Kind level on the Pods tab opens the palette with empty text; choosing ConfigMap opens `Resources · v1/configmaps` in `checkout` (`limit: 500`); the cluster level opens the context picker (`:ctx `) and changes nothing by itself. → test: AP › "App — titlebar breadcrumb" › "kind level keeps the namespace; cluster level opens the context picker".

### 3.G ResourceTable go-to select (`ResourceTable.tsx`)

- **B92.** With `select = {namespace, name, token}` the first displayed row with that name (and namespace) on the first page becomes the selected row (`aria-activedescendant="resource-row-1"` for `payments`) and `resource-scroll` receives focus; no `resource-select-missing`. → test: RS › "ResourceTable — go-to select (CS-16b)" › "selects the named row on the first page and focuses the grid".
- **B93.** A row that arrives on a later auto-page is selected when it arrives (`r-1100` of 1 200 → `resource-row-1100`); the "missing" note does not show while pages are still being auto-loaded. → test: RS › "ResourceTable — go-to select (CS-16b)" › "selects a row that arrives on a later auto-page".
- **B94.** When loading has settled and the row is not in the loaded rows (UXR-10 stops at 2 000), `resource-select-missing` (role `status`) reads "`<name>` is not in the loaded rows" and nothing is selected; after **Load more** brings the row it is selected and the note disappears. → test: RS › "ResourceTable — go-to select (CS-16b)" › "says so when the row is not loaded, and selects it once Load more brings it".
- **B95.** In an all-namespaces table the namespace must match (`web`'s `api`, not `checkout`'s `api`). → test: RS › "ResourceTable — go-to select (CS-16b)" › "matches the namespace in an all-namespaces table; null namespace = first by name". (The `null`-namespace half of the title — first row by name — is specified by the stub header only; see §3.K B120.)
- **B96.** A **new token** makes the request pending again: after the user moved the selection away, re-rendering with the same token changes nothing; a new token selects again. → test: RS › "ResourceTable — go-to select (CS-16b)" › "a new token selects again after the user moved away".
- **B97.** Without `select` (absent or `null`) nothing changes: no note, no focus steal, no selection. → test: RS › "ResourceTable — go-to select (CS-16b)" › "without select nothing changes (no note, no focus steal)".
- **B98.** The requested name renders as text only in the note. → test: RS › "ResourceTable — go-to select (CS-16b)" › "the requested name renders as text only".

### 3.H Registry arguments (`registry.ts`, `schema.ts`)

- **B99.** The catalog keeps **18** command IDs; the `agentAllowed: false` set is exactly `["workbench.switchContext"]`; no command except `switchContext` (whose own `context` arg is the CS-16a user picker) has a `clusterId` / `cluster` / `context` / `kubeconfig` property. → test: RG › "catalog after CS-16b" › "adds no command and keeps switchContext the only agent-forbidden one".
- **B100.** `view.showResource` accepts optional `select`: a normal name, an RBAC name with `:` (`system:aggregate-to-admin`) pass and are returned unchanged; `../etc` and a NUL character → `pattern`; `""` → `tooShort`; 254 characters → `tooLong`. → test: RG › "catalog after CS-16b" › "view.showResource accepts an optional select (object name, no slash/control)".
- **B101.** `workbench.showPalette` accepts optional `namespace` (a DNS-1123 label or `*`) and `gvr`; `Bad_NS` → `pattern` on `namespace`; `../x` → `pattern` on `gvr`; an unknown `context` property → `unknownProperty`. → test: RG › "catalog after CS-16b" › "workbench.showPalette accepts an optional scope (namespace, gvr)".
- **B102.** An agent-source `view.showResource {gvr:"apps/v1/deployments", namespace:"checkout", select:"payments"}` is accepted and reaches the handler; an agent-source `workbench.switchContext` → `agentForbidden` and the handler is **not** called; a `menu`-source `switchContext {}` (the breadcrumb) is accepted. → test: RG › "catalog after CS-16b" › "an agent may go to an object but still never switch context".

### 3.I Whole-app go-to and pasted paths (`App.tsx` wiring)

- **B103.** Given a connected window with a live Pods tab (`prod-eu-west`, `checkout`), when the user opens `Ctrl+P` and types `payments`, then the deployment hit `Deployment · checkout · 1/2` and the pod hit `Pod · checkout · ContainerCreating` appear; **no** `pods` list request is sent (watch cache) and **no** `secrets` request; every other list is ONE call with `limit: 200`, `continueToken: null` (the `deployments` call is exactly `{clusterId:"prod-eu-west", group:"apps", version:"v1", resource:"deployments", namespace:"checkout", allNamespaces:false, labelSelector:null, fieldSelector:null, limit:200, continueToken:null}`); no kind is requested twice. → test: AP › "App — go-to object (Ctrl+P, UXR-26/27)" › "a name finds objects across kinds: pods from the watch cache, other kinds from ONE Table page each".
- **B104.** Enter on the non-pod hit opens a `Resources · apps/v1/deployments` tab in zone `main`, the `payments` row is selected (`aria-activedescendant` resolves to a row containing "payments") and the grid has focus (`document.activeElement` = `resource-scroll`) after the palette closed. → test: AP › "App — go-to object (Ctrl+P, UXR-26/27)" › "Enter on a non-pod hit opens its table with the row selected and focused".
- **B105.** Enter on a pod hit opens that pod's inspector (`Inspector · pod/<name>` in the right zone). → test: AP › "App — go-to object (Ctrl+P, UXR-26/27)" › "Enter on a pod hit opens its inspector".
- **B106.** `:po pay` in the `Ctrl+Shift+P` palette shows the pod hit; the old text "object names after a kind are not supported yet" is gone. → test: AP › "App — go-to object (Ctrl+P, UXR-26/27)" › ":po <name> narrows to pods (CS-16a error superseded)".
- **B107.** `secret db` finds `db-creds` with detail containing `Secret · checkout`; neither `s3cr3t` nor `c2VjcmV0` (the Status / Data cells of the Secret page) appears anywhere in the document. → test: AP › "App — go-to object (Ctrl+P, UXR-26/27)" › "Secrets are searchable by name only — cell values never reach the UI".
- **B108.** `deploy pay -A` requests `deployments` once with `namespace: null`, `allNamespaces: true`, `limit: 200`, `continueToken: null`. → test: AP › "App — go-to object (Ctrl+P, UXR-26/27)" › "-A searches all namespaces with the same one-page cap (UXR-10)".
- **B109.** Pasting `deployment.apps/checkout-api -n checkout` shows the item `goto:apps/v1/deployments` with **zero** list requests; Enter opens the table with the `checkout-api` row selected. → test: AP › "App — pasted paths" › "kind.group/name -n ns opens the table with the row selected, without a search list".
- **B110.** Pasting `pod/<name> -n checkout` shows `goto:v1/pods`; Enter opens `Inspector · pod/<name>`. → test: AP › "App — pasted paths" › "pod/name opens the inspector".
- **B111.** Pasting `kind-k8x-test/default/pod/x` while on `prod-eu-west` shows **only** `ctx:kind-k8x-test`; Enter runs the normal connect flow (a new watch for `kind-k8x-test`) and opens **no** inspector (right zone empty). → test: AP › "App — pasted paths" › "a path on another context only offers the user's context switch".

### 3.J Intentional supersedes of CS-16a tests (design.md S1 / S2)

- **S1.** `parseJump(":po nginx")` is now `{kind:"object", query:{kindToken:"po", name:"nginx"}}`; the CS-16a error "object names after a kind are not supported yet" no longer exists. Reason: proposal CS-16b + `ui-shell.md` §5.1 UXR-27. → test: `lib/commands/jump.test.ts` › "parseJump" › "object names after a kind are object jumps (CS-16b)" (replaces "object names after a kind are CS-16b"; the comment in the test cites design.md S1).
- **S2.** The rule "a parser error is exactly one inert item whose label is the message" is unchanged; only the input changed from `:po nginx` (no longer an error) to `:ns a b` (label `expected one namespace`; same 3 assertions: length 1, label, `request: null` / `fill: null`). → test: `lib/commands/palette.test.ts` › "jump mode" › "parser errors become one inert item".

### 3.K Contract branches with NO acceptance test (implementer follows the stub header / `design.md`; **reviewer checks by hand**)

The 4 branches named in `design.md` (notes for implementer / reviewer) and `tasks.md`:

- **B112 (`goto:invalid`).** Given an exact pod path whose name is not a DNS-1123 subdomain (e.g. `pod/Bad_Name -n web`), the palette shows one inert item `goto:invalid` "Not a valid pod name" (no request). → no test — reviewer checks by hand against the stub header (`palette.ts` header + `design.md` §Palette items).
- **B113 (`objects:ns`).** Given an object query that needs a list but no namespace resolves (no `-n`, no `scope.namespace`, `currentNamespace === null`) and `objects` is on, the palette shows one inert item `objects:ns` "Add -n <namespace>". → no test — reviewer checks by hand against the stub header.
- **B114 (exact namespaced path without a namespace).** Given an exact path to a **namespaced non-pod kind** where the effective namespace is `null` (path has none, no `-n`, no scope namespace, no current namespace), the palette shows one inert item `goto:ns` "Add -n <namespace>" (no request). → no test — reviewer checks by hand against the stub header.
- **B115 (`kinds:error` on exact paths).** Given an exact path with a non-pod kind token while discovery failed, the palette shows `kinds:error` "Can't load resource types — <reason>" (not `kinds:none`). → no test — reviewer checks by hand against the stub header.

Additional untested branches found while mapping tests to the `design.md` §App wiring (no acceptance test; implementer follows `design.md`, reviewer checks by hand):

- **B116 (`select` on `v1/pods` through the registry).** `view.showResource {gvr:"v1/pods", namespace, select}` opens/dedupes the Pods tab **then** `openInspector({namespace, name: select}, false)`. → no test — reviewer checks by hand against design §App wiring 3.
- **B117 (pod `select` failures).** `view.showResource {gvr:"v1/pods", namespace:"*", select}` returns `{ok:false, code:"failed", message:"a namespace is required to select a pod"}` and opens nothing; a pod `select` that is not a DNS-1123 subdomain returns `failed` with message `invalid pod name`. → no test — reviewer checks by hand against design §App wiring 3. Where a user-visible surface shows such a dispatch failure is **not specified by the frozen contract**.
- **B118 (`stale response`).** `loadObjects` rejects `{reason:"stale response"}` when `objectsFromTablePage` returns `null` (foreign / late page) or when the window's pinned cluster changed before the response resolved. → no test — reviewer checks by hand against design §App wiring 6.
- **B119 (pods cache from an all-namespaces Pods tab).** With a live Pods tab of the **same cluster** whose namespace is `*`, a pods list for any namespace is served from the cache (`objectsFromPods(rows, allNamespaces ? null : namespace)`, 0 requests); with a live tab of namespace `X`, only requests for `X` (not `-A`) are served from it; otherwise one Table page is requested. Only the `checkout` live-tab case is covered (B103). → no test — reviewer checks by hand against design §App wiring 6.
- **B120 (`null` select namespace).** `select.namespace === null` selects the first displayed row by name (cluster-scoped kinds, or a table pinned to all namespaces whose select has no namespace). → no test — the `RS` test title says so, but its body only exercises a namespace match; reviewer checks by hand against the `ResourceTable.tsx` header. (Referenced from B95.)
- **B121 (recording rules).** Recent is recorded only for a dispatch from the **palette** that returned ok; breadcrumb (`menu`) and other sources are not recorded, and the entry is built with the cluster id captured **at dispatch time** (`design.md` deviation 8 and §App wiring 5). → no test beyond B77 — reviewer checks by hand.
- **B122 (`workbench.showPalette` scope parsing).** `scope = {namespace: args.namespace ?? null, gvr: args.gvr if parseGvrKey accepts it else null}` when at least one is present, else `null`. → no test beyond B90/B91 — reviewer checks by hand against design §App wiring 2.

## 4. Flows

**Flow A — find an object by name (main).**
1. User presses `Ctrl+P` (palette opens, kinds mode; `loadKinds` runs once) and types `payments`.
2. Immediately: resource-type hits (≤ 5) + `objects:loading` "Searching objects…" (pods from the cache already resolve, 0 requests).
3. After 150 ms of unchanged wanted-list keys: lists start, ≤ 3 in flight, ≤ 1 per kind, ≤ 18 per opening; each settle starts the next allowed list. Hits appear as lists land (score, `wanted` order, namespace, name).
4. User moves with `↑/↓`, presses `Enter`: palette closes, then the registry runs `resource.openInspector` (pod) or `view.showResource {…, select}` (other kinds → `resources` tab, row selected, grid focused).
5. Alternative: more typing (name only) filters locally with no request; `-n <ns>` / `-A` / a kind token that changes the wanted keys restarts the 150 ms debounce; `Esc` closes and drops all pending timers and results.

**Flow B — paste a path.** `pod/nginx-abc -n web` / `deployment.apps/api` / `ctx/ns/kind/name` → exactly one item (no list) → `Enter` opens it. Path on another context → only "Switch to context X · then paste again"; the user runs it, the normal connect flow runs, the user pastes again (DECISIONS #34: no chained open).

**Flow C — breadcrumb.** Click or `Enter`/`Space` on a level → the crumb's request is dispatched with source `menu` → namespace level on a Pods tab = namespace picker, on a `resources` tab = `:ns ` picker that reopens the same kind; kind level = kind picker keeping the namespace; name level = object search among that namespace's pods; cluster level = context picker only.

**Flow D — recent and pinned.** Empty palette → pinned, recent, CS-16a kinds. `Ctrl/Cmd+Enter` on the active item toggles its pin (palette stays open); `Enter` runs it.

**Failure paths.** A list fails → that kind shows `objects:error:<gvr>` with the reason, other kinds still produce hits. All lists done and 0 hits → `objects:none`. `Esc` at any time closes. There is no retry button: reopening the palette (or retyping with a different scope) starts a fresh set of requests; same-scope retry in one opening is not offered (a key is requested at most once per mount).

## 5. States & data

| State | Trigger | What the user sees | IPC / registry result |
|---|---|---|---|
| palette empty, nothing recorded | open palette, no text, no recent | CS-16a kinds list | none |
| palette empty with history | open palette, no text, recent / pinned exist, connected | `pin:` items (`pinned · <detail>`), `recent:` items, then kinds | none |
| objects loading | name typed, any wanted list loading or not yet started | resource-type hits + inert "Searching objects…" | up to 3 `resource_list_table` in flight |
| objects ok | lists landed, ≥ 1 hit | `name` + `kind · namespace · status` rows (≤ 30), kind hits first (≤ 5) | `resource.openInspector` / `view.showResource {select}` |
| objects empty | all lists settled, 0 hits | inert "No object matches" | none |
| list error | a list rejects | inert "Can't list <resource> — <reason>" (reason = IpcError `reason` or `request failed`), other hits unaffected | IpcError `k8s` reason only |
| list truncated | an ok list is cut | inert "Some lists are cut at 200 rows — narrow with -n or a kind" | one page only, no continue |
| search capped | 18 lists started in this opening | inert "Search limit reached — reopen the palette to search more" | no further request |
| object search off | `loadObjects` absent, kind-qualified query | inert "Object search is not available" | none |
| grammar error | invalid text | one inert row with the fixed message | none |
| pasted path ok | exact path | one `goto:<gvr>` item (pod → inspector, other → table + select) | none |
| pasted path blocked | no namespace / invalid pod name / unknown context / not connected / kinds loading, error or none | inert "Add -n <namespace> to open a pod", "Add -n <namespace>", "Not a valid pod name", "Unknown context", "Connect to a cluster first", `kinds:loading`, `kinds:error`, `kinds:none` | none |
| path on another context | exact, `context` ≠ window context, known | only "Switch to context X" · "then paste again" | `workbench.switchContext {context}` (user only) |
| breadcrumb absent | no window context | nothing rendered | — |
| breadcrumb cluster-only | no main tab / stale tab / other kind | `cluster` crumb only | `workbench.switchContext {}` opens the picker |
| breadcrumb 3 / 4 levels | Pods, `resources`, inspector / logs tab | `cluster ▸ namespace ▸ kind [▸ name]` | existing commands, source `menu` |
| row selected | go-to onto a table | row selected + scrolled + grid focused | none |
| row not loaded | table settled, row absent | note "`<name>` is not in the loaded rows" | Load more / Refresh |
| disconnected / another cluster | window connected elsewhere | recent of that cluster only; stale tabs yield the cluster crumb only | no cross-cluster mixing |

## 6. Errors & messages

Exact user-facing wording (English). None echoes the typed text, a cluster-sourced string other than the object / resource name being named, or an `Error.message`.

- **Grammar (inert row `error`, also `:` jump errors):** `query too long`, `invalid character`, `expected a namespace after -n`, `not a valid namespace name`, `conflicting namespace flags`, `unknown flag`, `expected [kind] name`, `expected kind/name or context/namespace/kind/name`; jump-level: `jump too long`, `expected one namespace` (CS-16a).
- **Object search rows:** `Searching objects…`, `Can't list <resource> — <reason>`, `Some lists are cut at 200 rows — narrow with -n or a kind`, `No object matches`, `Search limit reached — reopen the palette to search more`, `Object search is not available`, `Add -n <namespace>` (`objects:ns`).
- **Resource-type rows (CS-16a, reused):** `Loading resource types…`, `Can't load resource types — <reason>`, `No resource type matches`, `Connect to a cluster first`.
- **Pasted paths:** `Add -n <namespace> to open a pod`, `Add -n <namespace>` (non-pod kinds), `Not a valid pod name`, `Unknown context`, `Switch to context <ctx>` with detail `then paste again`. The `<namespace>` in these strings is **literal text**, not a placeholder to fill in.
- **Recent / pinned:** detail prefix `pinned · `; recent detail strings per B65 (`all namespaces`, `current namespace`, `namespace`, `pods · <namespace>`).
- **ResourceTable:** `<name> is not in the loaded rows` (`resource-select-missing`, role `status`).
- **Breadcrumb:** `aria-label` `Breadcrumb` (nav), `Change <level>: <text>` (buttons), `all namespaces` for `"*"`.
- **Registry (dispatch result, no UI surface specified):** `failed` "a namespace is required to select a pod", `failed` "invalid pod name", `agentForbidden` for `workbench.switchContext` from source `agent`.
- **Loader errors:** only the IpcError `reason` (cut to 120 characters by the component) or `request failed`; late / foreign pages → `stale response` (internal reason, B118).

## 7. Security & privacy notes

Zone C; the registry is the CS-20 app-control surface, hence the mini threat model of `design.md`:

- **No cluster change by paste or breadcrumb (DECISIONS #34).** A path naming another context only yields a **user** `workbench.switchContext {context}` item (B52); it never chains an open. No command or argument takes a cluster / context / kubeconfig except the user-only `switchContext` picker; `workbench.switchContext` stays `agentAllowed: false` (agents get `agentForbidden` before args are read — B99/B102). The breadcrumb cluster level only **opens** the picker with source `menu` (B79/B83/B91). `parseGoto` rejects every flag except `-n`/`--namespace`/`-A`/`--all-namespaces`, including `--context`, `--kubeconfig`, `--cluster` (B6/B16).
- **Closed schemas for the new args.** `select` (1–253 characters, no `/`, no C0/C1) is compared only with listed row names and **never** put into a request path (RBAC names with `:` are valid); `gvr` goes through `GVR_KEY_PATTERN` + `parseGvrKey` before any request (B100/B101).
- **Secrets are names only (UXR-21).** `v1/secrets` is outside `GOTO_KINDS`; it is listed only when the user types the kind; `objectsFromTablePage` never reads a Secret's cells; no data-reading API is called (B21/B28/B41/B107).
- **UXR-10 / DoS.** One page of 200 per (kind, scope), `continue` never followed, ≤ 3 in flight, ≤ 1 per kind, ≤ 18 lists per opening, debounce 150 ms, name changes never send a request, unmount cancels timers and drops results, ≤ 30 object hits and ≤ 50 palette items (B23–B26/B30/B59–B63).
- **No cross-cluster mixing.** `objectsFromTablePage` rejects pages of another cluster / kind; the App re-checks the pinned cluster at resolve; recent / pinned are filtered by the window's cluster (UXR-1 — B29/B71/B77/B118).
- **Untrusted text (`ui-shell.md` §9).** Object, namespace, context and kind names are cluster data: rendered as text only, never `dangerouslySetInnerHTML`, never a regex input; Rust already sanitizes table strings (CS-H1) (B42/B64/B84/B88/B98).
- **No leaking of internals.** Loader failures show `reason` or `request failed`, never `Error.message` (test string `SECRET-BODY`, B62); no `console.*`; no logging of queries, names or selectors.
- Also: no `unwrap`-style throw out of render / effect / handler / loader (failures become state); colours via tokens only.

## 8. Out of scope

Implementer must NOT build these (`proposal.md` "not doing" list; `design.md` open-question defaults; `ui-shell.md` §22):

1. Watching kinds other than pods; caching the object index between palette openings (Q6).
2. Opening an object **after** a context switch / "queue open after connect" (Q1, DECISIONS #34); breadcrumb cluster level keeping namespace / kind across clusters (Q2).
3. Describe / YAML / events for generic kinds (Zone B — CS-13a-2 Q1): non-pod hits open the table, not an inspector.
4. Ordering kinds by use frequency, remembering positions per cluster, persisting recent / pinned (CS-07, Zone A, Q7).
5. `g *` chords, `nextTab` / `prevTab` (Q10); lazy per-kind object counts (UXR-28, Q11).
6. A name level for `resources` tabs (the selected row is internal `ResourceTable` state — Q9); hiding the namespace level for cluster-scoped kinds (Q8).
7. A "open by name" item when listing is forbidden (Q5); a retry button for failed lists within one opening.
8. Any new command ID, keybinding, `when` clause, cheat-sheet entry, hint-line text, IPC command / event / type, Rust change, `bindings.ts` change, or dependency; any change to `lib/api.ts`.
9. Any argument naming a cluster, context or kubeconfig; `ns/kind/name` (3 segments) support.

## 9. Spec conflicts / open questions

**No unresolved conflicts.** The items below were deviations and open questions at planning time and are **RESOLVED — accepted by Claude; the `design.md` defaults are binding for this change** (`design.md` sections "deliberate deviations from the proposal" and "open questions", whose defaults the implementer follows). They are recorded here for traceability and do not block approval.

**Plan deviations (RESOLVED, accepted):**

| # | Deviation from `proposal.md` | Resolution (binding) | B-items |
|---|---|---|---|
| D1 | Object index source | Pods from the watch cache; other kinds = exactly one `resource_list_table` page (200, no `continue`) per (kind, scope), only while the palette is open; no cross-opening cache | B17–B32, B103 |
| D2 | UXR-10 ceiling | 9 kinds × 200 = 1 800 ≤ 2 000 per scope; ≤ 3 in flight, ≤ 1/kind, ≤ 18 lists/opening, 150 ms debounce, name change = no request, `-A` same cap + `objects:truncated` | B1, B23–B26, B59–B61, B108 |
| D3 | Secrets | Not in the common group; searched only when the kind is typed; name + namespace only, cells never read | B21, B28, B41, B107 |
| D4 | Grammar | One shared `parseGoto`; no 3-segment `ns/kind/name` (collides with gvr keys); ≥ 4 segments parsed from the right | B2, B8–B10, B12 |
| D5 | Path on another context | Only a user "Switch to context X" item; no chained open (Q1, DECISIONS #34); unknown context → inert `Unknown context` | B52, B111 |
| D6 | Breadcrumb namespace level on `resources` tabs | `workbench.showPalette {text:":ns ", gvr}` (not `switchNamespace`, which always opens the Pods tab and would lose the kind); kind level = `showPalette {text:"", namespace}`; cluster level = `switchContext {}` (opens the picker only) | B81, B90, B91 |
| D7 | Registry | Additive optional args only (`view.showResource.select`, `workbench.showPalette.{namespace,gvr}`), no new command, `agentAllowed` unchanged | B99–B102 |
| D8 | Recent | Recorded only from the palette after an ok dispatch; per window cluster; in-session only; pin = `Ctrl/Cmd+Enter` (Q3) | B65–B77, B121 |
| D9 | Kind hits vs object hits | ≤ 5 kind hits first, then ≤ 30 object hits, then status rows; `kinds:none` dropped when object search is on | B36, B37 |
| D10 | Frozen files of CS-16a / CS-13a-2 extended additively | `jump.ts` (`object`), `palette.ts`, `registry.ts` / `schema.ts`, `CommandPalette.tsx`, `ResourceTable.tsx` — old contracts and old tests unchanged | B38, B58, B97 |

**Open questions Q1–Q11 (RESOLVED — `design.md` defaults, accepted by Claude):**

| # | Question | Default (binding) | B-items |
|---|---|---|---|
| Q1 | Path of another context | Only "Switch to context X"; user pastes again after connecting | B52 |
| Q2 | Breadcrumb cluster level keeps namespace / kind | No — it opens the `:ctx ` picker; old tabs become stale (UXR-1) | B79, B91 |
| Q3 | Pin key | `Ctrl/Cmd+Enter` (no `Ctrl+Alt+*`, no global chord); the palette hint line is frozen and unchanged | B74, B75 |
| Q4 | Kind vs object ranking | Kind hits (≤ 5) before object hits | B37 |
| Q5 | Open by name when listing is forbidden (403) | No item; the user pastes `pod/nginx -n ns` | §8.7 |
| Q6 | Cache the object index between openings | No (snapshot per opening; pods from the watch cache) | B59, B61 |
| Q7 | Kind frequency / per-cluster positions | Needs persistence → CS-07 (Zone A), out of scope | §8.4 |
| Q8 | Breadcrumb of a cluster-scoped kind (`nodes`, ns `*`) | Shows `all namespaces`; no discovery lookup in the titlebar | B81 |
| Q9 | `name` level for `resources` tabs | No (selection is internal to `ResourceTable`) | §8.6 |
| Q10 | `g o` / `g w` chords, `nextTab` / `prevTab` | Still deferred (CS-16a Q4) | §8.5 |
| Q11 | Lazy per-kind object counts (UXR-28) | Not in CS-16b | §8.5 |

**Supersedes (RESOLVED, intentional):** **S1** `jump.test.ts` "object names after a kind are CS-16b" → "object names after a kind are object jumps (CS-16b)" (B-item S1); **S2** `palette.test.ts` "parser errors become one inert item" keeps its rule, input changed to `:ns a b` (B-item S2). Every other old UI test (850) must stay green unmodified.

**Gaps — not specified by the frozen contract** (not conflicts; each is untested; the implementer follows the header literally and the reviewer should be aware; none blocks approval):

1. **Flagged query without a kind while discovery is not ready.** `-n prod api` / `api -A` (kind token `null`, `bare:false`) with kinds `idle` / `loading` / `error`: `design.md`'s table says a non-pod-alias kind token ⇒ `kinds:loading` / `kinds:error`, but `objectRequests` returns pods-only (no index) for `kindToken === null`. Whether pod hits show alongside a `kinds:*` row is not specified. (Bare words are covered; a `null` kind token is not a "kind token".)
2. **Exact namespaced non-pod path with `-A`.** Namespace `"*"` is allowed by the grammar and is not `null`, so `deployment/api -A` resolves to `view.showResource {gvr:"apps/v1/deployments", namespace:"*", select:"api"}` (the table of all namespaces; the stub header says a namespaced kind only needs the namespace to be ≠ `null`). Only the item's **detail text** is unspecified: the header says `<Kind label> · <ns | "cluster">`, so it is not stated whether it reads `Deployment · *` or `Deployment · all namespaces`.
3. **`objects:none` next to `objects:capped`.** When lists were never started because the cap was reached and no hit exists, whether `objects:none` also shows is not specified ("no list pending" is ambiguous when un-started lists are reported as capped).
4. **Two labels for key `goto:ns`:** "Add -n <namespace> to open a pod" (pod) and "Add -n <namespace>" (other kinds). Both are in the stub / design; tests only assert the pod label (`pod/x -A`).
5. **`Ctrl+Enter` on an item that cannot be recorded** (`ctx:<ctx>`, pickers, an item with no `request`) toggles nothing visible: the pin key is a no-op there. The `onTogglePin` contract is "active item with a `request`" — pin of an unrecordable request (`recentEntryOf` → `null`) is a silent no-op in the App; no feedback is specified.
6. **Pin discoverability.** The palette hint line is frozen (`> commands · : jump · Esc close`, CS-16a test) and `cheatsheet.ts` is forbidden, so no UI text announces `Ctrl/Cmd+Enter`; pinned state is visible only through the `pinned · …` detail.
7. **Cluster-scoped kind breadcrumb (Q8).** A `nodes` tab shows namespace level `all namespaces`; picking a namespace dispatches `view.showResource {gvr:"v1/nodes", namespace:<ns>}` — accepted as odd-but-harmless per the default.
8. **Focus after Enter.** The test (B104) expects the grid focused after the palette closed; the palette closes first and may restore the previous focus, and an **already-open** tab is not remounted (the `token` effect must run after the restore). The ordering between the palette's focus return and `ResourceTable`'s focus is left to the implementation; it is the most likely escalation point (`design.md` notes for implementer / reviewer).
9. **Where a failed `view.showResource {select}` on a pod (B117) is shown** is not specified (the registry returns `failed`; no toast / banner is defined for palette dispatches).
10. **`cluster-scoped` entry with no namespace.** `objectRequests` is "none when the effective namespace is `null`", yet `no eu` (a cluster-scoped kind) needs no namespace; the header does not say whether a `null` namespace suppresses cluster-scoped lists. Test B21 only covers a non-null namespace.

> **Superseded (2026-11-14):** the breadcrumb separator is no longer the `▸` glyph. Per DECISIONS #36 and cs-ui-q1 (S3), it is the `chevron-right` SVG `Icon` (decorative, `aria-hidden`).
