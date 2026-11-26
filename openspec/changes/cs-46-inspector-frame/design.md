# CS-46 — Design (FROZEN interfaces: §2, §3)

Design-gate: Opus self-approves at G1 (#52). CS-47/CS-48 depend on §2 and §3 and must not change them without a CS-46 amendment.

## 1. Layering

```
inspectorModelOf(input) ──► InspectorModel (pure data)
        │
Host (ObjectInspector | InspectorView)
   binds ModelAction.id → handler, builds bodies per tab
        │
InspectorFrame (eyebrow, name, badge, actions, ⋯, close, ONE tablist, tabpanel)
```

The model says WHAT is shown; the host says HOW each id behaves. Gating stays where it is: RBAC, protected namespace (#51), safe cluster (#55) and the typed confirms (#40) remain in `ResourceActions` and the mutation dialogs. The model never re-implements them.

## 2. Frozen: `ui/src/lib/inspect/inspectorModel.ts`

Types and signature are in the committed stub; slice 46-1 replaces the body only.

```ts
export type InspectorTabId = "overview" | "topology" | "yaml" | "events" | "related";
export type ModelBadge   = { tone: "ok"|"warn"|"err"|"info"|"muted"; text: string };
export type ModelAction  = { id: string; icon: IconName; label: string };
export type ModelMenuItem = { id: string; label: string; destructive?: boolean };
export type InspectorCaps = { topology; logs; shell; portForward; scale; restart: boolean };
export type InspectorModelInput = { gvr: string; namespace: string|null; name: string; caps: InspectorCaps; badge?: ModelBadge|null };
export type InspectorModel = { kind; eyebrow; name; badge; actions; menu; tabs };
export function inspectorModelOf(input: InspectorModelInput): InspectorModel;
```

Rules (tested by `inspectorModel.test.ts`):

1. `kind` is derived from the **gvr** (small table + fallback = capitalised resource segment). It never needs the row snapshot: after a reload there is no snapshot, and today the label would read `deployments`.
2. `eyebrow` = `<kind>` (cluster-scoped) or `<kind> · <namespace>`. `name` is the target name; it is not in the eyebrow.
3. `tabs` always starts with `overview`; order `overview, topology, yaml, events, related`. `topology` only when `caps.topology`. Event = `overview, yaml`. Other kinds: `overview, yaml, events, related` (+ topology by cap). No duplicates.
4. `actions` (icon row, #57: icon-only, `aria-label` + tooltip, ≥ 24 px, visible focus ring) always contain `refresh` and `copy-name` once each. Kind actions are capability-gated: `logs`, `shell`, `port-forward`, `scale`, `restart`, `edit-yaml`. Delete is **never** in the row.
5. `menu` holds `copy-kubectl` and, where the kind can be deleted, exactly one `delete` item with `destructive: true`. An Event has no delete.
6. `badge` is `null` unless the caller passes one. Pod fills it from `statusTone` now; Deployment/Job/Node/Certificate health derivation belongs to CS-47/CS-48 and only needs to pass `badge`.
7. Pure and deterministic; no React, no I/O.

Ids reserved for CS-47/CS-48 extension (additive only): `cordon`, `uncordon`, `drain`, `renew`, `use-namespace`, `open-browser`. Adding ids/kinds is non-breaking; renaming or removing the ones above is a breaking change.

### Sections

"Sections" in the brief maps to **tab bodies**. The model carries tabs; the Overview tab body keeps its existing collapsible `InspectorSection`s (CS-34) so CS-47/CS-48 add sections to Overview without touching the frame. The frame no longer has a section jump bar (§3).

## 3. Frozen: `InspectorFrame` additions (all optional; absent ⇒ today's DOM)

```ts
eyebrow?: string;                 // replaces the sr-only kind span
badge?: ReactNode;                // beside the name
tabs?: { items: { id: string; label: string; count?: number }[]; selected: string; onSelect: (id: string) => void };
```

With `tabs` present:

- Header = eyebrow, `<h2>` name (once), badge, ONE `Close` (`${idPrefix}-close`).
- `actions` slot = the icon row built from `model.actions`; `menu` slot = ⋯ built from `model.menu`. The frame renders **no** built-in Copy name / Refresh (they are model actions). Without `tabs` the frame keeps them (backward compat for tests until 46-2 lands).
- The jump bar (`${idPrefix}-jump`, `nav Sections`) is not rendered. One `role="tablist"` (`aria-label="Inspector views"`), tabs `id="${idPrefix}-tab-<id>"`, roving tabindex, ←/→/Home/End; the body is the single `role="tabpanel"` labelled by the selected tab.
- `ariaLabel` = `${model.kind} ${name}`.
- Deleted banner, skeleton, error and dimmed-inert body states are unchanged.

`sectionShortcuts` (Alt+1..9) now selects tab *n*. `inspectorPodLayout` ("sections" | "tabs") becomes a no-op: the frame is always tabbed (open question 2).

## 4. Hosts

**ObjectInspector** (46-2): builds `inspectorModelOf` from `objectRefOf(activity)` + caps (`topology !== undefined`, scale/restart/logs flags from props). Tab bodies:

- `overview` = `ObjectBody` Overview/kind sections (Metadata, Ports/Data) — the loaded state is owned by ONE `ObjectBody` mount; the other tabs only choose which part to show (`frame.part: "overview"|"events"|"yaml"`) so switching tabs never reloads (one load per target, CS-21-2c invariant).
- `events` = `ObjectEvents`, `yaml` = Raw JSON/manifest, `related` = owner list (§6), `topology` = lazy `TopologyPanel` (mounted on first select, kept afterwards, as today).
- The inner Overview/Topology tablist (`object-inspector-tabs`) is deleted.

**InspectorView (Pod)** (46-2): same model, `kind` Pod; tabs `overview` (containers, environment, usage, history, spec, conditions, metadata sections as today), `events`, `yaml`, `related`, `topology`. "Show/Hide topology" menu item removed. `badge` = existing status chip.

**Actions row (App)**: `object-inspector-copy` and `object-inspector-yaml` extras are removed from `objActions`; `edit-yaml` and `copy-name` come from the model and route to the same registry command / `copyText`. `ResourceActions` gets one additive prop `presentation?: "inline" | "frame"`; `"frame"` renders icon buttons for Scale/Restart (disabled with a reason, #51/#55) and its Delete item as the ⋯ destructive entry. Dialog flows are unchanged. Text on Delete stays only in the dialog confirm (#57, #40).

## 5. No stale content

State that belongs to one object is reset when the object identity changes, regardless of `activity.id`:

- Identity = `${clusterId}|${namespace}|${target}`.
- `ObjectInspector` and `InspectorView` wrap their body in a keyed child (`key={identity}`) so `tab`, `topologySeen`, `bodyStatus`, `copyStatus`, jump request, quick-forward state and the topology panel remount. The selected tab resets to `overview`; a tab not in the new model's `tabs` can never stay selected (clamped to `overview`).
- App keeps `key={activity.id}` (new id per preview replace). Identity-keying is the second line of defence.
- CS-41 invariants hold: opening or retargeting makes exactly one describe/view call for the new identity; the remount reads `peekDescribe` for the new pod only (`seed` is read at mount of the keyed child, which is now per identity).

The in-app ↑/↓ path already remounts via the new activity id, and the critique's demo observation could not be traced to a specific leak in code. The keyed child plus the reuse test make the guarantee explicit and independent of how the shell retargets (open question 1).

## 6. Owner / related links

- Pod: `inspector-controlled-by` renders `<Kind>/<name>` as a link when the owner kind resolves through the existing `resolveOwner` and `onShowResource` (same path as `ObjectBody`); unresolved kinds stay plain text. Pod hosts pass these two props (additive, optional).
- Generic kinds: the `related` tab lists `metadata.ownerReferences` (kind, name, link when resolvable; namespace of the child). Per-kind related lists (Service → Pods, PVC → Pod, SA → Bindings) are CS-47/CS-48 additions to the same tab through an optional `related?: ReactNode` slot defined here.
- No new IPC.

## 7. Right-zone single close

Close lives in the frame (`Close`, Esc). In the right zone only:

- `TabStrip` hides its per-tab × and Pin (open question 3: the strip's own overflow menu keeps Close/Pin for keyboard and multi-tab cases);
- `DockHeader` Hide stays (it hides the dock, not the tab) but loses its Pin duplicate for the right zone.

Bottom dock and main zone are unchanged. Slice 46-2 App wiring is narrow (see tasks).

## 8. Text wrapping

Replace every `break-all` under `components/inspector/`:

- prose, messages, names: `break-words` + `min-w-0` on the flex child;
- one unbroken token (image ref, label, annotation, path, hash, PromQL, env value): `[overflow-wrap:anywhere]` (Tailwind 4 arbitrary property; no new CSS, no new token).

Guarded by `inspector.noBreakAll.test.ts` (source scan).

## 9. Risks

- `ObjectInspector` is ~570 lines and many frozen tests pin its testids. Integrity-ack list in `tasks.md` is exhaustive by grep; expect testid changes only for removed elements (`object-inspector-tabs`, `-tab-*`, `-jump`, extras in App).
- `ObjectBody` `frame.part` must not remount the body: covered by an implementer-owned test (one `loadObject` call across a tab round trip).
- `App.tsx` is a hot file: 46-2 touches only the two inspector mounts and the right-zone `TabStrip`/`DockHeader` props.
