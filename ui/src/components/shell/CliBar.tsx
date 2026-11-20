/**
 * CS-30 30-3 — CLI bar (ui-ux.md §3–§6, design.md §4, D4; tasks.md Q24).
 * A one-line overlay docked above the statusbar: the palette's `:` grammar
 * on a second surface (PRINCIPLES C8 — resolution goes through `paletteItems`
 * itself, so the two surfaces cannot drift). k9s aliases expand on the head
 * token before resolution (the palette's own `:` mode stays unchanged, Q7).
 *
 * Enter dispatches the resolved request (the caller uses source `palette`)
 * and closes; Esc closes without dispatching; ↑/↓ recall the in-memory
 * history (20 entries, window-session only, never persisted); Tab accepts
 * the resolved kind into the input. Focus is captured at mount and restored
 * on unmount when that element is still in the document. The bar only
 * NAVIGATES — it never writes to a terminal or the PTY.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { paletteItems, type KindsState, type PaletteRequest } from "../../lib/commands/palette";
import { MAX_JUMP_LEN, parseJump } from "../../lib/commands/jump";
import { expandAlias } from "../../lib/commands/aliases";
import type { CommandId } from "../../lib/commands/registry";

/** Recalled entries kept in memory for the whole window session (not persisted). */
export const CLI_HISTORY_MAX = 20;

/** Oldest first; only successfully dispatched entries are recalled. */
const history: string[] = [];

/** Test hook: forget the in-memory history. */
export function resetCliHistory(): void {
  history.length = 0;
}

export type CliBarProps = {
  /** Discovery state, loaded by the caller (same type the palette uses). */
  kinds: KindsState;
  /** `registry.isEnabled(id)` — same meaning as `PaletteInput.isEnabled`. */
  isEnabled: (id: CommandId) => boolean;
  /** Run a resolved request (the caller dispatches it with source `palette`). */
  dispatch: (request: PaletteRequest) => void;
  /** Esc, or after a successful submit. The caller unmounts the bar. */
  onClose: () => void;
};

/** Empty-state example (ui-ux §4 — mentions `:dp`). */
const EMPTY_HINT = "kind · ns · ctx — e.g. :dp, :po -n kube-system";

export function CliBar({ kinds, isEnabled, dispatch, onClose }: CliBarProps): ReactElement {
  const [text, setText] = useState("");
  /** Index into `history` while recalling; null = editing the draft. */
  const [histIdx, setHistIdx] = useState<number | null>(null);
  const draftRef = useRef("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Capture the focused element BEFORE taking focus; give it back on unmount
  // (only while it is still in the document — ui-ux §4 "done").
  useLayoutEffect(() => {
    const previous = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  // Expand the k9s alias on the head token only; the rest is untouched.
  const trimmed = text.trim();
  const spaceAt = trimmed.search(/\s/);
  const head = spaceAt === -1 ? trimmed : trimmed.slice(0, spaceAt);
  const rest = spaceAt === -1 ? "" : trimmed.slice(spaceAt).trim();
  const expanded = expandAlias(head) + (rest === "" ? "" : ` ${rest}`);
  const jumpText = `:${expanded}`;
  const ast = parseJump(jumpText);

  // C8 parity: the SAME item model as the palette. No command mode here, so
  // the catalog/keybindings/contexts inputs are empty; namespaces stay idle
  // (a typed `ns <name>` still resolves through the manual UXR-3 item).
  const items = paletteItems({
    text: jumpText,
    commands: [],
    keybindings: [],
    isMac: false,
    contexts: [],
    currentContext: null,
    currentNamespace: null,
    namespaces: { state: "idle" },
    kinds,
    isEnabled,
  });
  const first = items.find((item) => item.request !== null) ?? null;

  let hint: string;
  if (trimmed === "") hint = EMPTY_HINT;
  else if (ast !== null && ast.kind === "error") hint = ast.message;
  else if (first !== null) hint = first.detail === "" ? first.label : `${first.label} · ${first.detail}`;
  else if (ast !== null && ast.kind === "resource") {
    hint =
      kinds.state === "idle" || kinds.state === "loading"
        ? "Resource types are still loading…"
        : "No such resource type";
  } else hint = items[0]?.label ?? "";

  const submit = (): void => {
    if (first === null || first.request === null) return; // errors keep the bar open
    dispatch(first.request);
    const entry = text.trim();
    if (entry !== "") {
      history.push(entry);
      if (history.length > CLI_HISTORY_MAX) history.shift();
    }
    onClose();
  };

  /** Tab: accept the resolved kind's canonical plural into the input. */
  const acceptHint = (): void => {
    if (ast === null || ast.kind !== "resource") return;
    let canonical: string | null = null;
    if (first?.request?.id === "view.showWorkloads") canonical = "pods";
    else {
      const gvr = first?.request?.args.gvr;
      if (typeof gvr === "string") canonical = gvr.split("/").pop() ?? gvr;
    }
    setText(canonical ?? expandAlias(ast.token));
    setHistIdx(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      acceptHint();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;
      if (histIdx === null) {
        draftRef.current = text;
        setHistIdx(history.length - 1);
        setText(history[history.length - 1]);
      } else if (histIdx > 0) {
        setHistIdx(histIdx - 1);
        setText(history[histIdx - 1]);
      } // at the oldest entry ArrowUp stays put
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (histIdx === null) return;
      if (histIdx + 1 >= history.length) {
        setHistIdx(null);
        setText(draftRef.current);
      } else {
        setHistIdx(histIdx + 1);
        setText(history[histIdx + 1]);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Command bar"
      className="fixed inset-x-0 bottom-8 z-50 mx-auto flex w-[min(48rem,90vw)] items-center gap-2 rounded border border-border bg-panel px-3 py-2 shadow-lg"
    >
      <span className="mono shrink-0 text-muted" aria-hidden="true">
        :
      </span>
      <input
        ref={inputRef}
        aria-label="Command"
        className="mono min-w-0 flex-1 bg-transparent text-sm text-fg outline-none"
        value={text}
        maxLength={MAX_JUMP_LEN - 1}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          setHistIdx(null);
        }}
        onKeyDown={onKeyDown}
      />
      <div data-testid="clibar-hint" aria-live="polite" className="shrink-0 truncate text-xs text-muted">
        {hint}
      </div>
    </div>
  );
}

export default CliBar;
