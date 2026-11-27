# CS-38 — Design: icon-first action buttons

- **Zone:** C (UI only; no I/O, no IPC, no settings, no Zone A/B path). `security-reviewer`: not required (Claude review checks section 7).
- **Implementer:** Sonnet `implementer` (cheap-model lane is closed, #54). Lane `ui`. 5 slices, see `tasks.md`.
- **Binding decisions:** #36 (Icon contract), #53 (taste), #55 (safe-cluster gate), #57 (icon-first). Contract source: `openspec/changes/cs-ui-q1-quality-gaps/design.md` R6.

## 1. Rule applied (DECISIONS #57)

| Class | Target | Examples |
|---|---|---|
| A. Action on a toolbar, Inspector header, table row, panel, Logs toolbar | **icon-only** (`IconButton`) | Refresh, Copy, Shell, Logs, YAML, Wrap, Dismiss, Close |
| B. Launcher of a confirmation dialog that changes the cluster | **icon + text** (text kept, icon added) | Delete…, Scale…, Restart… (OQ-1) |
| C. Keep text unchanged | text | dialog confirm/cancel, Retry and other error/empty-state CTAs, Apply / Review / Dry-run, Uninstall…, Rollback…, Drain…, Cordon…, Undo to, Reveal, bulk bar, menu items, column-header sorts, tabs with navigation labels, disclosure toggles, link-style buttons, buttons whose label is cluster data, count/notice pills |

An icon-only button MUST keep the exact previous visible text as its accessible name (or its existing `aria-label`). State-dependent names stay state-dependent (`Copy address` / `Copied` / `Copy failed`); `aria-pressed` toggles keep one constant name.

## 2. New icons (frozen contract, all authored as JSX in `Icon.tsx`)

Contract unchanged from cs-ui-q1 R6: one `<svg>` per icon, `viewBox="0 0 16 16"`, `width/height="1em"`, `aria-hidden="true"`, `focusable="false"`, `data-icon`, `fill`/`stroke` only `currentColor` or `none`, no `href`/`use`/`image`/`style`/text, no dependency, every drawing distinct. Stroke style as the existing set: `strokeWidth="1.5"`, round caps/joins. **Original simple geometry; do not copy any product's icon set.** The briefs below describe the shape; the implementer picks coordinates on the 16 grid.

```ts
// appended to ICON_NAMES (existing 13 names and their order are unchanged)
export const NEW_ICON_NAMES = [
  "plus", "arrow-left", "terminal", "shell", "logs", "edit", "yaml", "delete", "scale",
  "restart", "copy", "stop", "port-forward", "undo", "wide", "density", "history",
  "follow", "wrap", "clock", "regex", "unsplit", "lock", "settings", "new-window",
] as const; // 25 names; ICON_NAMES = [...existing 13, ...NEW_ICON_NAMES] (38 total)
```

| Name | Brief (stroke unless noted) | Used by |
|---|---|---|
| `plus` | two crossing lines | (reserved: add actions) |
| `arrow-left` | horizontal line + left arrowhead | Back to tabs (x3) |
| `terminal` | rounded rect, chevron `>` and underscore inside | New terminal |
| `shell` | chevron `>` and underscore, no frame | Shell (pod, container) |
| `logs` | 4 horizontal lines of unequal length | Logs (row, container) |
| `edit` | diagonal pencil with a small tip | Open in editor |
| `yaml` | two curly braces facing each other | Open YAML |
| `delete` | trash can: lid line, body trapezoid, 2 inner lines | Delete… (icon + text) |
| `scale` | two diagonal arrows pointing outward (top-right, bottom-left) | Scale… (icon + text) |
| `restart` | open circular arrow (counter-clockwise) with a filled centre dot; distinct from `refresh` (clockwise, no dot) | Restart…, logs restart, forward restart |
| `copy` | two overlapping rounded rects | all Copy buttons |
| `stop` | filled rounded square | Stop (forward, abort) |
| `port-forward` | arrow `->` ending at a short vertical bar | Port-forward |
| `undo` | left-curving arrow | Reset (settings) |
| `wide` | two arrows pointing left and right from a centre line | Wide toggle |
| `density` | three horizontal lines, evenly spaced, tighter than `logs` | Density toggle |
| `history` | clock face with an anticlockwise arrow tail | Previous container |
| `follow` | arrow down to a horizontal base line | Follow |
| `wrap` | line that turns down and back with an arrowhead | Wrap lines |
| `clock` | circle with two hands | Show timestamps |
| `regex` | `.*` drawn from a dot and a 6-spoke star, shapes only, no `<text>` | Regular expression |
| `unsplit` | rounded rect with one vertical divider, inward arrows | Unsplit |
| `lock` | padlock: body rect + shackle arc (replaces ad-hoc SVG in `SafeReason`/`SafeClusterItem`) | safe-cluster marks |
| `settings` | three horizontal sliders with knobs (not a gear) | Settings button |
| `new-window` | rounded rect with a plus inside (existing `NewWindowButton` drawing) | New window |

`ui/src/components/icons/Icon.test.tsx` pins `ICON_NAMES` with an exact `toEqual` of the 13 current names; that pin is replaced by the planner (Integrity-ack I-1). Its per-icon contract tests and the "own drawing" test then cover the 25 new names automatically.

## 3. `IconButton` (frozen interface)

File: `ui/src/components/icons/IconButton.tsx`. A stub with this signature is committed with the red tests; the implementer fills the body (slice 38-1).

```ts
import type { ButtonHTMLAttributes, ForwardRefExoticComponent, RefAttributes } from "react";
import type { IconName } from "./Icon";

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children" | "aria-label" | "className"> {
  icon: IconName;
  /** Required accessible name; becomes `aria-label` (and the default `title`). Never empty. */
  label: string;
  /** Display chord, e.g. "Ctrl+Shift+N": default title becomes `${label} (${shortcut})`. */
  shortcut?: string;
  /** Visible text for the icon + text variant (class B). `label` must start with it. */
  text?: string;
  /** Safe-cluster gate (DECISIONS #55). When set: `aria-disabled="true"`, `aria-describedby=reasonId`,
   *  NOT natively disabled (stays focusable), click calls `nudge()` instead of `onClick`. */
  safe?: { reasonId: string; nudge: () => void };
  /** Layout tokens only (margin, order). Never colour/size. */
  className?: string;
}
export declare const IconButton: ForwardRefExoticComponent<IconButtonProps & RefAttributes<HTMLButtonElement>>;
export default IconButton;

/** Frozen class tokens (asserted by tests; jsdom cannot measure pixels). */
export declare const ICON_BUTTON_BASE: string;
export declare const ICON_BUTTON_ICON_ONLY: string; // "h-6 w-6 text-sm"
export declare const ICON_BUTTON_WITH_TEXT: string; // "h-6 px-2 text-xs"
export declare const ICON_BUTTON_SAFE: string; // === SAFE_DISABLED_CLASS of mutation/ResourceActions.tsx
```

Rendering rules:

1. Always `<button type="button">`; `aria-label={label}`; `title = props.title ?? (shortcut ? `${label} (${shortcut})` : label)`. `title` is NOT required to equal `label`.
2. Icon-only: children = `<Icon name={icon} />` only (no text node; `textContent === ""`). With `text`: children = icon + `<span>{text}</span>`.
3. Class = `ICON_BUTTON_BASE` + (`text` ? `ICON_BUTTON_WITH_TEXT` : `ICON_BUTTON_ICON_ONLY`) + (`safe` ? `ICON_BUTTON_SAFE` : "") + caller `className`.
   `ICON_BUTTON_BASE` = `"inline-flex shrink-0 items-center justify-center gap-1 rounded border border-border bg-panel text-muted outline-none hover:border-border2 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"`. 24 px (`h-6`/`w-6`) meets WCAG 2.2 SC 2.5.8 minimum; `text-sm` gives a 14 px icon (Icon is `1em`).
4. Native `disabled` is passed through (RBAC denied, pending). With `safe`, the component never sets native `disabled` itself; a caller `disabled` (pending/denied) still wins.
5. Passthrough: `data-testid`, `aria-pressed`, `aria-expanded`, `aria-haspopup`, `aria-keyshortcuts`, `aria-busy`, `onClick`, `id`, `ref` (`forwardRef`). Props are spread BEFORE the computed attributes so a caller cannot override `type`, `aria-label` or `aria-disabled`.
6. `safe` never changes `aria-label`: the reason is exposed only through `aria-describedby` (never replace the name with `SAFE_REASON`). The caller still renders `<SafeReason id={reasonId}>` and `live` from `useSafeNudge()`; `IconButton` does not import them.
7. No `dangerouslySetInnerHTML`, no new dependency, no tooltip library: native `title` only.

## 4. Inventory (code at `26feb69`; 219 JSX buttons)

`I` = icon-only, `IT` = icon + text, `K` = keep text. Reason codes for K: **K1** error/empty-state CTA (Retry, Load, Reload, Select context…), **K2** dialog confirm/cancel, **K3** destructive or consequential launcher / confirm-panel action, **K4** menu item, column-header sort, tab / navigation label, disclosure toggle, or label is cluster data, **K5** link-style text, **K6** state/notice pill (text carries information), **K7** ambiguous icon (Columns, Namespaces…). Slice = slice that converts it.

### 4.1 Converted (I / IT)

| File:line (at 26feb69) | testid | Current label | Target | New icon | aria-label (= old name) | Slice |
|---|---|---|---|---|---|---|
| App.tsx:4887 | density-toggle | Density | I | density | Density (aria-pressed kept) | 38-2 |
| App.tsx:4896 | refresh-pods | Refresh / Refresh (busy) | I | refresh | same text as today | 38-2 |
| App.tsx:5172 | object-inspector-yaml | YAML (aria "Open YAML") | I | yaml | Open YAML (title keeps "(y)") | 38-2 |
| App.tsx:5191 | object-inspector-copy | Copy (aria "Copy name") | I | copy | Copy name | 38-2 |
| App.tsx:5826 | terminal-new | + Terminal (aria "New terminal") | I | terminal | New terminal | 38-2 |
| App.tsx:6147, 6174, 6202 | apply-docs-back, topology-back, helm-back | ← Back to tabs | I | arrow-left | Back to tabs | 38-2 |
| shell/NewTerminalButton.tsx:29 | new-terminal-button | Terminal (+ ad-hoc svg) | I | terminal | New terminal (title keeps shortcut / SAFE_REASON) | 38-2 |
| shell/MainSplit.tsx:128 | - | Unsplit | I | unsplit | Unsplit | 38-2 |
| shell/NewWindowButton.tsx:13, shell/SettingsButton.tsx:15 | new-window-button, settings-button | already icon (ad-hoc svg) | I | new-window, settings | unchanged | 38-2 |
| settings/ClustersSection.tsx:136 | - | Reset to auto | I | undo | Reset {context} to auto | 38-5 |
| settings/SettingRow.tsx:54 | - | Reset | I | undo | Reset {label} to default | 38-5 |
| settings/SettingsPanel.tsx:230 | - | Reset | I | undo | Reset {label} color to default | 38-5 |
| FilterBar.tsx:247 | copy-kubectl | Copy as kubectl | I | copy | Copy as kubectl | 38-3 |
| PodsTable.tsx:951 | - | Logs (aria "Logs for {pod}") | I | logs | Logs for {pod} | 38-3 |
| PodsUsageTable.tsx:82 | pods-usage-notice-dismiss | Dismiss | I | close | Dismiss | 38-3 |
| ResourceTable.tsx:1147 | resource-wide | Wide | I | wide | Wide (aria-pressed kept) | 38-3 |
| ResourceTable.tsx:1165 | resource-refresh | Refresh | I | refresh | Refresh | 38-3 |
| mutation/ResourceActions.tsx:190 | resource-action-delete | Delete… | IT | delete | Delete… | 38-3 |
| mutation/ResourceActions.tsx:190 | resource-action-scale | Scale… | IT (OQ-1) | scale | Scale… | 38-3 |
| mutation/ResourceActions.tsx:190 | resource-action-restart | Restart… | IT (OQ-1) | restart | Restart… | 38-3 |
| inspector/InspectorView.tsx:552 | inspector-shell | Shell (aria "Open shell in pod {pod}") | I | shell | Open shell in pod {pod} | 38-4 |
| inspector/InspectorView.tsx:696 | inspector-container-logs-{name} | Logs | I | logs | Logs of container {name} (new) | 38-4 |
| inspector/InspectorView.tsx:707 | inspector-container-shell-{name} | Shell | I | shell | Shell in container {name} (new) | 38-4 |
| inspector/frame/InspectorFrame.tsx:103 | {prefix}-copy-name | Copy name | I | copy | Copy name | 38-4 |
| inspector/InspectorEnvironment.tsx:222 | env-copy | Copy (aria "Copy {row}") | I | copy | Copy {row} | 38-4 |
| inspector/object/ConfigMapSection.tsx:177 | config-copy | Copy (aria "Copy {key}") | I | copy | Copy {key} | 38-4 |
| inspector/object/SecretSection.tsx:106 | secret-copy | Copy (aria "Copy {key}") | I | copy | Copy {key} | 38-4 |
| inspector/InspectorHistory.tsx:422 | history-copy-promql | Copy PromQL | I | copy | Copy PromQL | 38-4 |
| inspector/InspectorPodConfig.tsx:428 | pod-config-refresh | Refresh | I | refresh | Refresh | 38-4 |
| inspector/object/ConfigMapSection.tsx:222 | configmap-refresh | Refresh | I | refresh | Refresh | 38-4 |
| inspector/object/SecretSection.tsx:361 | secret-refresh | Refresh | I | refresh | Refresh | 38-4 |
| topology/TopologyPanel.tsx:79 | topo-refresh | Refresh | I | refresh | Refresh | 38-4 |
| inspector/object/ObjectBody.tsx:465 | - | Copy / Copied (forward row) | I | copy (check when copied) | Copy / Copied | 38-4 |
| inspector/object/ObjectBody.tsx:468, :476, :484 | - | Stop / Restart / Dismiss (forward row) | I | stop / restart / close | same text | 38-4 |
| inspector/object/ObjectBody.tsx:525, :600 | service-forward-header | Port-forward | IT | port-forward | Port-forward | 38-4 |
| inspector/object/ObjectBody.tsx:567 | - | Port-forward (per port, has aria) | I | port-forward | Forward port {p}/{proto} of Service {name} | 38-4 |
| portForward/PortForwardList.tsx:153 | - | Copy address / Copied / Copy failed | I | copy / check / error | same text per state | 38-4 |
| portForward/PortForwardList.tsx:168, :193 | - | Stop / Dismiss | I | stop / close | same text | 38-4 |
| logs/LogsView.tsx:372 | - | Previous (aria "Previous container") | I | history | Previous container (aria-pressed) | 38-5 |
| logs/LogsView.tsx:431 | logs-follow | Follow | I | follow | Follow (aria-pressed) | 38-5 |
| logs/LogsView.tsx:440 | - | Wrap (aria "Wrap lines") | I | wrap | Wrap lines (aria-pressed) | 38-5 |
| logs/LogsView.tsx:449 | - | Timestamps (aria "Show timestamps") | I | clock | Show timestamps (aria-pressed) | 38-5 |
| logs/LogsView.tsx:472 | - | .* (aria "Regular expression") | I | regex | Regular expression (aria-pressed) | 38-5 |
| logs/LogsView.tsx:527, :548 | logs-restart | Restart | I | restart | Restart | 38-5 |
| helm/ManifestDocs.tsx:51 | helm-manifest-open-editor | Open in editor | I | edit | Open in editor | 38-5 |
| helm/ReleasesTable.tsx:245 | helm-refresh | Refresh | I | refresh | Refresh | 38-5 |
| yaml/ApplyDocuments.tsx:93 | apply-docs-close | Close | I | close | Close | 38-5 |
| yaml/ManifestEditor.tsx:420 | manifest-close-tab | Close tab | I | close | Close tab | 38-5 |
| ad-hoc lock svg in mutation/ResourceActions.tsx:56 (`SafeReason`) and statusbar/SafeClusterItem.tsx | - | (not a button) | - | lock | swap to `<Icon name="lock">` | 38-1 |

### 4.2 Kept as text (K) — recorded so nothing is skipped

| File(s) | Buttons | Reason |
|---|---|---|
| App.tsx | error-retry, error-focus-picker, load-anyway, switch-window-context, close-stale-tab, resume-tab, open-pods | K1 |
| App.tsx | safe-cluster-toggle (Mark as safe / Remove safe flag) | K6 (state text, aria-pressed) |
| App.tsx | Re-dock, Reload layout (x2), Reset layout (x2), connect-cancel, reconnect | K1 / K3 (layout and connection recovery) |
| App.tsx, helm/RollbackDialog, MutationDialog, DrainDialog, BulkConfirmDialog, ConfirmPanel, PortForwardDialog, ServicePortPopover, PodExecPicker, settings/WeakenConfirm, NamespacePicker add/apply | every Cancel / Close / Confirm / Review / Start / Open shell / Keep on / Turn off | K2 |
| NamespacePicker trigger, PodsColumnsMenu button, list/ColumnsMenu button | Namespaces (n), Columns | K7 (state count; menu openers) |
| PodsTable / ResourceTable / ReleasesTable header sorts | pods-sort-*, resource-colsort-*, resource-sort-*, helm-sort-* | K4 |
| list/BulkBar, list/ListFrame | bulk Delete / Restart / Cordon, Clear, Stop, Reset filters, Clear (namespaces) | K3 / K1 / K5 |
| list/RowMenu, shell/TabStrip menus, PodsColumnsMenu items, InspectorView topology menu item | all `menuitem`s | K4 |
| helm | helm-uninstall (Uninstall…), helm-rollback-{rev} (Rollback to n…), helm-tab-* (Values / Manifest / History), manifest doc disclosure, helm-retry | K3 / K4 / K1 |
| inspector | every `*-retry`, history-find (Find Prometheus), history-target-use (Use), history-change-target (Change), history chips, env/pod `open` links, section toggles, jump bar, secret-reveal (Reveal / Hide), Expand/Collapse value, controlled-by link, endpoint pod links | K1 / K3 / K4 / K5 |
| workload | NodeActions (Rollout…, Cordon…, Uncordon…, Drain…), RolloutPanel (Undo to, Rollout…, retry), DrainDialog | K3 |
| logs | logs-load-older, logs-new-lines | K6 |
| yaml | manifest-review, manifest-apply, apply-docs-dryrun, apply-docs-apply, apply-docs-force, manifest-force | K3 (apply path, consequences) |
| portForward / terminal | PortForwardBadge, terminal-open-sh, terminal-reopen, terminal-safe-notice-link, topo-load, topo-retry | K1 / K6 |
| shell | Breadcrumb, ClusterBanner, TabStrip tab, DockRail, SafeClusterItem | K4 / K6 (cluster data, state text) |
| settings | SettingsPanel "Reset remembered sections", ClustersSection switch | K3 / state |
| ResourceActions | safe-reason-link ("Settings › Clusters") | K5 |

About 26 buttons are already icon-only with an `aria-label` and are not touched, except that `NewWindowButton`, `SettingsButton` and the `InspectorFrame` refresh/more/close buttons may be re-expressed through `IconButton` without changing test ids or names.

## 5. Safe-cluster interaction (DECISIONS #55, CS-37)

Safe-gated controls keep today's behaviour byte for byte: `aria-disabled="true"` (not native `disabled`), `aria-describedby` = the shared `SafeReason` id, click does nothing but `nudge()`, dashed disabled style (`SAFE_DISABLED_CLASS`). The gated controls converted here (ResourceActions, NewTerminalButton) route through `IconButton`'s `safe` prop. Controls that stay text (ManifestEditor Apply, RolloutPanel, NodeActions, ApplyDocuments) are unchanged. Tests: `IconButton.test.tsx` "safe gate"; existing `ResourceActions.safe.test.tsx` must stay green unmodified.

## 6. Tooltip, keyboard, high contrast

Native `title` only (no dependency, no portal). Keyboard focus shows the ring and the accessible name is announced; sighted keyboard users get no tooltip from native `title` (OQ-3). Windows High Contrast / forced colours: `border` and `ring` use tokens that map to system colours; icons are `currentColor`. 200% zoom: the 24 px target stays 48 device px; toolbars wrap, never clip (ui-ux section 7).

## 7. Mini threat model (Zone C)

| Threat | Handling |
|---|---|
| Untrusted cluster text in `aria-label`/`title` (pod, container, key names) | React attribute text only (no HTML); names are already rendered as text today; no new string-to-markup path |
| SVG injection | Icons are static JSX in `Icon.tsx`; contract tests ban `href`, `url()`, `<use>`, `dangerouslySetInnerHTML` |
| Safe-cluster bypass through the new component | `safe` prop never calls `onClick`; native disabled wins; the backend guard remains the authority (#55) |
| Hidden destructive action behind an ambiguous icon | Destructive launchers keep text (classes B/C); icon-only only for non-mutating actions |
| Secret value exposure | Copy buttons keep their handlers; labels carry key names only, never values |

## 8. Evidence plan

Per slice: one before/after screenshot of the touched area in dark and `k8x-light`, plus a 200% zoom shot of the Inspector header and the Logs toolbar. **Deferred until the first demo (DECISIONS #32)**; `mockup.html` is the design evidence for G1.

## 9. Open questions

Recorded with recommendations in `tasks.md` "Open questions (planner)".
