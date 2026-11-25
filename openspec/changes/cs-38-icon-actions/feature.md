# cs-38-icon-actions — Feature description

- Surfaces: UI
- Depends on: merged CS-37 (safe cluster gate), CS-ui-q1 (Icon contract)
- Source of truth: proposal.md, design.md (frozen interfaces, per-button table), specs/icon-actions/spec.md; tests: `ui/src/components/icons/{IconButton,Icon.cs38,iconActions}.test.tsx`

## 1. Goal

Action buttons in toolbars, the Inspector header, table rows and panels show a small icon instead of a text label, with a tooltip and the same accessible name as before. Buttons whose text carries meaning or consequence (dialog confirm/cancel, errors, destructive launchers, menus, tabs) keep their text. The result is a denser, calmer UI that behaves identically.

## 2. Users & entry points

- Who: cluster operator or developer using the k8x window.
- Entry points: every converted control listed in `design.md` section 4.1 (same places, same shortcuts, same test ids).

## 3. Behaviour (numbered, testable)

B1. Given an icon-only action button, when it renders, then it has `aria-label` = its action name, `title` = the name (plus ` (shortcut)` when a shortcut exists), one decorative icon and no visible text. → test: `IconButton.test.tsx` "icon-only", "shortcut tooltip"
B2. Given any `IconButton`, then its class list carries the 24 px hit-target tokens and the focus-visible ring tokens. → `IconButton.test.tsx` "hit target and focus ring"
B3. Given the 25 new icon names, when rendered, then each follows the frozen contract and has its own drawing. → `Icon.cs38.test.tsx`
B4. Given a converted button, then its accessible name equals its previous visible text (state names stay state names; toggles keep a constant name). → `iconActions.test.tsx` per area
B5. Given a button the design keeps as text (Columns, Delete…, Scale…, Restart…), then it still shows its text. → `iconActions.test.tsx` "kept text"
B6. Given a safe cluster, when a converted write control is activated, then only the polite announcement happens; the control is `aria-disabled`, still focusable, described by the reason line, and its name is unchanged. → `IconButton.test.tsx` "safe gate"; existing `ResourceActions.safe.test.tsx`
B7. Given native `disabled` (pending or RBAC denied), then the click does nothing and the existing reason text stays visible. → `IconButton.test.tsx` "native disabled"
B8. Given `data-testid`, `aria-pressed`, `aria-expanded`, `ref`, then they reach the `<button>`. → `IconButton.test.tsx` "passthrough"
B9. Given a click, then `onClick` runs once (Enter/Space activate a native button). → `IconButton.test.tsx` "click"

## 4. Flows

Unchanged from today for every control: the same handler runs on click/Enter/Space. The only new flow is discovery: hover shows the tooltip after the platform delay; keyboard focus shows the ring and a screen reader announces the name.

## 5. States & data

| State | Trigger | What the user sees |
|---|---|---|
| default | render | icon, muted colour; hover: `text-fg` + `border2` |
| focus | keyboard | 2 px accent ring |
| pressed (toggle) | `aria-pressed` | existing toggle styling per area |
| disabled | native `disabled` | 50 % opacity, `not-allowed` cursor, existing reason text |
| safe-gated | safe cluster | dashed border, 60 % opacity, reason line next to the control |
| busy | refresh in flight | existing disabled/busy behaviour; name keeps `Refresh (busy)` where it exists today |

## 6. Errors & messages

No new messages. Existing error texts, Retry buttons and reasons are untouched. Tooltips and names reuse today's strings; the only new strings are `Logs of container {name}` and `Shell in container {name}` (names come from cluster data and are rendered as attribute text only).

## 7. Security & privacy notes

Untrusted cluster names appear only as React attribute text. No new IPC, storage, dependency or markup path. Icon-only is limited to non-destructive actions. See design section 7.

## 8. Out of scope

Menus, sorts, tabs, disclosure toggles, link-style buttons, dialog buttons, destructive launchers, bulk bar, a custom tooltip, a keyboard-focus tooltip (OQ-3), theme changes, emoji or third-party icons.

## 9. Spec conflicts / open questions

None blocking. OQ-1..OQ-7 with recommendations are in `tasks.md`.
