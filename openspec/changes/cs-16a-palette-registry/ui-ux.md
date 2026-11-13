# cs-16a-palette-registry — UI/UX

Written by the designer agent (docs only); approved by Claude before code (`docs/agent/templates/ui-ux.md`). Follows `docs/vi/design/ui-shell.md` (§5.1 palette, §6.3 keybindings, §9 untrusted, §10 a11y, §13.11 `Ctrl+P`, §20 CS-16a) and `docs/vi/design/ipc-contract.md` §21 (no new IPC). Visual reference: `docs/vi/design/k8x-ui-demo.html` "COMMAND PALETTE MOCK" (`.palette` width 560px, `.pinput`, `.pitem`, `.cat`). Frozen DOM contracts: `ui/src/components/palette/CommandPalette.tsx` and `CheatSheet.tsx` headers. No IPC command/payload field is invented beyond `design.md`/`ipc-contract.md` §21.

## 1. Placement

- Overlay rendered at the end of the App root, outside the zones (`design.md` §App wiring #8; `ui-shell.md` §2.2 main area). It does not add a zone or an activity `kind` (enum stays closed — `ui-shell.md` §3).
- How the user gets there (`ui-shell.md` §6.3; `keybindings.ts` `DEFAULT_KEYBINDINGS`):
  - `Ctrl/Cmd+Shift+P` → `workbench.showPalette` opens palette with `">"` (command mode).
  - `Ctrl/Cmd+P` → `workbench.quickOpen` opens palette `""` (kinds mode). `Ctrl/Cmd+K` unbound (§13.11).
  - `Ctrl/Cmd+Shift+K` → `workbench.switchContext` opens palette `":ctx "`.
  - `Ctrl/Cmd+Shift+N` → `workbench.switchNamespace` opens palette `":ns "`.
  - `?` → `workbench.showKeybindings` opens the cheat-sheet (when `!inputFocus && !terminalFocus && !editorFocus && !paletteOpen`).
  - Palette `>` command mode also reachable from the titlebar search trigger (`ui-shell.md` §2.2). Row actions dispatch source `menu` (`design.md` §App wiring #6).
- Command ids are the UI registry namespace (`workbench.*`/`view.*`/`resource.*`/`table.*`), NOT IPC names (`ipc-contract.md` §2, §21.3).

## 2. Mockup

Main state — palette command mode (`>`), connected cluster. Regions labelled with the component/test ids used in code (`CommandPalette.tsx` header; `CommandPalette.test.tsx`). Visual proportions follow `k8x-ui-demo.html` `.palette` (560px, input row + item rows with right-aligned category).

```
┌─ CommandPalette  role="dialog" aria-modal  data-testid="command-palette" ─────────┐
│  palette-backdrop (click → onClose)                                                │
│  ┌──────────────────────────────────────────────────────────────────────────────┐ │
│  │ palette-input  role="combobox"  value=">"  aria-label="Command palette input"│ │
│  │ 🔍 >                                                                          │ │
│  ├──────────────────────────────────────────────────────────────────────────────┤ │
│  │ palette-list  role="listbox"  data-testid="palette-list"                     │ │
│  │  palette-item data-key="cmd:workbench.navigateBack"  aria-selected="true"    │ │
│  │    palette-item-label "Go Back"   palette-item-detail "Workbench"            │ │
│  │    palette-item-keys <kbd>Alt+←</kbd>                                        │ │
│  │  palette-item data-key="cmd:workbench.switchNamespace"                       │ │
│  │    label "Switch Namespace…"  detail "Workbench"  keys <kbd>Ctrl+Shift+N</kbd>│ │
│  │  palette-item data-key="cmd:workbench.showKeybindings"  …                    │ │
│  ├──────────────────────────────────────────────────────────────────────────────┤ │
│  │ palette-hint  "> commands · : jump · Esc close"                              │ │
│  └──────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/palette/CommandPalette.tsx` | `CommandPaletteProps`: `initialText, commands, isEnabled, keybindings, isMac, contexts, currentContext, currentNamespace, loadNamespaces, loadKinds, onRun, onClose` | Modal palette: combobox + listbox, arrow/Enter/Esc/Tab, loaders once/mount, text-only |
| `ui/src/components/palette/CheatSheet.tsx` | `CheatSheetProps`: `sections, onClose` | Modal cheat-sheet: sections/entries, close button focused, Esc/`?` close |
| `ui/src/App.tsx` | `createCommandRegistry()`; reuse `listResourceTable` (`v1/namespaces`), `discoverResources`, `listContexts` (`ipc-contract.md` §21) | One registry/App; single window keydown listener; overlay state; row actions source `menu` |
| `ui/src/lib/commands/{schema,when,registry,keybindings,jump,palette,cheatsheet}.ts` | pure model (no IPC) | args validation, when, dispatch+audit, chords, `:` grammar, palette items, cheat-sheet |

Data sources are reused IPC only (`ipc-contract.md` §21): `resource_list_table` for namespaces (`{group:"",version:"v1",resource:"namespaces",namespace:null,allNamespaces:false,labelSelector:null,fieldSelector:null,limit:500,continueToken:null}`), `resource_discover(clusterId,false)` for kinds, `cluster_list_contexts` for contexts. No new command/event/type; `bindings.ts` unchanged.

## 4. States (each needs wireframe or exact description)

Loading is a skeleton/inline status, not a full-screen spinner (`ui-shell.md` §7 `loading`). Loaders run at most once per mount; results after unmount are ignored (`CommandPalette.tsx` header). Every state below has an ASCII wireframe; regions use the code component names.

### 4.1 Jump mode hints (`:`)
```
CommandPalette
  palette-input value=":"
  palette-list
    palette-item key="hint:po"   label ":po"   fill ":po"    detail "Pods"
    palette-item key="hint:ctx"  label ":ctx"  fill ":ctx "  detail "Switch context"
    palette-item key="hint:ns"   label ":ns"   fill ":ns "   detail "Switch namespace"
  palette-hint "> commands · : jump · Esc close"
```
(`palette.test.ts` "bare : offers fill hints"; `design.md` §Palette items.)

### 4.2 Context switcher (`:ctx `)
```
CommandPalette
  palette-input value=":ctx "
  palette-list
    palette-item key="ctx:kind-k8x-test"  label "kind-k8x-test"  request switchContext{context}
    palette-item key="ctx:prod-eu-west"   label "prod-eu-west"   detail "current"
  palette-hint
```
(`palette.test.ts` ":ctx lists contexts…"; `App.palette.test.tsx` "Ctrl+Shift+K opens `:ctx `…".)

### 4.3 Namespace switcher (`:ns `) — ok
```
CommandPalette
  palette-input value=":ns "
  palette-list
    palette-item key="ns:*"          label "All namespaces"  detail "*"  request switchNamespace{namespace:"*"}
    palette-item key="ns:checkout"   label "checkout"  detail "current"
    palette-item key="ns:default"    label "default"
    palette-item key="ns:kube-system" label "kube-system"
  palette-hint
```
(`palette.test.ts` ":ns lists All namespaces + names…"; `App.palette.test.tsx` "opens `:ns `…".)

### 4.4 Namespace list — loading
```
CommandPalette
  palette-input value=":ns "
  palette-list
    palette-item key="ns:loading"  label "Loading namespaces…"  (inert)
    palette-item key="ns:manual"   label "Use namespace <q>"    (typed name still accepted)
  palette-hint
```
(`palette.test.ts` ":ns shows loading / error / truncated…".)

### 4.5 Namespace list — error (forbidden)
```
CommandPalette
  palette-input value=":ns "
  palette-list
    palette-item key="ns:error"  label "Can't list namespaces — forbidden"  detail "Type a namespace name"  (inert)
    palette-item key="ns:manual" label "Use namespace team-a"  request switchNamespace{namespace:"team-a"}
  palette-hint
```
(`palette.test.ts` ":ns shows … error"; `App.palette.test.tsx` "when listing is forbidden a typed namespace still works"; `CommandPalette.test.tsx` ":ns when listing fails…".)

### 4.6 Namespace list — truncated
```
CommandPalette
  palette-input value=":ns "
  palette-list
    … names …
    palette-item key="ns:truncated"  label "List truncated — type a name to use any namespace"  (inert)
  palette-hint
```
(`palette.test.ts` ":ns shows … truncated"; `design.md` §Palette items `ok && truncated`.)

### 4.7 Namespace — invalid typed name
```
CommandPalette
  palette-input value=":ns Bad_Name"
  palette-list
    palette-item key="ns:invalid"  label "Not a valid namespace name"  (inert)
  palette-hint
```
(`palette.test.ts` ":ns rejects invalid names".)

### 4.8 Kinds mode / quick open (`Ctrl+P`, no prefix)
```
CommandPalette
  palette-input value=""   (or "cm")
  palette-list
    palette-item key="kind:v1/configmaps"  label "ConfigMap"  detail "v1 · namespaced"  request view.showResource{gvr:"v1/configmaps"}
    … capped at MAX_PALETTE_ITEMS=50 …
  palette-hint
```
(`palette.test.ts` "searches resource types…"; `App.palette.test.tsx` "opens the palette empty (print is suppressed)…".)

### 4.9 Jump to a resource type (`:po` / `:<kind>`)
```
CommandPalette
  palette-input value=":deploy"
  palette-list
    palette-item key="kind:apps/v1/deployments"  label "Deployment"  detail "apps/v1 · namespaced"  request view.showResource{gvr:"apps/v1/deployments"}
  palette-hint
```
(`palette.test.ts` ":<kind> resolves through discovery…"; `App.palette.test.tsx` ":deploy opens a `resources` activity…". `:po` → `view.showWorkloads` even before discovery loads.)

### 4.10 Empty / no match
```
CommandPalette
  palette-input value="> qqqqzzzz"
  palette-list
    palette-item key="none"  label "No matching commands"  aria-disabled="true"  (inert)
  palette-hint
```
(`palette.test.ts` "says so when nothing matches"; `CommandPalette.test.tsx` "inert items are aria-disabled and never active".)

### 4.11 Disconnected (no cluster)
```
CommandPalette
  palette-input value=":ns "  (or kinds mode)
  palette-list
    palette-item key="connect"  label "Connect to a cluster first"  (inert)
  palette-hint
```
(`palette.test.ts` ":ns needs a connected cluster" / "needs a connected cluster"; `App.palette.test.tsx` "is disabled before a cluster is connected (key still swallowed)".)

### 4.12 Cheat-sheet (`?`) — Global + Table + k9s
```
┌─ CheatSheet  role="dialog" aria-modal  data-testid="cheat-sheet" ─────────────┐
│  <h2 id> "Keyboard shortcuts"   cheat-close aria-label="Close keyboard shortcuts" (focused) │
│  cheat-section aria-label="Global"                                          │
│    cheat-entry <kbd>Ctrl+Shift+P</kbd> "Show Command Palette"               │
│    cheat-entry <kbd>Ctrl+Shift+N</kbd> "Switch Namespace…"                  │
│    cheat-entry <kbd>?</kbd> "Show Keyboard Shortcuts"                       │
│  cheat-section aria-label="Table"   (only when grid had focus)              │
│    cheat-entry <kbd>/</kbd> "Filter Table" … <kbd>L</kbd> "Show Logs"       │
│  cheat-section aria-label="Coming from k9s"                                 │
│    cheat-entry (no kbd) "Ctrl+K does not kill a pod in k8x"                 │
└──────────────────────────────────────────────────────────────────────────────┘
```
(`CheatSheet.test.tsx`; `cheatsheet.test.ts`; `App.palette.test.tsx` "from the grid: shows Global + Table + k9s notes…". When a logs tab is focused, a "Logs view" section replaces Table — `cheatsheet.test.ts` "adds logs-view keys…".)

### 4.13 Closed (no overlay) — focus restored
```
App root (zones unchanged)
  focus returned to the element saved when the overlay opened (pods grid / palette opener)
  no CommandPalette / CheatSheet in the DOM
```
(`App.palette.test.tsx` "Escape closes it and restores focus"; `CommandPalette.tsx` header "return focus when closed".)

### 4.14 Long data (1000+ rows)
Palette lists are capped at `MAX_PALETTE_ITEMS=50` with unique keys; namespaces load one page (`limit:500`) and show `ns:truncated` when `continueToken !== null`. No virtualization is added in CS-16a (`palette.test.ts` "caps every list and keeps keys unique"; `design.md` §Palette items).

## 5. Interaction

- Mouse: click item runs it; click backdrop closes; hint items fill the input (`CommandPalette.test.tsx` "clicking an item runs it" / "clicking the backdrop closes" / "hint items fill the input…").
- Keyboard (all actions reachable by keyboard; `ui-shell.md` §10): ArrowDown/ArrowUp wrap among actionable items; Home/End stay in input; Enter = `onClose()` then `onRun(request)`; Esc closes; Tab/Shift+Tab swallowed (modal). Consumed keys call `stopPropagation` so the App window listener never sees them; other keys propagate (global chords keep working) (`CommandPalette.tsx` header; `CommandPalette.test.tsx` "consumed keys stop at the palette…"). Cheat-sheet: Esc/`?`/close button close with `preventDefault`+`stopPropagation`; Tab cycles inside (`CheatSheet.tsx` header).
- Command ids + default keybindings: `keybindings.ts` `DEFAULT_KEYBINDINGS` (15 entries, `ui-shell.md` §6.3/§20.3). Focus order: input → list (aria-activedescendant) → close; selection model = first actionable item, resets when list changes. Context menu: row actions dispatch source `menu` (`design.md` §App wiring #6).

## 6. Accessibility

- Roles/labels: palette `role="dialog" aria-modal="true" aria-label="Command palette"`, input `role="combobox" aria-expanded aria-controls aria-autocomplete="list" aria-activedescendant`, list `role="listbox"`, items `role="option" aria-selected`, inert `aria-disabled="true"` (`CommandPalette.tsx` header; `CommandPalette.test.tsx`). Cheat-sheet `role="dialog" aria-labelledby` → `<h2>`, sections `aria-label`, close `aria-label` (`CheatSheet.tsx` header).
- Focus visible via design token; keyboard-only 100% (`ui-shell.md` §10; `tasks.md` §Constraints). Contrast light + dark via tokens (no hex — eslint C1). No colour-only status; screen-reader text for badges (`ui-shell.md` §10, D3). Overlays return focus on close.

## 7. Untrusted content rendering

Cluster-sourced strings (context/namespace/kind names) render as TEXT only — no `dangerouslySetInnerHTML`, no HTML injection (`ui-shell.md` §9; `design.md` §App wiring #8). Hostile names (`<img src=x onerror=…>`) appear as text and create no element (`CommandPalette.test.tsx` "renders hostile names as text only (§9)"; `App.palette.test.tsx` "context names are rendered as text only"; `CheatSheet.test.tsx` "renders text only"). Truncation via `…`; Secret values never reach the UI (`ipc-contract.md` §8.1). Loader error text uses only `err.reason` (IpcError k8s) or "request failed", cut to 120 chars — never `Error.message` (`CommandPalette.tsx` header).

## 8. Test & evidence mapping

UI acceptance tests per state (vitest/Testing Library), cross-referenced to `feature.md` B-items:
- Palette dialog/combobox/listbox, arrows, Enter/Esc/Tab, loaders, hostile text → `CommandPalette.test.tsx` (B10).
- Cheat-sheet dialog/sections/close/text-only → `CheatSheet.test.tsx` (B11).
- App wiring: palette open/close (B12), namespace/context switcher + `:` jump + quick open (B13), `?` cheat-sheet (B14) → `App.palette.test.tsx`.
- Models: `palette.test.ts` (B8), `cheatsheet.test.ts` (B9), `keybindings.test.ts` (B6), `jump.test.ts` (B7), `registry.test.ts` (B3–B5), `schema.test.ts` (B1), `when.test.ts` (B2).

Evidence ids (`design.md` §Evidence plan; `tasks.md` step 9; DECISIONS #32):
- EVD-cs-16a-1 (automated, required): `just ui-check` + `BASE_REF=ba01eab just guard` log.
- EVD-cs-16a-2 (GUI, `deferred (pre-demo)`): screenshot per state, light + dark — palette `>`; `Ctrl+Shift+N` → `:ns ` list + choose → new Pods tab; `:deploy`; `?` cheat-sheet from grid (Table + k9s); `Ctrl+P` not opening print on WebView2. Captured before demo / before any PR to `main`.

## 9. Out of scope / open questions

Out of scope (implementer must not build): object-name go-to / breadcrumb / recent+pin (CS-16b); chords `g *`, `nextTab/prevTab`, `toggleSidebar`, `settings.open`, global `:` (P2); any `mutating` command; Rust/IPC/`bindings.ts`/dependency/Zone A changes (`design.md` §Lệch #4; `tasks.md` §Constraints). Open questions Q1–Q5 follow the defaults frozen in `design.md` (see `feature.md` §9); no new IPC/payload is introduced. The stale `ui-shell.md` §6.3 `Ctrl+K` row is superseded by §13.11 (`Ctrl+P`, `Ctrl+K` unbound) — the frozen `keybindings.ts` is authoritative.
