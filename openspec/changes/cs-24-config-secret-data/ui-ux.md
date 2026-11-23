# cs-24-config-secret-data — UI/UX

Sources: `design.md` (frozen interfaces, behaviour details), `proposal.md`, `spec.md`, `docs/vi/design/ui-shell.md` §7 (state matrix), §9.4 (Secret), §10 (a11y), §23 (pod inspector sections), `docs/vi/design/ipc-contract.md` §6.3/§8, existing CS-21/CS-08 components (`ObjectBody.tsx`, `InspectorPodSpec.tsx`). Clickable mockup: `mockup.html` (same folder; fake marker values only). Behaviour IDs B1–B32 are in `feature.md`.

## 1. Placement

- **Object panel (ConfigMap / Secret):** CS-21 `ObjectInspector` -> `ObjectBody`. A new section "Data" replaces the CS-21 key-list body for these two kinds, below Metadata, above Spec/Status. Reached by selecting a row in the resources table, go-to object, or `view.showResource {gvr, select}` (ui-shell §22/CS-21). No new activity, no new route.
- **Pod detail:** CS-08 `InspectorView` (activity `inspector`). New collapsible section "Config & env" after "Pod spec" (position proposed, feature.md C5; ui-shell §23 leaves position to ui-ux). Collapsed by default; first expand triggers the fetch (B14).
- **Commands:** no new keybinding. Registry gets one descriptor `secret.reveal` (`agentAllowed:false`, no default keybinding, UI button only). Existing `view.showResource` is reused for "Open in inspector".

## 2. Mockup

Legend: `[Btn]` button, `(chip)` chip, `▓` skeleton. Components are named as in code (section 3). Interactive version: `mockup.html`.

### 2.1 ConfigMap — populated (`ConfigMapSection`)

```
┌ ObjectInspector ─ ConfigMap  app-config  · ns demo ─────── [Refresh] [Copy name] ┐
│ METADATA  ...                                                                    │
│ ┌ ConfigMapSection  (aria-label "ConfigMap data") ───────────────────────────┐ │
│ │ DATA  2 keys                                                                │ │
│ │ ┌ ConfigValueRow ────────────────────────────────────────────────────────┐ │ │
│ │ │ LOG_LEVEL                                                      [Copy]  │ │ │
│ │ │ ┌ pre (wrapped, text only) ───────────────────────────────────────────┐ │ │ │
│ │ │ │ info                                                                │ │ │ │
│ │ │ └─────────────────────────────────────────────────────────────────────┘ │ │ │
│ │ ├────────────────────────────────────────────────────────────────────────┤ │ │
│ │ │ app.properties            (truncated)                          [Copy]  │ │ │
│ │ │ │ server.port=8080                                                    │ │ │ │
│ │ │ │ server.name=demo  ... first 2 KiB ...                               │ │ │ │
│ │ │ [Expand value]   (value > 2 KiB, collapsed)                             │ │ │
│ │ └────────────────────────────────────────────────────────────────────────┘ │ │
│ │ BINARY DATA                                                                 │ │
│ │   logo.png    12,288 bytes   (binary — not shown)                          │ │
│ │ (truncated) notice row only when ConfigMapData.truncated                    │ │
│ └─────────────────────────────────────────────────────────────────────────────┘ │
│ SPEC / STATUS ...                                                               │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Secret — masked (default, `SecretSection`)

```
│ ┌ SecretSection (aria-label "Secret data") ───────────────────────────────────┐ │
│ │ DATA  6 keys   (Type: Opaque)                                               │ │
│ │ ┌ SecretKeyRow ──────────────────────────────────────────────────────────┐ │ │
│ │ │ api-token        ••••••••   20 bytes        [Reveal]   [Copy] disabled │ │ │
│ │ │ tls.crt          ••••••••   1,204 bytes     [Reveal]   [Copy] disabled │ │ │
│ │ │ blob.bin         ••••••••   512 bytes       [Reveal]   [Copy] disabled │ │ │
│ │ │ big.txt          ••••••••   70,000 bytes    [Reveal]   [Copy] disabled │ │ │
│ │ │ locked, gone     (same row shape, 8 bytes each; fail only after Reveal) │ │ │
│ │ └────────────────────────────────────────────────────────────────────────┘ │ │
│ │ Values are hidden. Reveal one key at a time; every reveal is recorded.      │ │
│ └─────────────────────────────────────────────────────────────────────────────┘ │
```
No "Reveal all" control exists (B12). Disabled `Copy` is `aria-disabled` with the hint text "Reveal the value first to copy it" referenced by `aria-describedby` (not tooltip only).

### 2.3 Secret — revealing / revealed / re-masked

```
│ api-token   Revealing…                                  [Reveal] aria-disabled    │   revealing

│ api-token   ┌─────────────────────────────┐ 20 bytes  [Hide]  [Copy]            │   revealed
│             │ K8X-FAKE-MARKER-0001        │ masks again in 30 s                  │   (text only, wrapped)
│             └─────────────────────────────┘                                      │
│ (live region, visually hidden) "api-token revealed. It will be hidden in 30 s."  │

│ api-token   ••••••••   20 bytes   [Reveal]  [Copy] disabled                      │   re-masked
│ (live region) "api-token hidden."                                               │   (Hide / 30 s / unmount / object switch / Refresh / stale / collapse / tab change)

│ api-token   ••••••••   20 bytes  [Reveal] [Copy] disabled   Copied               │   after Copy: status text "Copied" or "Copy failed"
```

### 2.4 Secret — binary, too large, row errors

```
│ blob.bin    binary, 512 bytes        [Reveal] [Copy] disabled                    │   after Reveal (B8)
│ big.txt     too large, 70,000 bytes  [Reveal] [Copy] disabled                    │   after Reveal (B9)
│ api-token   No permission to read Secret                  [Reveal]               │   reveal 403 (B13)
│ api-token   Not found                                     [Reveal]               │   key/object removed
│ api-token   Could not reveal this key.                    [Reveal]               │   invalid / transport (ruling 6)
│ api-token   Too many reveals — wait a minute and try again [Reveal]              │   throttled, 30/min/window (proposed copy)
```
Static labels (`binary`, `too large`) carry an icon + text status; no value; Copy stays disabled.

### 2.5 Object panel states (`ConfigMapSection` / `SecretSection` frame)

```
loading (aria-busy)          empty                               section error (read command Err)
│ DATA                  │    │ DATA  0 keys                 │    │ DATA                                  │
│ ▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓▓   │    │ No data keys in this         │    │ Could not load data — <kind-hint>.   │
│ ▓▓▓▓    ▓▓▓▓▓▓▓▓      │    │ ConfigMap.                   │    │ [Retry]                               │
│ ▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓    │    │ (Secret: "…in this Secret.") │    │ (rest of the panel stays usable)      │

forbidden (panel level, k8s 403)    notFound (panel level, k8s 404)    stale (disconnected / pinned ctx != window ctx)
│ DATA                          │   │ DATA                          │   │ DATA   stale — updated 2m ago  (dimmed)  │
│ No permission to read <Kind>  │   │ <Kind> not found              │   │ Revealed values are masked immediately.   │
```
Panel-level mapping (`design.md` "Error mapping"): `IpcError.kind:"k8s"` with `code:403` -> "No permission to read <Kind>"; `code:404` -> "<Kind> not found". `kind:"notFound"` (cluster not connected) is connection-level and stays a banner, never this state.
Skeleton rows match the `ConfigValueRow` / `SecretKeyRow` shape (key bar + value bar); shown from the first frame of the request (as CS-21 `object-body-loading`); no centered spinner.

### 2.6 Pod detail — "Config & env" (`InspectorPodConfig`)

Collapsed (nothing fetched):
```
│ POD SPEC ...                                                                    │
│ [▸ Config & env]   <button aria-expanded="false" aria-controls="…">             │
```
Expanded, populated:
```
│ [▾ Config & env]   <button aria-expanded="true">          [Refresh]              │
│ ┌ Environment (EnvRefRow) ───────────────────────────────────────────────────┐ │
│ │ container web                                                              │ │
│ │  LOG_LEVEL   <- ConfigMap app-config / LOG_LEVEL     info                  │ │
│ │  DB_PASSWORD <- Secret db-creds / password           ••••••••  20 bytes    │ │
│ │                                                       [Reveal] [Copy] dis. │ │
│ │  APP_CONFIG  <- ConfigMap app-config / app.properties server.port=8080…    │ │
│ │                                                       (truncated)          │ │
│ │  API_URL     <- ConfigMap missing-cm / url           Not found             │ │
│ │  TOKEN       <- Secret locked / token                No permission to      │ │
│ │                                                       read Secret          │ │
│ └────────────────────────────────────────────────────────────────────────────┘ │
│ ┌ envFrom (EnvFromRow) ──────────────────────────────────────────────────────┐ │
│ │ web · ConfigMap app-config · prefix "APP_" · (optional)  [Open in inspector]│ │
│ │   keys: LOG_LEVEL, app.properties                                           │ │
│ │ web · Secret db-creds · prefix "—"   [Open in inspector]                   │ │
│ │   keys: password, username          (names only, no values)                │ │
│ └────────────────────────────────────────────────────────────────────────────┘ │
│ ┌ Volumes (VolumeConfigRow) ─────────────────────────────────────────────────┐ │
│ │ cfg · ConfigMap app-config   [Open in inspector]   keys: LOG_LEVEL, …      │ │
│ │ certs · Secret tls-cert · (optional)  Not found                            │ │
│ └────────────────────────────────────────────────────────────────────────────┘ │
│ (truncated) "Some references were not resolved — limits reached."  (B20)       │
```
Other pod-section states:
```
loading (first expand)       empty                                        section error
│ ▾ Config & env        │    │ ▾ Config & env                       │    │ ▾ Config & env                      │
│ ▓▓▓▓ ▓▓▓▓▓▓  ▓▓▓▓▓▓   │    │ This pod references no ConfigMaps or │    │ Could not load config references.   │
│ ▓▓▓▓ ▓▓▓▓▓▓▓▓ ▓▓▓▓    │    │ Secrets.                             │    │ [Retry]   (Pod spec, Events intact) │
```
Reload (Refresh) keeps previous rows visible and dimmed while loading, then re-masks every value (B15). Collapsing the section re-masks every value and leaves no value in the DOM (B29); the cached masked refs are reused on re-expand. A `secretKeyRef` row reveals via target `ResourceRef{group:"", version:"v1", resource:"secrets", namespace: <pod namespace>, name: EnvRef.object}` (B17).

## 3. Components

| Component (file, proposed) | Props / data source | Responsibility |
|---|---|---|
| `ConfigMapSection` (`ui/src/components/inspector/object/ConfigMapSection.tsx`) | `resource_configmap_data` (`ConfigMapData`) via `ui/src/lib/api.ts` | Key/value rows, binary rows, truncated notice, §2.5 states |
| `SecretSection` (`.../object/SecretSection.tsx`) | `resource_secret_keys` (`SecretKeys`); `useSecretReveal(target)` | Masked key rows, type chip, Reveal/Hide/Copy wiring, §2.5 states |
| `SecretKeyRow` (same file or `ui/src/components/inspector/object/SecretKeyRow.tsx`) | `SecretKeyInfo` + `RevealState` | One key: mask, size, button states, live-region text |
| `ConfigValueRow` (new, shared by object panel and pod env) | `{key, value, truncated}` | Wrapped `<pre>` text, 2 KiB expand, `truncated` badge, per-value Copy (approved, B30) |
| `ObjectBody` (existing) | kind switch | Only ConfigMap/Secret cases changed (tasks.md 24-2) |
| `InspectorPodConfig` (`ui/src/components/inspector/InspectorPodConfig.tsx`, name proposed — feature.md C5) | `resource_pod_config_refs` (`PodConfigRefs`), lazy on expand; `useSecretReveal` per Secret object | Collapsible section; Environment / envFrom / Volumes groups; row-level `Forbidden`/`NotFound`; Refresh; link via `view.showResource` |
| `useSecretReveal` (`ui/src/lib/configData/`) | `secret_reveal(clusterId, ref, key)` | Frozen shape in `design.md`: state per key, `reveal`/`mask`/`maskAll`, generation per key, re-mask on unmount, target change, stale/disconnect, Refresh, collapse, tab change, 30 000 ms; drops responses of older generations |
| `ui/src/lib/api.ts` wrappers (+ `isMockMode()` branches) | the four frozen commands | Typed calls; mock returns fake marker values only |

No other IPC command or field is used.

## 4. States

Wireframes: section 2. Per area:

- **loading:** skeleton rows from the first frame (shape = row), `aria-busy="true"`, no spinner-only view. No delay threshold is specified; shown immediately like CS-21 (U1). A reveal in flight shows "Revealing…" in that row only.
- **empty:** ConfigMap/Secret "No data keys in this ConfigMap." / "…Secret."; pod "This pod references no ConfigMaps or Secrets." No call to action beyond Refresh (editing is out of scope; U5).
- **populated:**
  - ConfigMap: keys in the order returned by the backend (no sort specified — U2). Value in wrapped mono `<pre>`; >2 KiB collapsed with "Expand value" (B5); `truncated` badge when the 64 KiB cap hit; binary rows show key + size.
  - Secret: key, `••••••••`, byte size (thousands separators, right-aligned size column, tabular numbers), type chip. The mask has a fixed width so it does not leak the value length; size comes from `byteLen`.
  - Pod: grouped by container for env; refs shown as `<ENV> <- <Kind> <object> / <key>`.
- **error per `IpcError.kind` (section level):** text from `ui-shell.md` §7 (`auth`, `config`, `k8s`, `notFound`, `invalid`) with `Retry`; this is the existing shell template, not new copy. Row level: `No permission to read <kind>`, `Not found` (`optional` ref: "optional, not found"), `Too many reveals — wait a minute and try again` (throttled), `Could not reveal this key.` (invalid, transport).
- **disconnected / context switched / permission denied:** §7 `disconnected|reconnecting|stale`: data kept dimmed with stale label; all revealed values re-mask at once and in-flight reveal responses are dropped (a connection change is treated as a target change; U3 accepted). Panel-level k8s 403 / 404 on the object itself: "No permission to read <Kind>" / "<Kind> not found" in the section; the rest of the panel renders.
- **long data:** ConfigMap list capped by backend at 256 entries (B4), values at 64 KiB; no virtualization specified and none proposed — expected row counts are small; the section scrolls with the panel (U4). Pod refs capped 128/64/64, 16 objects (B20).

## 5. Interaction

- **Mouse:** `Reveal`/`Hide` toggle one key; `Copy` after reveal; `Expand value`; "Open in inspector" link; `Refresh`; section header toggles collapse.
- **Keyboard (all actions reachable):** Tab order = row order, within a row: Reveal/Hide -> Copy. Buttons are real `<button>`; Enter/Space activate. Section header is a real `<button aria-expanded aria-controls>` (not `<details>`). Reveal and Hide are one persistent DOM node whose label toggles, so focus stays on it; where a re-render replaces the node, focus is restored to the same key's button. After auto re-mask, focus is not moved (the label returns to `Reveal`). No default keybinding for reveal; `secret.reveal` is a registry descriptor only: not bound, `agentAllowed:false`.
- **Focus order / selection:** no selection model; rows are not selectable objects. Cluster text (keys, ConfigMap values, revealed values) is selectable/copyable (`user-select` stays default).
- **Context menu:** none added.
- **Re-mask events and stale responses:** every revealed value re-masks on unmount, object/target switch, stale/disconnect, Refresh, section collapse, the 30 s timer and tab change. `useSecretReveal` keeps a generation per key; each mask event bumps it. `reveal(key)` captures the generation before the call; a response that resolves under an older generation is dropped (no state update, nothing rendered, row stays masked). Planned hook tests: resolve a deferred reveal after each mask event and assert no value in state or DOM.
- **Button states** (checklist 5): `Reveal` default / hover / focus-visible / active; `aria-disabled="true"` (not `disabled`, so focus is kept; activation ignored) while `revealing`. `Hide` same. `Copy` is `aria-disabled` when not revealed, with hint text "Reveal the value first to copy it" referenced by `aria-describedby`; also for `binary`/`tooLarge`, hint "No text value to copy". `Refresh` is `aria-disabled` while loading, hint "Loading…". A `title` tooltip may repeat the reason but is never the only carrier. ConfigMap `Copy` is always enabled.

## 6. Accessibility

- Sections are `<section aria-label="ConfigMap data|Secret data|Config & env">` (pattern: `InspectorPodSpec`).
- Each row's buttons carry the key in their name: "Reveal api-token", "Hide api-token", "Copy api-token". The masked value is a bullet span with `aria-hidden="true"` followed by visually-hidden text "hidden, 20 bytes" (no `aria-label` on a span; the bullets are not read as characters).
- ONE persistent visually hidden `role="status"` (`aria-live="polite"`) live region is mounted at inspector level, outside the rows, so it outlives row unmount and re-mask. To re-announce an identical message (for example "Copied" twice) the hook clears the region first and sets the text on the next tick. It announces: "api-token revealed. It will be hidden in 30 seconds.", "api-token hidden.", "Copied", "Copy failed", and row errors. The revealed value itself is never put in the live region.
- Status is never color only: `binary`, `too large`, `truncated`, `optional`, errors use icon (inline SVG component, `aria-hidden`) + text.
- Focus-visible ring from tokens; contrast per tokens in k8x-dark and k8x-light (verified by EVD screenshots, checklist 12).
- `prefers-reduced-motion`: mask/reveal swaps are instant; no motion is required to perceive a state change. Any transition used is 150–250 ms and not blanket-disabled.
- Collapsible "Config & env": header is `<button aria-expanded aria-controls>` controlling the section body (not `<details>`).

## 7. Untrusted content rendering

- ConfigMap values, keys, object names, ConfigMap/Secret key names: React text nodes only. No `dangerouslySetInnerHTML`, no markdown, no auto-links, no remote images (ui-shell §9.1–2). ConfigMap values are already sanitized by the backend (control/bidi characters); the UI does not rely on that for HTML safety.
- Wrapped `<pre>` uses `white-space: pre-wrap; overflow-wrap: anywhere` and `min-width: 0` so unbroken 100+ char strings cannot widen the panel.
- Secret values: masked everywhere by default. Tooltips, `title`, `aria-label`, DOM `data-*`, route, history, logs, `console`, mock fixtures never contain the value. The value exists only in `useSecretReveal` state while `revealed` and in the clipboard after an explicit Copy. A hidden row must not keep the old value in the DOM.
- Pod env rows: env names, object names and keys are cluster text rendered as text, truncated with ellipsis, full text in tooltip and selectable.
- Error strings are static; server messages are never rendered.

## 8. Test & evidence mapping

Test names are placeholders for kickoff (no tests committed yet, feature.md C1); runner `pnpm -C ui vitest run configData`.

| State / behaviour | Planned vitest (proposed name) | Evidence |
|---|---|---|
| ConfigMap rows, truncated badge, binary rows, 2 KiB expand (B1–B5) | `configData.ConfigMapSection.*` | EVD-cs-24-1 (light + dark) |
| Secret masked, no value in DOM (B6, B12) | `configData.SecretSection.masked` | EVD-cs-24-1 |
| Reveal / Hide / Copy enable rules (B7, B11) | `configData.useSecretReveal.reveal`, `.copy` | EVD-cs-24-1 |
| Re-mask on unmount, target change, 30 000 ms with fake timers (B10); Refresh/stale/disconnect (B28); stale reveal response dropped | `configData.useSecretReveal.remask*`, `.staleResponse` | EVD-cs-24-1 |
| binary / too large (B8, B9) | `configData.SecretKeyRow.binary`, `.tooLarge` | EVD-cs-24-1 |
| 403 / not found rows (B13, B19) | `configData.errors.*` | EVD-cs-24-1 (403 + not-found screenshots) |
| Pod lazy fetch: 0 calls before expand (B14), cache + refresh (B15) | `configData.InspectorPodConfig.lazy` | EVD-cs-24-2 |
| env ConfigMap value / Secret masked + reveal (B16, B17) | `configData.InspectorPodConfig.env` | EVD-cs-24-2 |
| envFrom/volumes + link (B18) | `configData.InspectorPodConfig.refs` | EVD-cs-24-2 |
| Section error with Retry; pod inspector intact (B21) | `configData.InspectorPodConfig.error` | EVD-cs-24-2 |
| axe + keyboard-only pass (checklist 15) | `configData.a11y` | EVD-cs-24-1/2 |
| Kiri end-to-end (B27) | n/a (Rust e2e) | EVD-cs-24-3 (log) |

Per DECISIONS #32 manual GUI evidence is deferred until the first demo; screenshots in both themes are still planned.

## 9. Out of scope / open questions

Out of scope: see `feature.md` §8 (reveal-all, editing, MCP/LLM exposure, export, persisted reveal state, clipboard auto-clear, new keybindings).

**Self-check against `docs/agent/ui-quality-checklist.md` `[doc]` items**

1. Long strings: ConfigMap values wrapped + 2 KiB expand; names ellipsis + tooltip + selectable. Secret values stay masked in tooltip/Inspector/copy; copy only after audited reveal. ConfigMap per-value Copy is approved (ruling 15; ConfigMap values are not secret).
2. Accent only for primary action/selection/focus/state: `Reveal` is a neutral secondary button, not accent. OK.
3. Reuses shell patterns (`<h3>` section titles, chips as in `ObjectBody`, collapsible like pod spec). New styles: the mask span and the hint "masks again in 30 s" — justified: they convey the auto re-mask; no new button style.
4. No modal; inline only; no popover/dialog introduced. OK.
5. Button states listed in §5 incl. disabled reasons (D6). OK.
6. Skeleton matches row shape. **Deviation:** empty states offer only Refresh as next action (U5).
7. Motion: instant swap, none required. OK.
8. Type scale: token scale only; mono for keys, values, byte counts; size column right-aligned, tabular. OK.
9. Cluster text selectable; masked values stay masked when copied (Copy disabled until audited reveal). OK.
10. Errors: "No permission to read <kind>" and "Not found" are fixed by spec and give no why/next step. **Deviation** (U6). Section errors use ui-shell §7 templates. No login/redirect.
11. Icons: inline SVG components, `aria-hidden`, with text; no glyph icons. The `••••` mask is text content, not an icon. OK.

**Open questions**

- U1 Skeleton delay threshold (ms) is not specified anywhere; proposed: immediate.
- U2 ConfigMap key ordering is unspecified (backend order assumed).
- U3 (CLOSED, accepted 2026-11-17) Re-mask on Refresh, stale and disconnect; `design.md` list updated (feature B28).
- U4 No virtualization/pagination; bounded by backend caps (256 entries, 64 KiB, 4 MiB).
- U5 Empty-state call to action is only Refresh (checklist 6 wants a named next action).
- U6 Fixed row error strings lack a next step (checklist 10).
- U7 (CLOSED) Reveal error wording/kinds (feature.md C3, section 6 strings). Reveal on binary-flagged keys (feature.md C2) follows the spec scenario.
- C6 (30 s timer scope) and C7 (`optional` + NotFound) accepted as assumed (ruling 16).
- U8 The per-key countdown hint ("masks again in 30 s") is proposed copy, not in `design.md`.
- U9 Pod section file name/position (feature.md C5).
