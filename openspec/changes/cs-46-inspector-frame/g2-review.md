# CS-46 G2 whole-change conformance review

Reviewer: Claude (Sonnet 5.5), Zone C UI. Diff: `p1-integration...HEAD` (own commits only).
Commits reviewed: a12968d (46-1), 3689512/72d5297/4f75418 (46-2), 81b7d02 (integrity-ack), 12b39ce (46-3).

## Verdict: APPROVED (no BLOCKING findings; no rejected acks)

## Conformance
1. Design match: one `InspectorFrame` tablist ("Inspector views") for ObjectInspector and InspectorView; model-driven actions row; Scale/Restart as icon row and Delete only in the ⋯ menu via `ResourceActions presentation="frame"` with gating unchanged (safe cluster, protected, RBAC, reasons kept); identity-keyed child (design §5); right zone single close via `TabStrip frameOwnsClose` and `DockHeader hidePin`, bottom dock/main default false (unchanged); 46-3 `break-all` gone from the 11 files, `OwnerLink`/`InspectorRelated` link only when resolvable, cluster text via `displayText`.
2. Scope: changed non-test files are all in tasks.md Allowed lists (plus App.tsx wiring, ResourceActions, shell files as listed). No package.json/lockfile/crates/bindings/api.ts/zones changes. No new deps, no IPC, no logging added (grep of added lines: no console/log).
3. a11y: tabs have roving tabindex, arrows/Home/End, `aria-controls`, focus ring; frame actions use IconButton (aria-label + tooltip); disabled reasons via `aria-describedby`. See NB-1/NB-2.
4. Test integrity: see table. Target-identity, one-call, lazy-mount and safe-cluster assertions survive every ack.

## Integrity-ack table (commit 81b7d02)
| Test file | Change | Ruling |
|---|---|---|
| ObjectInspector.topology / InspectorView.topology | inner tablist and ⋯ Topology item -> frame `tab` Topology; lazy-mount, zero-call-before-select, `api.get` x1 kept; "hide" now `hidden` attr (unmount -> hidden) with round-trip still 1 call | ACCEPT |
| ObjectInspector.frame / InspectorView.frame | Sections jump nav -> tablist (Overview/YAML/Events/Related); Topology not a menu item; menu still holds kubectl/Delete (`actions` -> `menuActions` slot) | ACCEPT |
| ObjectInspector.sections / InspectorView.sections | chip scroll+focus tests replaced by tab select/round-trip; Events/JSON collapsible tests re-pointed at a still-collapsible section (Ports/Containers/Metadata) with the same toggle/aria-controls/closed-renders-nothing assertions; Events heading asserted after tab select | ACCEPT |
| ObjectInspector.settings / InspectorView.settings / App.inspectorSettings | layout=tabs, rawJson -> no-ops (tasks open Q2); Alt+n selects tab n; aria-keyshortcuts on tabs; remembered-collapse tests moved from `events` to `metadata`/`containers`; re-mask-on-tab-switch, one manifest load, Refresh reload kept | ACCEPT |
| ObjectInspector.endpoints | jump chips -> tab titles; Endpoints still asserted right after Ports in Overview; no-Endpoints-tab for setting off kept | ACCEPT |
| ObjectInspector.body / rawJsonDefault / secretMask | Raw JSON/Events sections -> YAML/Events tabs; lazy default ("not selected, part hidden") and Secret re-mask invariants retained | ACCEPT |
| InspectorView.events | click Events tab before asserting section (2 lines added) | ACCEPT |
| App.inspector / App.preview `tabsIn` | helper scoped to `tabstrip-<zone>` so frame tabs are not counted as zone tabs; expectations unchanged. App.preview `pinToggle` falls back to the tab-menu Pin item (still exercises the same toggle) | ACCEPT |
| App.clusterDelete | `openInspectorMenu()` before Delete queries; same typed-confirm, protected-reason and cluster-scope assertions | ACCEPT |
| App.dock "right pin toggle writes ONLY workbenchAuxBarPinned" | replaced by "no Pin; Hide present; mode docked; no settings write" | ACCEPT (see NB-3: design §7 removes the control; the write-only-one-key invariant is no longer reachable for the right dock) |

Rejected: none. Weaker-by-design notes: layout/rawJson settings now unasserted beyond no-op (open Q2 ruling).

## BLOCKING
None.

## NON-BLOCKING (-> CS-H2)
- NB-1 (MED) `frame/InspectorTabs.tsx` tab button `px-2 py-0.5 text-xs` is about 20 px high, below the 24 px target floor (docs/agent #57/a11y). Add a min-h-6. (Inherited from SectionJumpBar styling.)
- NB-2 (LOW) `InspectorFrame.tsx` Close and ⋯ buttons still use local `BTN` + `aria-label` rather than `IconButton` (no tooltip); task 1.3 says every action. Pre-existing buttons; convert in CS-H2.
- NB-3 (MED) Right dock Pin removed (design §7): `workbenchAuxBarPinned` can no longer be toggled for the right dock from DockHeader; tab-menu Pin pins the tab, a different setting. Confirm intent with maintainer and add a replacement toggle or doc the change.
- NB-4 (LOW) Frame ResourceActions `framePart="menu"` Delete is a plain `button role=menuitem` with no arrow-key menu navigation (consistent with existing menu); keep in view for a11y sweep.
- NB-5 (NIT) Two `ResourceActions` instances each run the access check once (known, noted in EVD-2).
