/**
 * Command palette overlay (CS-16a, ui-shell §5.1/§6.3/§9/§10).
 *
 * DOM contract (tests: CommandPalette.test.tsx, App.palette.test.tsx):
 * - root `role="dialog"` `aria-modal="true"` `aria-label="Command palette"`
 *   `data-testid="command-palette"`; a backdrop `data-testid="palette-backdrop"`
 *   (click → `onClose`).
 * - input `data-testid="palette-input"` `role="combobox"`
 *   `aria-label="Command palette input"` `aria-expanded="true"`
 *   `aria-controls=<listbox id>` `aria-autocomplete="list"`
 *   `aria-activedescendant=<active option id>`; focused on mount; starts
 *   with `initialText` (caret at the end).
 * - list `role="listbox"` `data-testid="palette-list"`; one
 *   `role="option"` `data-testid="palette-item"` `data-key=<item.key>` per
 *   `paletteItems(...)` item; `aria-selected` on the active one; inert items
 *   (no `request`, no `fill`) carry `aria-disabled="true"` and are never
 *   active. Children: label (`palette-item-label`), detail
 *   (`palette-item-detail`, only when non-empty), keybinding `<kbd>`
 *   (`palette-item-keys`, only when non-null). TEXT ONLY — names are
 *   untrusted cluster data (§9).
 * - hint line `data-testid="palette-hint"`: `> commands · : jump · Esc close`.
 * - Active item = first actionable item; it resets to the first actionable
 *   item whenever the item list changes. ArrowDown/ArrowUp move among
 *   actionable items (wrapping); Home/End stay in the input (native).
 * - Enter / click on the active item: `request` → `onClose()` then
 *   `onRun(request)`; `fill` → input text = fill (stay open, keep focus);
 *   inert → nothing. Enter on an empty list → nothing.
 * - Escape → `onClose()` (`preventDefault`). Tab / Shift+Tab are swallowed
 *   (focus stays in the input — modal).
 * - Every key the palette consumes (Enter, Escape, ArrowUp, ArrowDown, Tab)
 *   also calls `stopPropagation` — the App's window listener never sees it.
 *   Other keys propagate (global chords like Ctrl+Shift+N keep working).
 * - Loaders: whenever `paletteNeeds(text)` asks for namespaces / kinds and
 *   that state is `idle`, set `loading` and call the loader ONCE per mount;
 *   resolve → `ok`; reject → `error` with reason = `err.reason` when `err`
 *   is an object with a string `reason` (IpcError k8s), else
 *   `request failed`; reason cut to 120 chars. Results arriving after
 *   unmount are ignored.
 *
 * CS-16b additions (openspec/changes/cs-16b-resource-goto/design.md
 * §CommandPalette; tests CommandPalette.goto.test.tsx). Every new prop is
 * optional; without them the palette behaves exactly as in CS-16a.
 * - `loadObjects` given ⇒ object search ON: `paletteItems` gets `objects`
 *   = this mount's loads map (initially empty). Whenever the KEYS of
 *   `objectWanted(...)` change, wait `GOTO_DEBOUNCE_MS` without a further
 *   change, then start `nextObjectLoads(wanted, loads, started)`: each
 *   started request is stored `loading` and `loadObjects(request)` is
 *   called (deferred like the other loaders, so a synchronous throw is an
 *   error state); resolve → `ok` with the list, reject → `error` with
 *   `loaderReason(err)`. Every settle immediately (no debounce) starts the
 *   next allowed requests for the CURRENT wanted lists. `started` counts
 *   every request of this mount (cap `GOTO_MAX_LISTS`); ≤
 *   `GOTO_MAX_IN_FLIGHT` in flight; never two in flight for one gvr; a key
 *   is requested at most once per mount. Typing another NAME never starts a
 *   request (same wanted keys). Unmount drops pending timers and results.
 *   `paletteItems` also gets `objectsCapped = started >= GOTO_MAX_LISTS`.
 * - `recent`, `scope` → passed through to `paletteItems`.
 * - `onTogglePin` given ⇒ Enter with `ctrlKey || metaKey` on the active
 *   item with a `request` calls `onTogglePin(request)` and keeps the
 *   palette open (`preventDefault` + `stopPropagation`; the item never
 *   runs). Without `onTogglePin`, Ctrl+Enter behaves as Enter (CS-16a).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { KindIndex } from "../../lib/discovery/kinds";
import type { Keybinding } from "../../lib/commands/keybindings";
import {
  objectWanted,
  paletteItems,
  paletteNeeds,
  type KindsState,
  type NamespaceList,
  type PaletteItem,
  type PaletteRequest,
  type PaletteScope,
} from "../../lib/commands/palette";
import {
  GOTO_DEBOUNCE_MS,
  GOTO_MAX_LISTS,
  nextObjectLoads,
  objectListKey,
  type ObjectList,
  type ObjectListRequest,
  type ObjectLoad,
  type ObjectLoads,
} from "../../lib/commands/goto";
import type { RecentView } from "../../lib/commands/recent";
import type { CommandDescriptor, CommandId } from "../../lib/commands/registry";

export type CommandPaletteProps = {
  initialText: string;
  commands: readonly CommandDescriptor[];
  isEnabled: (id: CommandId) => boolean;
  keybindings: readonly Keybinding[];
  isMac: boolean;
  contexts: readonly string[];
  currentContext: string | null;
  currentNamespace: string | null;
  loadNamespaces: () => Promise<{ names: string[]; truncated: boolean }>;
  loadKinds: () => Promise<KindIndex>;
  onRun: (request: PaletteRequest) => void;
  onClose: () => void;
  /** CS-16b — one object list (App: pods cache or ONE `resource_list_table` page). */
  loadObjects?: (request: ObjectListRequest) => Promise<ObjectList>;
  /** CS-16b — pinned + recent of the window's cluster. */
  recent?: RecentView;
  /** CS-16b — breadcrumb scope. */
  scope?: PaletteScope | null;
  /** CS-16b — Ctrl/Cmd+Enter on the active item. */
  onTogglePin?: (request: PaletteRequest) => void;
};

/** An item that can run or fill (never a status/empty/error row). */
function isActionable(item: PaletteItem): boolean {
  return item.request !== null || item.fill !== null;
}

/**
 * Loader failure reason: ONLY the sanitized `reason` of an IpcError-shaped
 * object (k8s errors are sanitized Rust-side — CS-H1); never an
 * `Error.message` (it may carry request details). Cut to 120 chars.
 */
function loaderReason(err: unknown): string {
  if (typeof err === "object" && err !== null && "reason" in err) {
    const reason = (err as { reason: unknown }).reason;
    if (typeof reason === "string") return reason.slice(0, 120);
  }
  return "request failed";
}

export default function CommandPalette({
  initialText,
  commands,
  isEnabled,
  keybindings,
  isMac,
  contexts,
  currentContext,
  currentNamespace,
  loadNamespaces,
  loadKinds,
  onRun,
  onClose,
  loadObjects,
  recent,
  scope,
  onTogglePin,
}: CommandPaletteProps) {
  const uid = useId();
  const listboxId = `palette-list-${uid}`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState(initialText);
  const [namespaces, setNamespaces] = useState<NamespaceList>({ state: "idle" });
  const [kinds, setKinds] = useState<KindsState>({ state: "idle" });
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // One promise per mount (StrictMode runs effects twice): the loader is
  // called once; every effect pass re-attaches `.then` with a fresh `active`
  // flag so results arriving after unmount are dropped.
  const nsPromise = useRef<Promise<{ names: string[]; truncated: boolean }> | null>(null);
  const kindsPromise = useRef<Promise<KindIndex> | null>(null);

  // CS-16b — this mount's object loads. Refs mirror the state so timers and
  // promise handlers always schedule against the CURRENT values; unmount
  // drops pending timers and results (mountedRef).
  const [loads, setLoads] = useState<ObjectLoads>(new Map());
  const loadsRef = useRef<ObjectLoads>(new Map());
  const startedRef = useRef(0);
  const mountedRef = useRef(false);
  const debouncedWantedRef = useRef<readonly ObjectListRequest[]>([]);
  const loadObjectsRef = useRef(loadObjects);
  loadObjectsRef.current = loadObjects;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The lists the current text needs (empty when object search is off).
  const wanted = useMemo(
    () => (loadObjects === undefined ? [] : objectWanted({ text, kinds, currentNamespace, scope })),
    [text, kinds, currentNamespace, scope, loadObjects],
  );
  // Debounce on the wanted KEYS only: typing another name never restarts
  // the timer and never starts a request.
  const wantedSignature = wanted.map((request) => objectListKey(request)).join("\u0000");

  /** Start the next allowed requests for the current debounced wanted lists. */
  function startNext(): void {
    const loader = loadObjectsRef.current;
    if (loader === undefined || !mountedRef.current) return;
    const toStart = nextObjectLoads(debouncedWantedRef.current, loadsRef.current, startedRef.current);
    if (toStart.length === 0) return;
    const next = new Map(loadsRef.current);
    for (const request of toStart) {
      next.set(objectListKey(request), { request, state: "loading" });
    }
    startedRef.current += toStart.length;
    loadsRef.current = next;
    setLoads(next);
    for (const request of toStart) {
      const key = objectListKey(request);
      // Deferred so a synchronous throw becomes a rejection (error state).
      Promise.resolve()
        .then(() => loader(request))
        .then(
          (list) => settle(key, { request, state: "ok", list }),
          (err: unknown) => settle(key, { request, state: "error", reason: loaderReason(err) }),
        );
    }
  }

  /** A list settled: store it, then immediately start the next allowed ones. */
  function settle(key: string, load: ObjectLoad): void {
    if (!mountedRef.current) return;
    const next = new Map(loadsRef.current);
    next.set(key, load);
    loadsRef.current = next;
    setLoads(next);
    startNext();
  }

  useEffect(() => {
    if (loadObjects === undefined) return;
    const timer = setTimeout(() => {
      debouncedWantedRef.current = wanted;
      startNext();
    }, GOTO_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // Restart ONLY when the wanted keys change (see wantedSignature).
  }, [wantedSignature]);

  const items = useMemo(
    () =>
      paletteItems({
        text,
        commands,
        isEnabled,
        keybindings,
        isMac,
        contexts,
        currentContext,
        currentNamespace,
        namespaces,
        kinds,
        objects: loadObjects !== undefined ? loads : undefined,
        objectsCapped: startedRef.current >= GOTO_MAX_LISTS,
        recent,
        scope,
      }),
    [text, commands, isEnabled, keybindings, isMac, contexts, currentContext, currentNamespace, namespaces, kinds, loadObjects, loads, recent, scope],
  );

  // Active = first actionable item; resets whenever the visible list changes
  // (its keys or actionability — not on unrelated parent re-renders).
  const signature = items.map((item) => `${item.key}:${isActionable(item) ? 1 : 0}`).join("\u0000");
  useEffect(() => {
    const first = items.find(isActionable);
    setActiveKey(first === undefined ? null : first.key);
    // `items` is this render's list — the signature identifies it.
  }, [signature]);

  const activeItem =
    (activeKey === null
      ? undefined
      : items.find((item) => item.key === activeKey && isActionable(item))) ??
    items.find(isActionable) ??
    null;
  const activeIndex = activeItem === null ? -1 : items.indexOf(activeItem);

  // Focus the combobox on mount, caret at the end of the initial text.
  useEffect(() => {
    const input = inputRef.current;
    if (input === null) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);

  // Lazy loaders: at most one call per mount, only while the text needs them.
  useEffect(() => {
    let active = true;
    const needs = paletteNeeds(text);
    if (needs.namespaces && (namespaces.state === "idle" || namespaces.state === "loading")) {
      if (namespaces.state === "idle") {
        setNamespaces({ state: "loading" });
        if (nsPromise.current === null) {
          // Deferred so a synchronous throw becomes a rejection (error state).
          nsPromise.current = Promise.resolve().then(() => loadNamespaces());
        }
      }
      nsPromise.current?.then(
        (page) => {
          if (active) setNamespaces({ state: "ok", names: page.names, truncated: page.truncated });
        },
        (err: unknown) => {
          if (active) setNamespaces({ state: "error", reason: loaderReason(err) });
        },
      );
    }
    if (needs.kinds && (kinds.state === "idle" || kinds.state === "loading")) {
      if (kinds.state === "idle") {
        setKinds({ state: "loading" });
        if (kindsPromise.current === null) {
          kindsPromise.current = Promise.resolve().then(() => loadKinds());
        }
      }
      kindsPromise.current?.then(
        (index) => {
          if (active) setKinds({ state: "ok", index });
        },
        (err: unknown) => {
          if (active) setKinds({ state: "error", reason: loaderReason(err) });
        },
      );
    }
    return () => {
      active = false;
    };
  }, [text, namespaces.state, kinds.state, loadNamespaces, loadKinds]);

  /** Enter/click: run (close FIRST, then run), fill (stay open), or nothing. */
  function runItem(item: PaletteItem | null): void {
    if (item === null) return;
    if (item.request !== null) {
      onClose();
      onRun(item.request);
      return;
    }
    if (item.fill !== null) {
      setText(item.fill);
      inputRef.current?.focus();
    }
  }

  /** ArrowUp/Down among actionable items, wrapping. */
  function moveActive(delta: number): void {
    const actionableIndexes: number[] = [];
    items.forEach((item, index) => {
      if (isActionable(item)) actionableIndexes.push(index);
    });
    if (actionableIndexes.length === 0) return;
    const pos = actionableIndexes.indexOf(activeIndex);
    const nextPos =
      pos < 0
        ? delta > 0
          ? 0
          : actionableIndexes.length - 1
        : (pos + delta + actionableIndexes.length) % actionableIndexes.length;
    const next = items[actionableIndexes[nextPos]];
    if (next !== undefined) setActiveKey(next.key);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    switch (event.key) {
      case "Enter":
        event.preventDefault();
        event.stopPropagation();
        // CS-16b: Ctrl/Cmd+Enter pins/unpins the active item (palette stays
        // open); without onTogglePin it behaves as plain Enter (CS-16a).
        if ((event.ctrlKey || event.metaKey) && onTogglePin !== undefined) {
          if (activeItem !== null && activeItem.request !== null) {
            onTogglePin(activeItem.request);
          }
          return;
        }
        runItem(activeItem);
        return;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      case "Tab":
        // Modal combobox: focus stays in the input.
        event.preventDefault();
        event.stopPropagation();
        return;
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        event.stopPropagation();
        moveActive(event.key === "ArrowDown" ? 1 : -1);
        return;
      default:
        // Other keys propagate — global chords (Ctrl+Shift+N…) keep working.
        return;
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-center pt-[12vh]">
      <div
        data-testid="palette-backdrop"
        className="absolute inset-0 bg-bg/70"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-testid="command-palette"
        onKeyDown={onKeyDown}
        className="relative z-10 flex max-h-[70vh] w-full max-w-xl flex-col rounded border border-border2 bg-panel shadow-xl shadow-bg/60"
      >
        <input
          ref={inputRef}
          data-testid="palette-input"
          role="combobox"
          aria-label="Command palette input"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
          value={text}
          onChange={(event) => setText(event.target.value)}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Resource types · > commands · : jumps"
          className="border-b border-border bg-transparent px-3.5 py-2.5 text-sm text-fg outline-none placeholder:text-faint"
        />
        {/* Cluster data → text nodes only (ui-shell §9). mousedown is kept
            from moving focus so the combobox stays the one tab stop. */}
        <ul
          role="listbox"
          id={listboxId}
          data-testid="palette-list"
          onMouseDown={(event) => event.preventDefault()}
          className="min-h-0 flex-1 overflow-y-auto p-1"
        >
          {items.map((item, index) => {
            const inert = !isActionable(item);
            const selected = index === activeIndex;
            return (
              <li
                key={item.key}
                id={`${listboxId}-opt-${index}`}
                role="option"
                data-testid="palette-item"
                data-key={item.key}
                aria-selected={selected}
                aria-disabled={inert ? "true" : undefined}
                onClick={() => runItem(item)}
                className={
                  selected
                    ? "flex cursor-pointer items-baseline gap-2 rounded bg-panel2 px-2.5 py-1.5 text-xs"
                    : "flex cursor-pointer items-baseline gap-2 rounded px-2.5 py-1.5 text-xs transition-colors hover:bg-panel2/60"
                }
              >
                <span
                  data-testid="palette-item-label"
                  className={inert ? "min-w-0 truncate text-faint" : "min-w-0 truncate text-fg"}
                >
                  {item.label}
                </span>
                {item.detail !== "" && (
                  <span
                    data-testid="palette-item-detail"
                    className="mono ml-auto shrink-0 text-[10px] text-faint"
                  >
                    {item.detail}
                  </span>
                )}
                {item.keybinding !== null && (
                  <kbd
                    data-testid="palette-item-keys"
                    className={`mono shrink-0 rounded border border-border bg-bg2 px-1.5 py-0.5 text-[10px] text-muted ${item.detail === "" ? "ml-auto" : ""}`}
                  >
                    {item.keybinding}
                  </kbd>
                )}
              </li>
            );
          })}
        </ul>
        <div
          data-testid="palette-hint"
          className="border-t border-border px-3.5 py-1.5 text-[10px] text-faint"
        >
          {"> commands · : jump · Esc close"}
        </div>
      </div>
    </div>
  );
}
