# CS-48 — UI/UX

Visual reference: `docs/vi/design/mockups/phase4-v1.html` (ignore the top "Mockup controls" bar and the "Notes" drawer; fixture data is illustrative) and, for views v1 does not cover, `openspec/changes/cs-48-kind-inspectors/mockup.html`. Tokens: `ui/src/index.css` `@theme`; type scale only; no new colours. Frame, tabs, icon row and ⋯ come from CS-46; this change fills the Overview tab body.

## States to look at

| Mockup | State | Look at |
|---|---|---|
| v1 | Inspector=Role, tab Overview | Rules table with write-verb chips, hint "2 rules" |
| v1 | Inspector=RoleBinding, tab Overview | "Role reference" kv with link, Subjects table |
| v1 | Inspector=Ingress, tab Overview | Overview kv + Rules table (Host / Path / Backend); the "Endpoints" column is Q2, not built |
| v1 | Inspector=Certificate (`pay-tls` = not ready, `shop-tls` = ready) | err badge + banner, Overview kv, Validity bar + Not before / Not after / Renewal |
| v1 | Inspector=Node (`node-c` = cordoned) | badge, warning banner, Cordon/Uncordon + Drain icons, Conditions, Pods on this node. Capacity bars and "Show all N" are not built (only the pods list) |
| v1 | Inspector=Namespace | "Use as namespace scope" icon. Resources count and Quotas blocks are Q5, not built |
| v1 | Inspector=Event | Object link; no Events tab |
| `mockup.html` | PVC, PV, StorageClass, ServiceAccount | Binding kv with links, default-class chip, secrets table |

Mockup elements deliberately NOT built here: Role "Bound by", binding "Grants", Ingress "Endpoints", Certificate "Renew now", Ingress "Open in browser", Namespace "Resources"/"Quotas", Node "Capacity" bars, the big "Use … as namespace scope" button (the icon action replaces it, #57).

## Layout (Overview tab)

Order, top to bottom: **banner** (only when needed) → kind blocks in design order → Metadata section (existing) → spec/status tree (existing, generic path). Each block is a titled section: title left (`xs`, uppercase, faint), hint right (muted), body below.

- **Table:** `xs`, header row muted, row height ≥ 24 px, cells wrap at word boundaries, mono for names/paths/hosts. No horizontal scroll at the default inspector width (320 px): the Resources column wraps its chips.
- **kv:** label column 7rem (`w-28`) as the existing `MetaRow`.
- **Chips:** existing chip class. Write verbs use `warn` border + text and a `title="write verb"` tooltip. Ready/status chips: `ok`, `warn`, `err` tokens plus a text label, never colour alone.
- **Links:** accent colour, underline on hover and focus, `<button>`; a resolved link opens the object in the Inspector through `view.showResource`; an unresolved reference is plain text without link styling.
- **Banner:** the `warn`/`err` banner of v1 (icon + bold title + text).
- **Validity bar:** 6 px track, fill by tone, `role="img"` with `aria-label` "Valid for N days", followed by the three kv rows.

## Actions (#57, #40, #50, #51, #55)

Icon-only via `<Icon>`: `cordon`, `uncordon`, `drain`, `switch` (new); each has `aria-label` + tooltip, ≥ 24 px, visible focus ring. Disabled keeps the icon visible; the reason is in the tooltip and `aria-describedby` (safe cluster #55, access denied, protected #51). Cordon, Uncordon and Drain open the existing Confirm-only dialogs after a dry-run (#50; the drain dialog lists evicted and blocked pods with PDB). Delete stays only in ⋯ with typed `delete` (#40).

## States

| State | Behaviour |
|---|---|
| loading | existing skeleton; blocks render after the document loads, never before |
| document malformed or field missing | block shows its empty copy ("No rules.", "No subjects.", "—"); never an error banner |
| table over 200 rows | first 200 + hint "+N more" |
| Node pods loading / forbidden / empty | "Loading pods…" / "No permission to list pods." / "No pods on this node." |
| deleted object | blocks stay as the last snapshot (frame already dims it) |
| safe cluster | write icons disabled with reason; `switch` stays enabled |
| dark / light | tokens only |

## Accessibility

Tables use `th scope="col"`; the block title is an `h3`; links and icon buttons are in the tab order with the focus ring; status never relies on colour alone (chip text); the validity bar has a text alternative; all cluster strings are text nodes.
