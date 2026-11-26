# CS-53 — Design

Requirements: R-53-1 tab kind, R-53-2 sidebar parity, R-53-3 breadcrumb, R-53-4 empty state.
G1 fix round 1 (design-review.md items 1-5) adds §1a-§1d and §5; §1 is amended in place.

## 1. `helm` activity kind (R-53-1)
- `ui/src/lib/shell/activity.ts`: add `"helm"` to `ACTIVITY_KINDS`, label `"Helm"` in `KIND_LABELS`. The ui-shell kind table gets the row ("Adding a kind = edit ui-shell.md first").
- Target: `""` = release list; `release/<namespace>/<name>` = list with that release selected (inspector open). `namespace` field = scope (`"*"` = all). **The tab's `namespace` is the single source of truth for the scope** (§1c).
- `tabTitle.ts`: `kindShort "helm"`, main line = release name when target is a release, else the scope text (`all namespaces` / namespace); colour `--color-group-neutral` (tool tab).
- Identity: one Helm tab per `(clusterId, namespace)` in `main` (OQ-1). This is enforced by `findHelmTab` (§1a), **not** by `dedupeKey` (its key includes `target` and `zone`, so a tab retargeted to a release would never match a later `open`). The release selection lives in `target` and changes through `setHelmView`; it never opens a tab.
- Not a session kind, no close confirm; becomes `stale` like data tabs when the window cluster differs (#34: the tab stays pinned to its cluster; the panel never switches context).
- `App.tsx` (hot file): remove the `helmOpen` state and cover branch; `renderZone` renders `<HelmPanel>` for a `helm` activity; "Back to tabs" button deleted. Commands open/activate a helm tab (§5) instead of `setHelmOpen(true)`.
- `HelmPanel`: the banner `helm-panel-banner` stays (G1: pinned by `HelmPanel.test.tsx`; removal is a follow-up). Scope and selection become tab-owned (§1c).

### 1a. Shell mechanism (`ui/src/lib/shell/shellStore.ts`, slice 53-1)
Facts (checked in code): `dedupeKey` = `[kind, clusterId, namespace, target, zone]`; no reducer action changes an open tab's `namespace` or `target` (`setRoute` is `workloads`-only); `PREVIEW_KINDS` = overview/workloads/resources/inspector.

1. **`findHelmTab(state, clusterId, namespace): string | null`** (exported, pure): id of the first activity with `kind === "helm"`, `zone === "main"`, the given `clusterId` and `namespace`, **whatever its `target`**; else `null`.
2. **Open-or-activate (callers: Sidebar `helm.onOpen`, the Helm commands in `App.tsx`):**
   - `namespace` = the window's current namespace, `"*"` when it is all/none (same value other kinds use).
   - `id = findHelmTab(state, clusterId, namespace)`. If `id !== null` and not `newTab` → dispatch `{type:"focus", id}`. Otherwise dispatch `{type:"open", request:{kind:"helm", clusterId, namespace, target:""}, newTab}`.
   - Callers MUST NOT `open` a helm request when a matching tab exists and `newTab` is false (it would add a second tab, because the dedupe key differs). Ctrl/Cmd+click and middle-click pass `newTab: true` and always append.
3. **`setHelmView` action** `{ type: "setHelmView"; id: string; namespace: string; target: string }` (reducer case + `ShellAction` doc comment). Result is the SAME state object (no-op) when any of these holds:
   - `id` is unknown or the activity is not `kind === "helm"`;
   - `namespace` fails `isValidLayoutNamespace`;
   - `target` is neither `""` nor a valid release target: exactly three `/`-separated segments `release/<ns>/<name>`, the whole string passes `isValidLayoutTarget`, `<ns>` passes `isValidLayoutNamespace` and is not `"*"`, `<name>` is non-empty;
   - `namespace !== "*"` and the release's `<ns>` differs from `namespace` (a single-namespace scope cannot hold a foreign release; re-scoping to a narrower namespace therefore needs `target: ""` or a matching release);
   - neither `namespace` nor `target` differs from the stored values.
   Otherwise it replaces `namespace` and `target` on that activity only. It never touches focus, history, recency, zones, `pinned`, `group` or `sessionId`. Untrusted input is validated, never thrown on.
4. **`PREVIEW_KINDS` is unchanged: `helm` is NOT preview-eligible.** A click on the sidebar row is open-or-activate (item 2), so a preview tab (replace-in-place) would only conflict with the in-place retarget. Proposal wording "click = preview tab" is corrected accordingly. A helm `open` with `preview: true` is therefore a plain open and never replaces another kind's preview tab.

### 1b. Persistence
The Rust `k8x-core::layout::Kind` is a closed set; `parse_tab_raw` drops an unknown kind per tab, so a pinned Helm tab would silently vanish. Decision (no Rust, `crates/**` untouched): `snapshotContextLayout` and the legacy `snapshotLayout` in `ui/src/lib/shell/layout.ts` **skip `helm` activities explicitly** (like the right-zone pins). A pinned Helm tab lives for the session only and is not restored after a restart. Follow-up (out of scope): `Kind::Helm` in Rust, then drop the skip. `layout.ts` joins the Allowed files of slice 53-1.

### 1c. Scope and selection are tab-owned
- `HelmPanel` gets optional controlled props: `namespace` (`"*"` and `null` both mean all namespaces; `"*"` is mapped to `null` for the list call), `selected?: ReleaseRef | null`, `onSelect?(ref | null)`, `onScope?(namespace: string)`, `narrowTo?: string | null`. **Controlled mode = `onScope` and `onSelect` given**: the panel then has no local `allNs` / `selected` state. Without them it keeps today's local behaviour, so the existing `HelmPanel*.test.tsx` stay green (no Integrity-ack needed for them).
- `App.tsx` renders it with `namespace = activity.namespace` (NOT the window's `currentNamespace`), `selected` = the `release/<ns>/<name>` target parsed to `{namespace, name}` (`null` for `""`), `onSelect(ref)` → `setHelmView(id, activity.namespace, ref === null ? "" : "release/<ns>/<name>")`, `onScope(ns)` → `setHelmView(id, ns, t)` where `t = activity.target` when `ns === "*"` or the selected release's namespace equals `ns`, else `t = ""` (widening keeps a selected release; narrowing drops a foreign one instead of being refused as a silent no-op — G1 re-review), `narrowTo` = the window's current namespace or `null`.
- "Show all namespaces" (empty-state CTA, §4) and the all-namespaces checkbox (`helm-all-ns`, checked ⇔ `namespace === "*"`) call `onScope("*")`; unchecking calls `onScope(narrowTo)` and is disabled when `narrowTo` is `null`. Because the tab `namespace` changes, the tab title and the breadcrumb follow automatically (R-53-3), never stale.
- The window namespace picker does not re-scope an open Helm tab; the tab keeps its own scope until the user re-scopes it or opens Helm again for another namespace (which finds or creates the tab for that namespace, §1a).

### 1d. Closed-enum side effects (slice 53-1)
Adding `helm` also needs the `TOOL_LABELS` entry in `ui/src/lib/nav/kindMeta.ts`, the `ui-shell.md` kind rows, and a G1-sanctioned update of `activity.test.ts` (Integrity-ack I-1 in tasks.md; applied by the G2 reviewer, not by the implementer).

## 2. Sidebar row (R-53-2)
- `Sidebar.tsx`: label "Helm releases", trailing `<Icon name="chevron-right">` (aria-hidden). `helm.onOpen(opts?: { newTab?: boolean })`; Ctrl/Cmd+click and `auxclick` button 1 pass `{ newTab: true }`; click/Enter/Space unchanged (open-or-activate, §1a). Existing `Sidebar.helm.test.tsx` stays green (`nav-helm` id and `helm.onOpen` unchanged).

## 3. Breadcrumb (R-53-3)
- `breadcrumb.ts`: branch for `activity.kind === "helm"` → `namespace` crumb (`workbench.switchNamespace {}`), `kind` crumb text `Helm releases` (`workbench.showPalette {text: "", namespace}`), and for `release/<ns>/<name>` a `name` crumb (text = name, same request as the kind crumb; no new palette syntax). No request names a cluster (#34). Texts are data, rendered as text.
- Stale rule unchanged (`clusterId !== windowContext` → `[]`).

## 4. Empty state (R-53-4)
- `ReleasesTable.tsx`, available + empty: keep `data-testid="helm-empty"`; icon (existing `Icon` glyph only, #36), title `No Helm releases in <scope>`, one hint line `Only releases stored as Secrets (Helm's default driver) are listed.`; when scoped, a text CTA `Show all namespaces` calling `onAllNamespaces(true)` (empty-state CTAs keep text, #57). Total text ≤ 110 chars. Existing `ReleasesTable.test.tsx` assertions keep passing. In `HelmPanel`, `onAllNamespaces(true)` is wired to `onScope("*")` in controlled mode (§1c).

## 5. Commands (`App.tsx`, slice 53-2)
- `helm.releases.open`: open-or-activate (§1a) at the window namespace; `{ok:false, code:"unavailable"}` only when no cluster is connected (unchanged). It also closes Topology / apply-docs overlays as today.
- `helm.release.rollback` / `helm.release.uninstall` (user-only, no args): they never act on their own.
  - **No release selected** (the active main tab is not a `helm` tab, or its target is `""`): the command does nothing destructive. **Binding path (G1 re-review):** the handler opens or activates the Helm list tab (§1a item 2) and returns `{ok:false, code:"unavailable", message:"Select a release first"}`, which the palette shows as the reason. A per-command disabled state is NOT built: the `when` clause lives in `ui/src/lib/commands/helm.ts` (`"clusterConnected"`), which is outside the Allowed files, and the when-context has no release key.
  - **Release selected** (active main tab is `helm` with a `release/…` target): activate that tab and move focus into its inspector so the user clicks Rollback (History tab) / Uninstall; the typed-`delete` confirm (#40) and the safe-cluster disabling with reason (#55) are untouched.

## Security
No Zone A/B surface. Release strings stay text-only; every `target` written by `setHelmView` is validated against the layout grammar (no `?`, `#`, `..`, whitespace or control characters).
