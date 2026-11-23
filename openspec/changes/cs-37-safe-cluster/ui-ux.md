# CS-37 — UI/UX: Safe cluster

Status: DESIGN. Order follows ui-quality §2.9: token plan (§1), wireframes and states (§2-§8), consistency review and self-critique (§11). Companions: `feature.md`, `mockup.html`, `proposal.md`. The learned-taste list (`docs/agent/ui-quality-checklist.md`) has no rules yet; checklist items 1-21 are answered in §11. Tokens and density follow CS-35 / CS-34.

## 1. Token plan (no new token)

| Role | Token | Notes |
|---|---|---|
| Safe state (bottom item, tab lock, reason line icon) | `--info` text/icon on `color-mix(in srgb, var(--info) 14%, transparent)`, border `--info` at 55% | a state, not an error: not `--err`, not `--warn`. Always lock icon + text, never colour alone |
| Refusal banner (backend error) | `--err` left rule, `--panel` fill, icon + text | same banner as other `IpcError`s |
| Notice banner (terminal closed) | `--info` left rule, `--panel` fill | `role=status` |
| Disabled write control | existing disabled look: opacity .6 + dashed border, `cursor: not-allowed` | uses `aria-disabled`, stays focusable (item 5, discoverable) |
| Switch | track `--panel2` off, `--accent` on; knob `--muted` / `--onaccent` | standard switch, 38x20, 150ms knob move (none under reduced motion) |
| Focused settings row | `--accent` border + 3px left rule | selection/focus = accent (item 2) |
| Type | `--text-sm` body, `--text-xs` reason lines, `--text-2xs` "auto" tag, mono for cluster names | as CS-35 |
| Density | compact 30px rows (DECISIONS #9) | |

Open token question: none. Both themes use the existing `--info` pair (dark #58a6ff, light #0a5bb8).

## 2. Surfaces

### (a) Bottom bar item

```
+----------------------------------------------------------------------------------+
| Connected   [🔒 Safe cluster · read-only  AUTO]      Forwards 2        ctx: eks-PRD |   (lock = inline SVG)
+----------------------------------------------------------------------------------+
```

- Item sits after the connection text and before the port-forward badge; visible only while the window's cluster is safe. Text "Safe cluster · read-only"; tag "auto" only when the source is name detection (not for manual on).
- It is a `button`: click or `Enter` or `Space` opens Settings › Clusters with this cluster's row focused. `aria-label="Safe cluster, read-only, detected from the name. Open Settings, Clusters."` (without "detected from the name" for manual). Tooltip: "Read-only guard for this cluster. Open settings to change." It is not `aria-expanded` (it navigates).
- States: hidden (not safe) / shown; focus ring 2px accent; hover `--panel2` mix. Window narrower than 640px: text shortens to the icon plus "Safe" (aria-label unchanged).
- Esc in Settings closes it and returns focus to this item.

### (b) Settings › Clusters

```
Settings › Clusters                                                     [Close]
Safe cluster blocks every action except read in k8x. It guards against mistakes
and is not a security boundary: your credentials and kubectl outside k8x are
unchanged.

[ON ] Auto-flag clusters named prod/prd   On   Applies to clusters you have not set by hand.

 🔒 dev-local                  not flagged                           Off [  o ]
 🔒 product-dev                not flagged                           Off [  o ]
 🔒 gke_acme_asia_prod-1       auto: context name token 'prod'       On  [ o  ]   <- focused row
 🔒 eks-PRD                    manual off (name has 'prd')  Reset to auto  Off [  o ]
 🔒 product-dev                manual on                    Reset to auto  On  [ o  ]
```

- One row per kubeconfig context (list from the existing context source). Lock glyph appears only when the cluster is safe (space reserved, no layout jump).
- Switch: plain toggle, `role="switch"`, `aria-checked`, `aria-label="Safe cluster for <name>"`, visible state word On/Off beside it. No dialog, no typed confirmation (Q3). Effect is immediate; a polite live region announces "<name>: safe cluster on".
- Source text (one of): `auto: context name token '<t>'`, `auto: cluster name token '<t>'`, `manual on`, `manual off` (+ ` (name has '<t>')` when auto would have flagged it), `not flagged`. "Reset to auto" link only when an override exists.
- Global switch "Auto-flag clusters named prod/prd" (`safeCluster.autoDetect`, default on). Off: every cluster without an override shows "not flagged"; manual flags remain.
- Focus on open from the bottom bar or a reason link: the row is scrolled into view, highlighted, and focus lands on its switch (the only thing the user can do there). Opened from the sidebar: focus on the page heading.
- Empty state (no contexts): "No clusters found. Add a kubeconfig in Settings › Kubeconfig." (existing copy pattern).
- Error state: writing the setting fails: switch reverts, inline "Could not save. <reason>. Try again." (`role=alert`).

### (c) Disabled write actions (visible, disabled, reason + link)

Rule: a write control is never hidden on a safe cluster. It stays in place, `aria-disabled="true"` (not `disabled`, so keyboard and screen readers reach it), dashed border, and is tied by `aria-describedby` to a visible reason with a link.

Reason copy (one string, everywhere): "Safe cluster: read-only. Turn off in Settings › Clusters" where "Settings › Clusters" is the link (`button` styled as link). Link opens (b) with the cluster focused.

```
Row menu (⋮)                     Inspector header                     Bulk bar
+------------------------+       api-7d9f6c5b8-x2k4p                  [ 2 selected ] [Clear] [Delete]
| Logs                   |       [Logs][Port-forward][View YAML]       🔒 Safe cluster: read-only.
| Port-forward           |       [Edit YAML][Delete][Shell]            Settings › Clusters
| View YAML              |       🔒 Safe cluster: read-only. Turn off
|------------------------|          in Settings › Clusters
| 🔒 Shell      (dashed) |
| 🔒 Edit YAML           |       Toolbar
| 🔒 Delete              |       [Apply YAML...][Helm install...][New terminal]
|------------------------|       🔒 Safe cluster: read-only. Turn off in Settings › Clusters
| 🔒 Safe cluster: read-only. Turn off in Settings › Clusters |
+------------------------+
```

| Place | Disabled on safe | Stays enabled |
|---|---|---|
| Row / right-click menu | Delete, Scale, Restart, Rollout undo, Cordon, Uncordon, Drain, Edit YAML, Shell | Logs, Port-forward, View YAML, Copy |
| Inspector header | same set as the kind's menu | Logs, Port-forward, View YAML, Secret reveal (CS-24) |
| Bulk bar (CS-35) | Delete | Clear |
| YAML editor | editor opens read-only, Apply disabled | view, search, copy |
| Multi-doc apply, Helm | Apply, Install, Upgrade, Rollback, Uninstall | Helm list, values, history |
| Terminal | New terminal, Pod shell | none |

- Activating a disabled control does nothing except announce "Safe cluster: read-only." (live region); no toast.
- Menu: the reason line is the last element of the menu; each disabled item has `aria-describedby` pointing to it; arrow keys skip nothing (disabled items are focusable, as in CS-35 §6).
- Keyboard shortcuts for writes (for example `Delete`) are inert on a safe cluster and announce the same sentence.

### (d) Terminal

- "New terminal" and "Shell" are disabled per (c); the visible reason sits next to the entry (toolbar) or under the picker. No terminal can be created for the cluster (Q2).
- Already-open terminals when the flag turns on (from any path: switch, mark, auto-detect change): closed with a notice (recommended, OQ-37-1):

```
(i) Terminal closed: gke_acme_asia_prod-1 is now a safe cluster (read-only).
    Pod shells for this cluster were closed too.   Open settings            [x]
```

`role=status`, dismissible, stays until dismissed. Closing sends the existing close path; no new privileged call. Terminals of other clusters (other windows) are untouched.

### (e) Context picker, cluster tab, manual mark

```
[k8x]  [ gke_acme_asia_prod-1 (safe) v ]  [🔒 Remove safe flag]
 tabs: dev-local | 🔒 gke_acme_asia_prod-1 | 🔒 eks-PRD | product-dev
```

- The native context `<select>` stays (UXR-3). Safe options get the suffix " (safe)" (text only; native options cannot hold icons).
- Next to it, a toggle button (`aria-pressed`): "Mark as safe" when off, "Remove safe flag" when on. Plain toggle, no confirm (Q3). Marking records an explicit `manual on`; removing records `manual off`.
- Cluster tab: lock icon before the name when safe, plus visually hidden ", safe cluster". Tab context menu (right-click, `Shift+F10`): item "Mark as safe" or "Remove safe flag" (same behaviour). The mockup shows only the titlebar toggle.
- Switching the active context re-renders: item, locks and disabled controls follow the new cluster at once.

### (f) Backend refusal error state

If a write slips through (a UI path was missed, an agent or stale window), the backend returns `IpcError { kind: "safeCluster" }`. The UI shows an error banner (never a silent failure):

```
(!) Refused: gke_acme_asia_prod-1 is a safe cluster (read-only). Nothing was sent
    to the cluster.   Open settings                                        [x]
```

`role=alert`. Copy maps from `IpcError.kind = safeCluster` (cluster name from the error, never from the UI state). The in-flight action's dialog closes and shows this instead of a generic failure. No retry button.

## 3. States summary

| Element | States |
|---|---|
| Bottom item | hidden, shown (auto tag / no tag), focused |
| Settings switch | off, on, focused row, saving (switch inert, 150ms), save-failed (reverted + alert) |
| Write control | enabled, disabled-with-reason (focusable), focus, hover (no hover change when disabled) |
| Terminal | closed-enabled, open, closed-by-flag (notice), disabled |
| Banner | refusal (alert), notice (status), dismissed |
| Global auto-detect | on, off |

## 4. Keyboard and screen reader

- Tab order in Settings: heading, auto-detect switch, then each row's Reset link (if any) and switch, Close. `Space`/`Enter` toggle a switch. `Esc` closes Settings and returns focus to the opener (bottom item or link).
- Bottom item: reachable by Tab in the status bar order; `Enter`/`Space` activate.
- Disabled write controls: focusable; announced as "Delete, button, dimmed, Safe cluster: read-only. Turn off in Settings, Clusters" (via `aria-describedby`).
- Live regions: toggles ("<name>: safe cluster on/off"), count-free; banners as above. Reduced motion: knob moves without animation; no other motion is added.
- State is conveyed by icon + text + colour (lock + "Safe cluster · read-only"); the dashed border on disabled controls is a second non-colour cue.

## 5. Copy (final strings)

| Where | Text |
|---|---|
| Bottom item | "Safe cluster · read-only"; tag "auto" |
| Reason line | "Safe cluster: read-only. Turn off in Settings › Clusters" |
| Settings intro | "Safe cluster blocks every action except read in k8x. It guards against mistakes and is not a security boundary: your credentials and kubectl outside k8x are unchanged." |
| Global switch | "Auto-flag clusters named prod/prd" |
| Sources | "auto: context name token 'prod'" / "auto: cluster name token 'prd'" / "manual on" / "manual off" / "not flagged" |
| Titlebar toggle | "Mark as safe" / "Remove safe flag" |
| Refusal | "Refused: <cluster> is a safe cluster (read-only). Nothing was sent to the cluster." |
| Terminal notice | "Terminal closed: <cluster> is now a safe cluster (read-only). Pod shells for this cluster were closed too." |
| Save failure | "Could not save. <reason>. Try again." |

Verbs: "Turn off", "Mark", "Remove safe flag", "Reset to auto". No "Protected", "Locked", "Secure". No "Name:" style captions (item 18).

## 6. Open questions (recommendation each)

| ID | Question | Recommendation |
|---|---|---|
| OQ-37-1 | Already-open terminal or pod shell when the flag turns on: keep, or close with notice? | Close with a status notice (shown in (d)); a kept shell defeats the guard. |
| OQ-37-2 | Key overrides by context name or by kubeconfig cluster entry? | Context name: it is what a window binds to (#34); the name check still reads both names. |
| OQ-37-3 | Titlebar toggle plus tab menu, or Settings only, for manual mark? | Both (scope item 1); the toggle is one click and is plainly reversible (Q3). |
| OQ-37-4 | Does turning the global auto-detect off also drop manual flags? | No; manual flags are never changed by it. |
| OQ-37-5 | YAML editor on safe: open read-only, or hide Edit? | Open read-only with Apply disabled; hiding makes the guard undiscoverable. |
| OQ-37-6 | User-defined name tokens (e.g. `live`)? | Not in this change; manual mark covers it. Follow-up if asked. |
| OQ-37-7 | Surface the flag to agents (read-only field in cluster info)? | Yes, read-only, so an agent can explain a refusal; set/clear stay `agentAllowed:false`. |
| OQ-37-8 | Widen the name rule to plain substring? | No; token rule avoids `product`/`reproduce` false positives. One function if the maintainer changes it. |
| OQ-37-9 | Should the status item show for manual flags? | Yes, without the "auto" tag. |

## 7. Mockup interaction list

1. Context picker or tab switches the active cluster; bottom item, locks, disabled controls follow.
2. Safe clusters: `gke_acme_asia_prod-1`, `eks-PRD`, `team.production`, `ops-main` (cluster name `acme-prd-eu`). Not: `dev-local`, `staging`, `product-dev`.
3. Bottom item click opens Settings › Clusters, row focused; Esc/Close returns.
4. Row switch toggles live: bottom item, tab locks, source text, Reset to auto.
5. Auto-detect switch on/off re-evaluates cluster rows without overrides; manual rows stay.
6. Row menu (⋮) on Pods and Deployments: Delete/Scale/Restart/Rollout undo/Shell/Edit YAML disabled with reason; Logs/Port-forward/View YAML enabled.
7. Bulk bar (check a row), inspector header (click a name), toolbar (Apply YAML, Helm install, New terminal) show disabled writes with reason.
8. "New terminal" on a non-safe cluster opens a fake terminal; marking the cluster closes it with a notice.
9. "Simulate a write that slips through" shows the refusal banner on a safe cluster.
10. Dark/Light switch.

## 11. Consistency review and self-critique

### 11.1 Consistency review
Reuses: status bar item pattern (port-forward badge: button, icon + text, count-free, `aria-label`), Settings panel and row pattern, native context select, CS-35 row menu, bulk bar and disabled-with-reason rule, existing error banner for `IpcError`. New styles, each justified: a switch (Settings has no on/off switch today; a checkbox would read as a form field and the change is immediate), the `--info` state item (a calm state, distinct from warnings), the dashed disabled border (non-colour cue). No new colour, no new icon dependency (#36).

### 11.2 Checklist verdicts 1-21
| # | Verdict |
|---|---|
| 1 | Pass: cluster names mono, `overflow-wrap`; no truncation of the reason. |
| 2 | Pass: accent only for focus row, switch on and links; safe state uses `--info`. |
| 3 | Pass: §11.1. |
| 4 | Pass: no modal; no confirm dialog by decision (Q3). Menus portal; Esc returns focus. |
| 5 | Pass: §3 states; disabled has reason. |
| 6 | Pass: save failure, refusal, empty list. |
| 7 | Pass: §1 and §4 motion. |
| 8 | Pass: numerics not used; tabular where counts appear elsewhere. |
| 9 | Pass: long context names wrap in Settings rows, tooltip not needed. |
| 10 | Pass: refusal copy mapped to `IpcError.kind = safeCluster`. |
| 11 | Pass: inline SVG only. |
| 12 | Code/EVD: `--info` pair contrast to be measured by the implementer (EVD deferred, #32); mockup uses the real tokens. |
| 13 | Code/EVD: bottom item shortens at narrow width; Settings rows wrap. |
| 14 | Code/EVD: themed scrollbar as other panels. |
| 15 | Pass (doc): §4 keys, live regions, icon + text + colour. |
| 16 | Pass: §1 then §11.1. |
| 17 | Pass: §5 verbs. |
| 18 | Pass: no "Name:" captions. |
| 19 | Pass: no numbered markers in product UI. |
| 20 | Pass: prose `max-width: 60ch`. |
| 21 | Deferred to the implementer (EVD, #32); slice PRs list wireframe differences. |

### 11.3 Self-critique
- A flag that is one click to remove protects against slips, not against a user who chooses to bypass it; accepted by decision (Q3), and the intro says so.
- Auto-detect by name cannot see a prod cluster named `live`; the manual mark covers it, custom tokens are a follow-up (OQ-37-6).
- Disabled-but-focusable controls add tab stops; kept for discoverability (decision in scope item 2).
- Closing terminals on flag-on may surprise a user mid-task; the notice names the cause and the link to undo.
- The status item and the lock on tabs repeat the same fact on purpose: one is the active window, the other is any cluster.
