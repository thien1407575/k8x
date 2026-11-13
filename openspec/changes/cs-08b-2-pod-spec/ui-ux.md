# cs-08b-2-pod-spec — UI/UX

Follows `docs/vi/design/ui-shell.md` (§5.2, §7, §9, §16, §23) and `docs/vi/design/ipc-contract.md` (§24). Frozen testids/labels/copy come from `openspec/changes/cs-08b-2-pod-spec/design.md` §InspectorPodSpec / §InspectorView and the stub headers (`ui/src/components/inspector/InspectorPodSpec.tsx`, `ui/src/lib/inspect/podSpec.ts`); this document only decides what is **not** pinned (design.md gate line): section position (Q6), sub-group labels, spacing, copy-name presentation. No IPC command or payload field is invented.

## 1. Placement

- Activity `inspector` (`target = "pod/<name>"`), zone **right** (ui-shell.md §2.2, §5.2, §16.3). Click paths (all existing): pods row `Enter`/`d` (§16.2); `Ctrl/Cmd+P` object hit → `Enter` (§22.1); pasted `pod/<name>` (§22.3). No new registry command, no new keybinding, no `shellStore`/`App.tsx` change (ui-shell.md §23; design.md §InspectorView).
- **Section position — Q6 decision (design.md delegates to ui-ux; ui-shell.md §23.1):** render `<InspectorPodSpec>` inside the describe content, **after the Containers block and before Conditions** (the design.md Q6 proposal). Rationale:
  - keeps "what the container runs" (CS-08a container cards: state, restarts, resources, env) adjacent to "how it is wired" (mounts, probes) — the two answers an operator alternates between when debugging CrashLoop/NotReady;
  - scheduling (tolerations/nodeSelector/affinity) then leads into the diagnostic tail (Conditions → Labels → Annotations → Events), matching the Pending-debugging reading order;
  - the spike's alternative (before Containers) was discarded (design.md §Sự thật 8); no test pins position, and the spike proved no old test breaks with a fourth section.
- **Copy name (UXR-16):** in the describe content header (the row with pod name + Refresh, design.md §InspectorView), as a real `<button data-testid="inspector-copy-name">Copy name</button>` grouped with Refresh on the right; the status `inspector-copy-status` (`role="status"`) renders inline next to the button, only after the first click (designer proposal — placement not pinned by tests; text `Copied`/`Copy failed` is frozen). The header (hence the button) exists only when describe content is shown — not in skeleton/error states (header lives in the content branch, `InspectorView.tsx`).
- **Sub-groups (designer proposal, unpinned):** muted text labels `Volumes`, `Tolerations`, `Node-Selectors` (kubectl vocabulary, same pattern as the `Env`/`Ports` labels in CS-08a container cards) — **not** headings: the section has exactly ONE heading `Pod spec` (frozen, `InspectorPodSpec.tsx` header; U3 "section root, single heading"). Container blocks show the container name (+ ` (init)`/` (ephemeral)`) as a plain label line. Order inside the section: Volumes → containers (wire order) → Tolerations → Node-Selectors → Affinity → truncated note (design.md §InspectorPodSpec table order; ui-shell.md §23.2).
- Spacing: section separated like the other describe blocks (`gap-3` content column, `text-xs`); lists are plain `<ul>` rows, mono where names/paths appear (consistent with CS-08a env lists). Tokens only, no hex (tasks.md §Allowed files `index.css`).

## 2. Mockup

ASCII wireframes for every state. Values = the committed mock fixture `ui/src/lib/inspect/podSpec.fixtures.ts` (pod `checkout-api-7d9f8b6c4-x2k9p`). Line wraps inside a row are visual only — each row is one text node/line in the DOM. Region labels name the component/testid used in code.

### M1 — populated (main state)

```
┌ inspector-view · role=region · aria-label="Inspector · pod/checkout-api-7d9f8b6c4-x2k9p" ┐
│ CONTENT HEADER (InspectorView)                                                          │
│   checkout-api-7d9f8b6c4-x2k9p                 [inspector-copy-name] [inspector-refresh]│
│   checkout                                     "Copy name"           "⟳ Refresh"        │
│   inspector-fetched: "Fetched 14:02:11 · source: kube API"                              │
│ SUMMARY GRID (CS-08a, unchanged): Status · QoS · Node · Pod IP · Controlled by · …      │
│ InspectorUsage (CS-17, unchanged)                                                       │
│ CONTAINERS (CS-08a cards, unchanged): [api] [migrate (init)]                            │
│ ┌ inspector-podspec · <section aria-label="Pod spec"> ────────────────────────────────┐ │
│ │ Pod spec                                        ← the ONE heading                   │ │
│ │ Volumes                                         ← muted label (not a heading)       │ │
│ │  inspector-volumes <ul>                                                             │ │
│ │   • config: configmap checkout-config                          (inspector-volume-0) │ │
│ │   • api-tls: secret checkout-api-tls                           (inspector-volume-1) │ │
│ │   • kube-api-access-7xk2p: projected: service account token    (inspector-volume-2) │ │
│ │     (expires 3607s), configmap kube-root-ca.crt, downward API                       │ │
│ │   • data: pvc checkout-data                                    (inspector-volume-3) │ │
│ │   • ⚠ host-logs: hostPath /var/log (DirectoryOrCreate)         (inspector-volume-4) │ │
│ │     └ ⚠ aria-hidden + warn tone token — text carries the warning (D3)               │ │
│ │   • scratch: emptyDir medium=Memory limit=256Mi                (inspector-volume-5) │ │
│ │ api                                             ← inspector-podspec-container-api   │ │
│ │   inspector-mounts-api <ul>                                                         │ │
│ │    • /etc/checkout from config (ro)                                                 │ │
│ │    • /etc/tls from api-tls (ro)                                                     │ │
│ │    • /var/run/secrets/kubernetes.io/serviceaccount from kube-api-access-7xk2p (ro)  │ │
│ │    • /data from data (rw, subPath checkout)                                         │ │
│ │    • /host/log from host-logs (ro)                                                  │ │
│ │   Liveness: http-get http://:8080/healthz (headers: X-Probe) delay=10s timeout=1s   │ │
│ │     period=10s #success=1 #failure=3              ← inspector-probe-api-liveness    │ │
│ │   Readiness: http-get http://:http/ready delay=0s timeout=1s period=5s #success=1   │ │
│ │     #failure=3                                    ← inspector-probe-api-readiness   │ │
│ │   Startup: exec (sh) delay=0s timeout=1s period=5s #success=1 #failure=30           │ │
│ │                                                   ← inspector-probe-api-startup     │ │
│ │ migrate (init)                                  ← inspector-podspec-container-migrate│ │
│ │   inspector-mounts-migrate <ul>                                                     │ │
│ │    • /etc/checkout from config (ro)                                                 │ │
│ │    • /tmp from scratch (rw)                                                         │ │
│ │ Tolerations                                     ← muted label                       │ │
│ │  inspector-tolerations <ul>                                                         │ │
│ │   • node.kubernetes.io/not-ready:NoExecute op=Exists for 300s                       │ │
│ │   • node.kubernetes.io/unreachable:NoExecute op=Exists for 300s                     │ │
│ │   • dedicated=checkout:NoSchedule                                                   │ │
│ │ Node-Selectors                                  ← muted label                       │ │
│ │  inspector-node-selector <ul>                                                       │ │
│ │   • kubernetes.io/os=linux                                                          │ │
│ │   • topology.kubernetes.io/zone=eu-1b                                               │ │
│ │ Affinity: node affinity: 1 required, 0 preferred · pod anti-affinity: 0 required,   │ │
│ │   1 preferred                                     ← inspector-affinity              │ │
│ └──────────────────────────────────────────────────────────────────────────────────────┘ │
│ Conditions · Labels · Annotations (CS-08a, unchanged)                                   │
│ InspectorEvents (CS-08b-1, unchanged)                                                   │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### M2 — first load pending (describe already shown)

```
│ … header / summary / Usage / Containers (as M1) …                                       │
│ ┌ inspector-podspec ─────────────────────────────────────────────┐                      │
│ │ Pod spec                                                       │                      │
│ │ Loading pod spec…            ← inspector-podspec-loading       │                      │
│ └────────────────────────────────────────────────────────────────┘                      │
│ … Conditions / Labels / Annotations / Events …                                          │
```

### M3 — section error (describe stays visible) + Retry

```
│ … describe content fully visible (status, containers, …) — inspector-error NOT shown … │
│ ┌ inspector-podspec ─────────────────────────────────────────────────────┐              │
│ │ Pod spec                                                               │              │
│ │ ┌ inspector-podspec-error · role="alert" ────────────────────────────┐ │              │
│ │ │ ⚠ Forbidden — check RBAC: your user needs `get` on `pods` in       │ │              │
│ │ │   namespace `checkout` — verify with `kubectl auth can-i get pods` │ │              │
│ │ │   or ask the cluster admin                        [inspector-podspec-retry] │       │
│ │ │                                                    "Retry"         │ │              │
│ │ └────────────────────────────────────────────────────────────────────┘ │              │
│ └────────────────────────────────────────────────────────────────────────┘              │
```

### M4 — empty payload

```
│ ┌ inspector-podspec ─────────────────────────────────────────────┐                      │
│ │ Pod spec                                                       │                      │
│ │ No volumes, probes or scheduling constraints.                  │                      │
│ │                       ← inspector-podspec-empty; no lists      │                      │
│ └────────────────────────────────────────────────────────────────┘                      │
```

### M5 — truncated payload (note appended after the lists of M1)

```
│ │ … volumes / containers / tolerations / node-selector / affinity (capped) …           │
│ │ Pod spec truncated — some entries were cut to fit the inspector bounds.              │
│ │                       ← inspector-podspec-truncated (warn tone)                      │
```

### M6 — Refresh in flight (reload, content kept)

```
│   checkout-api-7d9f8b6c4-x2k9p                 [inspector-copy-name] [inspector-refresh]│
│                                                "Copy name"           "⟳ Refreshing…"   │
│                                                                      (disabled)        │
│ ┌ inspector-podspec ─────────────────────────────────────────────┐                      │
│ │ Pod spec                                                       │                      │
│ │ … previous content stays visible, unchanged (no loading line) …│                      │
│ └────────────────────────────────────────────────────────────────┘                      │
```

### M7 — copy-name feedback (after first click; header detail)

```
│   checkout-api-7d9f8b6c4-x2k9p        [inspector-copy-name] [inspector-copy-status] [inspector-refresh]
│                                       "Copy name"           "Copied" (role=status)  "⟳ Refresh"
│   …or, when the clipboard write rejects:                    "Copy failed"
│   Before the first click: inspector-copy-status does not exist.
```

### M8 — describe pending / describe error / unsupported target (no Pod spec, no Copy name)

```
│ inspector-view                                                                          │
│   inspector-skeleton (CS-08a static bars)          ← describe first load pending        │
│   — or —                                                                                │
│   inspector-error · role=alert + inspector-retry   ← describe failed / "Unsupported     │
│                                                      inspector target"                  │
│   No inspector-podspec section, no pod-spec IPC call, no inspector-copy-name (B1).      │
```

### M9 — stale (window context switched; inherited, unchanged)

```
│ Tab marked stale per ui-shell.md §3/§7 (data kind pinned to its cluster).               │
│ Content frozen as last loaded; no describe/pod-spec re-call while stale (§16.3).        │
```

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `InspectorView.tsx` (existing, additive) | `activity`; new optional `loadPodSpec?: LoadPodSpec` (default `describePodSpec`), `copyName?: CopyName` (default `copyText` from `lib/clipboard`) | renders `<InspectorPodSpec … reloadToken={loadTick}>` inside describe content at the §1 position; header `inspector-copy-name` button + `inspector-copy-status`; Refresh reloads all four loads; all CS-08a/08b-1/17 testids/behaviour unchanged |
| `InspectorPodSpec.tsx` (new) | `{ clusterId, namespace, pod, loadPodSpec, reloadToken }`; IPC `resource_describe_pod_spec` via the loader | section lifecycle (= `InspectorEvents`: one load on mount after describe, reload on token, in-flight cap, StrictMode-safe); renders M1–M5 states; text nodes only |
| `lib/inspect/podSpec.ts` (new, pure) | `PodSpecDescribe` fields | frozen wording helpers: `volumeSourceText`, `projectedSourceText`, `isHostPathVolume`, `mountText`, `probeHandlerText`, `probeText`, `tolerationText`, `nodeSelectorText`, `affinityText`, `hasPodSpecDetails`; every cluster string through `displayText` |
| `lib/api.ts` (existing, last block) | Tauri `commands.resourceDescribePodSpec`; mock `MOCK_POD_SPEC`/`EMPTY_POD_SPEC` | `describePodSpec(clusterId, namespace, pod)`; `IpcError` rejects unchanged; no network in mock mode |
| `lib/clipboard.ts` (existing, **unchanged**) | web `navigator.clipboard` | `copyText` — resolves/rejects, never logs text (design.md §Sự thật 7) |
| `lib/bindings.ts` (regen only) | tauri-specta | `PodSpecDescribe` + variant types; no manual edits, no drift (tasks.md step 4) |

## 4. States

- **loading:** `Loading pod spec…` (`inspector-podspec-loading`) shown immediately while the FIRST load is pending — no skeleton, no minimum-display delay (lifecycle = `InspectorEvents`, frozen contract). Reloads keep the previous content; no loading line then (M2/M6). → U3 "shows a loading line until the first load resolves"; U4 ×2 modes.
- **empty:** exact text `No volumes, probes or scheduling constraints.` (`inspector-podspec-empty`), no lists rendered; no call to action (read-only snapshot) (M4). → U3 "empty spec shows the empty line (and no lists)".
- **populated:** wire order everywhere (volumes as sent; containers main → init → ephemeral; tolerations spec order; nodeSelector sorted by key from Rust). No client-side sorting/filtering. kubectl wording per `podSpec.ts` contract (M1). Numbers printed as-is (`delay=10s`, `expires 3607s`); absent optional parts omitted; `displayText` renders `—` for null/empty. Each sub-list renders only when non-empty; affinity line only when `affinity !== null`; container block only when it has mounts or a probe. → U3 content tests; U1.
- **error per IpcError kind** (section frame `inspector-podspec-error`, `role="alert"`, text = `errorText`, plus `inspector-podspec-retry` "Retry" reloading only the pod spec; describe stays visible — M3):
  - `k8s` → `reason — hint` (e.g. `Forbidden — check RBAC: …`, `NotFound — verify the name and namespace …`, `timeout — …`, `response too large — …`, `invalid pod response — …`; reasons/hints static, from Rust — feature.md §6).
  - `invalid` / `notFound` / `auth` / other → `message` verbatim (already static boundary text).
  - → U3 "an error shows reason — hint with its own Retry; the describe stays visible".
- **disconnected / context switched:** cluster not connected → `notFound` error frame as above (no auto-connect, design.md §inspect.rs). Window context switch → tab `stale`, frozen content, no re-call (ui-shell.md §3/§7/§16.3) — inherited behaviour, nothing new (M9). Permission denied = the `k8s` Forbidden case.
- **long data:** no virtualization — lists are bounded by the frozen caps (volumes 128, containers 64 shared, mounts 64/container, projected sources 16, headers 16, tolerations 64, nodeSelector 32 smallest keys, affinity counts 64/group; strings: names 253 B, paths 512 B, tokens 64 B + truncation marker). Any dropped entry sets `truncated` → the M5 note. Worst-case DOM stays in the low thousands of rows; caps are the mitigation (design.md §Frozen interfaces; R2 memory tests).

## 5. Interaction

- Mouse: click `Copy name` (copy + status), `Retry` (section reload), `⟳ Refresh` (reload all). All three are real `<button type="button">` elements (tasks.md §Constraints; U3 asserts `tagName === "BUTTON"` for copy-name).
- Keyboard: every action reachable by Tab + Enter/Space (native buttons). No new keybindings or command IDs in this change (design.md gate; ui-shell.md §23). Existing keys unchanged: `d` focuses the inspector region (ui-shell.md §16.2); `r` refreshes the pods table only — it never reloads the inspector (ui-shell.md §16.1/§20.3); `Enter` on a pods row opens the inspector. Inspector reload is button-only: `loadTick` is internal to `InspectorView`, bumped by its Refresh button (Retry reloads the section only).
- Focus order: content header buttons (`Copy name`, then `Refresh`) → section `Retry` when present → remaining content, in DOM order. The section adds no focusable elements besides Retry; lists are plain text (no row selection model, no context menu — read-only snapshot).
- Copy feedback is non-blocking: `Copied`/`Copy failed` appears in `role="status"` next to the button; a failed write never throws and never disturbs the describe (U3 copy tests). Status persists until the next click (no auto-hide pinned; designer proposal: keep it simple, replace on each click).
- Refresh while a pod-spec load is pending coalesces into one follow-up (≤ 1 in-flight; U4); the shared Refresh button is disabled while the describe load is in flight (CS-08a, unchanged).

## 6. Accessibility

- Section: `<section aria-label="Pod spec">` with exactly one heading `Pod spec` (frozen; U3). Sub-group labels are plain text, not headings (§1).
- Error frame `role="alert"`; copy status `role="status"` (frozen) — screen readers announce failure/success without focus steal.
- hostPath warning: `⚠` is `aria-hidden` and the text `hostPath …` + warn tone carries the meaning — never colour alone (D3; ui-shell.md §10; U3 hostPath test). Same pattern as the CS-08a `OOMKilled` badge.
- Truncated note uses warn tone + full sentence (not colour alone).
- Focus visible: buttons inherit the shell `focus-visible` ring pattern (`InspectorView.tsx` root/buttons); contrast via theme tokens only (light + dark), no hex (tasks.md §Allowed files; ui-shell.md §8).
- Loading line is plain text (no spinner-only state); reduced-motion safe (no animation added).

## 7. Untrusted content rendering

- Every cluster string is sanitized twice: Rust (`sanitize_text`; hosts `sanitize_event_text` with userinfo masking) then UI `displayText` inside the `podSpec.ts` helpers; rendered as React text nodes only — no `dangerouslySetInnerHTML` (ESLint-enforced; tasks.md §FORBIDDEN). Markup (`<img …>`, `<marquee>`) shows as literal text; control/bidi/zero-width characters are neutralised (U1 "sanitizes cluster strings again…", U3 "renders untrusted strings as sanitized text only").
- Secret material never reaches the UI: names/types only for volume references; exec = allow-listed `argv[0]` basename only; httpGet header names only; paths cut at `?`/`#`; no audience/items/volumeAttributes/options (design.md §Threat model — binding; feature.md B20).
- Byte caps + visible truncation marker on every string; list caps + the `truncated` note (§4 long data).
- Clipboard receives the route-validated pod name from `activity.target` (`podOfInspectorTarget`), never the cluster-provided `data.name` (which may carry U+FFFD/spoofing) — design.md deviation 8; U3 copy test with a bidi-spoofed `data.name`.

## 8. Test & evidence mapping

| State (mockup) | UI acceptance tests (vitest names) |
|---|---|
| M1 populated | U3 "section root, single heading, volumes in wire order"; "hostPath volumes are flagged with icon + text (never colour alone); others are not"; "per container: mounts and probes; init containers are labelled"; "containers with neither mounts nor probes are not listed"; "tolerations, node selector and affinity"; U1 all 11 helper tests |
| M2 first load | U3 "loads the pod spec once, only after the describe snapshot is shown"; "shows a loading line until the first load resolves"; U4 "the first load is shown (no stuck 'Loading pod spec…')" (StrictMode off/on) |
| M3 section error | U3 "an error shows reason — hint with its own Retry; the describe stays visible" |
| M4 empty | U3 "empty spec shows the empty line (and no lists)"; U1 "false only when there is nothing to show" |
| M5 truncated | U3 "flags truncated payloads only when truncated"; "no truncated note when complete" |
| M6 refresh | U3 "Refresh reloads describe AND pod spec, keeping the previous content visible meanwhile"; U4 "Refresh after the load settled reloads immediately"; "in-flight cap: Refresh while pending coalesces into one follow-up" (×2) |
| M7 copy-name | U3 "copies the pod name from the activity target and reports success"; "reports a failed clipboard write without throwing"; "no copy status before the first click" |
| M8 no section | U3 "makes no pod-spec call when the describe fails or the target is unsupported" |
| adapter (all states, mock) | U2 all 5 tests (`api.podSpec.test.ts`); U3 "uses the fixture adapter when no loader is passed (App wiring unchanged)" (default adapter wiring with the section rendered — B25) |
| untrusted rendering | U3 "renders untrusted strings as sanitized text only"; U1 "sanitizes cluster strings again (control/bidi → U+FFFD)" |

(U1–U4 aliases as in `feature.md` header.)

Evidence (design.md §Evidence plan; DECISIONS #32 waiver in `docs/agent/04-evidence.md`):
- **EVD-cs-08b-2-1** (screenshot, real app GUI): M1 on the CoreDNS/fixture pod + Copy name → `Copied` (M7). `deferred (pre-demo)`.
- **EVD-cs-08b-2-2** (screenshot, real app GUI): hostPath warn row (M1) + section error frame with Retry while describe stays visible (M3, captured with an injected failing loader — reproduction steps recorded in the EVD). `deferred (pre-demo)`.
- **EVD-cs-08b-2-3** (real logs, **mandatory**): `just check` + `just ui-check` + `BASE_REF=26c8a77 just guard` + `just kind-up && just it "-E 'binary(pod_spec)'"` (incl. CoreDNS e2e).
- When EVD-1/2 are captured pre-demo, cover light **and** dark themes per this template; fixture/kind data only, captions in English (04-evidence.md).

## 9. Out of scope / open questions

- Q6 (section position) is decided in §1 — after Containers, before Conditions; no open question remains. All other design.md Q1–Q10 defaults and deviations 1–9 are accepted by Claude (recorded RESOLVED in `feature.md` §9).
- Out of scope for the UI (design.md §Phạm vi / Q7–Q10): "Copy as kubectl" button (CS-16/CS-20); secret/configMap `items`; affinity expressions; state/condition `message`; lifecycle hooks/securityContext/imagePullSecrets/topologySpreadConstraints; live updates; any change to CS-08a/08b-1/17 testids, copy or behaviour; `App.tsx`; new keybindings/registry commands.
- Designer proposals that are deliberately **not** pinned by tests (reviewer may adjust without touching frozen contract): exact header placement/order of Copy name vs Refresh and inline status position (§1), muted sub-group labels (§1), copy-status persistence until next click (§5).
